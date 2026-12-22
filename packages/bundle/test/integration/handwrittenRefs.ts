import * as NodeAssert from "node:assert/strict";
import { Bundle } from "@confect/bundle";
import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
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

await Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath } = yield* ProjectFixture.make;
  for (const [name, source] of Record.toEntries(inputs)) {
    yield* writeFile(name, source);
  }
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* Bundle.fromProject(project);
  NodeAssert.ok(
    !Array.contains(
      projectBundle.dependencyPaths,
      absolutePath("jobs.spec.ts"),
    ),
  );
  for (const module of projectBundle.modules) {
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
