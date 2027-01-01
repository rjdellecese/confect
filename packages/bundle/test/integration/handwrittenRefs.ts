import * as NodeAssert from "node:assert/strict";
import { ProjectBundle } from "@confect/bundle";
import { ConvexModules, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

const runtime = process.versions.bun === undefined ? "node" : "bun";
NodeAssert.equal(process.argv[2], runtime);

const inputs = {
  "package.json": `{"type":"module","imports":{"#policy":{"convex":"./deployment.js","default":"./host.js"}}}`,
  "host.js": `export default "host";`,
  "deployment.js": `export default "deployment";`,
  "confect/auth.ts": `import policy from "#policy";
    export default { policy };`,
  "jobs.spec.ts": `export default null;`,
  "confect/jobs.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
    import * as Schema from "effect/Schema";
    export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
      name: "list", returns: () => Schema.String,
    }));`,
  "confect/jobs.impl.ts": `import * as Effect from "effect/Effect";
    import * as Layer from "effect/Layer";
    import { FunctionImpl, GroupImpl } from "./_generated/server";
    import spec from "./jobs.spec";
    export default GroupImpl.make(spec).pipe(
      Layer.provide(FunctionImpl.make(spec, "list", () => Effect.succeed("jobs"))),
      GroupImpl.finalize,
    );`,
  "convex/probe.ts": `import { Ref } from "@confect/core";
    import refs from "../confect/_generated/refs";
    import { query } from "./_generated/server";
    export const read = query({ handler: () => Ref.getConvexFunctionName(refs.public.jobs.list) });`,
};

const watchRegistry = Effect.gen(function* () {
  const { fileSystem, writeFile, absolutePath } = yield* ProjectFixture.make;
  const packageRoot = absolutePath("api");
  for (const [name, source] of Record.toEntries(inputs)) {
    yield* writeFile(`api/${name}`, source);
  }
  const table = `import { Table } from "@confect/core"; export default Table.make(() => ({}));`;
  const tables = "api/confect/tables/nested";
  yield* writeFile(`${tables}/a.ts`, table);
  const sibling = absolutePath("other");
  const build = Effect.gen(function* () {
    const siblingExists = yield* fileSystem.exists(sibling);
    const project = yield* Project.discover(packageRoot);
    yield* ProjectBundle.fromProject(project);
    if (!siblingExists) {
      yield* fileSystem.makeDirectory(sibling);
    }
    if (yield* fileSystem.exists(absolutePath(`${tables}/b.ts`))) {
      yield* writeFile(`${tables}/b`, "");
    }
    return siblingExists;
  });
  const [initial, edited] = yield* Project.watchBuilds(build).pipe(
    Stream.take(2),
    Stream.tap((result) =>
      Result.isSuccess(result)
        ? writeFile(`${tables}/b.ts`, table)
        : Effect.void,
    ),
    Stream.runCollect,
  );
  NodeAssert.ok(Result.isFailure(edited));
  NodeAssert.ok(ConvexModules.ModuleConflictError.is(edited.failure));
  NodeAssert.equal(
    edited.failure.existingFilePath,
    absolutePath(`${tables}/b`),
  );
  NodeAssert.equal(Result.getOrThrow(initial), false);
});

await Effect.gen(function* () {
  yield* watchRegistry;
  const { packageRoot, writeFile, absolutePath } = yield* ProjectFixture.make;
  for (const [name, source] of Record.toEntries(inputs)) {
    yield* writeFile(name, source);
  }
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* ProjectBundle.fromProject(project);
  NodeAssert.ok(
    !Array.contains(
      projectBundle.dependencyPaths,
      absolutePath("jobs.spec.ts"),
    ),
  );
  for (const module of projectBundle.root.modules) {
    yield* writeFile(`output/${module.path}`, module.source);
  }
  yield* writeFile(
    "output/check.mjs",
    `import * as NodeAssert from "node:assert/strict";
    import auth from "./auth.config.js";
    import { read } from "./probe.js";
    NodeAssert.equal(auth.policy, "deployment");
    NodeAssert.equal(await read._handler({}, {}), "jobs:list");`,
  );
  yield* ProjectFixture.checkCommand(runtime, [
    ...ProjectFixture.runtimeArguments(runtime),
    absolutePath("output/check.mjs"),
  ]);
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
