import * as NodeAssert from "node:assert/strict";
import { Bundle } from "@confect/bundle";
import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Esbuild from "esbuild";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

NodeAssert.equal(
  process.argv[2],
  process.versions.bun === undefined ? "node" : "bun",
);
NodeAssert.equal(Esbuild.version, "0.27.0");

const queryImpl = `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server.js";
import spec from "./metadata.spec";
import { environment } from "@app/environment";
import { reference } from "./reference";
const read = () => Effect.promise(async () =>
  (await import("./lazy.js")).read(environment, reference));
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "read", read)),
  GroupImpl.finalize,
);`;

const inputs = {
  "convex.json": `{"functions":"backend/functions"}`,
  "base.json": `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]},"verbatimModuleSyntax":true}}`,
  "tsconfig.json": `{"extends":"./base.json"}`,
  "shared/environment.ts": `import { platform } from "deployment-conditions";
import common from "common-package";
enum Prefix { Value = "shared" }
class Environment { constructor(readonly name: string) {} }
export const environment = new Environment([Prefix.Value, platform, common.suffix].join(":")).name;`,
  "node_modules/deployment-conditions/package.json": `{"type":"module","exports":{"convex":{"module":{"browser":"./isolate.js","node":"./action.js"}},"default":"./host.js"}}`,
  "node_modules/deployment-conditions/host.js": `export const platform = "host";`,
  "node_modules/deployment-conditions/isolate.js": `export const platform = "isolate";`,
  "node_modules/deployment-conditions/action.js": `export const platform = "action";`,
  "node_modules/common-package/package.json": `{"main":"index.cjs"}`,
  "node_modules/common-package/index.cjs": `module.exports = { suffix: "common" };`,
  "node_modules/schema-codec/package.json": `{"type":"module","exports":"./index.js"}`,
  "node_modules/schema-codec/index.js": `export const field = schema => schema.annotate({ loadFormatter: () => import("./formatter.js") });`,
  "node_modules/schema-codec/formatter.js": `export const format = value => value.trim();`,
  "backend/confect/groups/metadata.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make({ experimental_reuseContext: true })
  .addFunction(FunctionSpec.publicQuery({ name: "read", returns: () => Schema.String }));`,
  "backend/confect/groups/metadata.impl.ts": queryImpl,
  "backend/confect/groups/reference.ts": `import { Ref } from "@confect/core";
import refs from "../_generated/refs";
export const reference = Ref.getConvexFunctionName(refs.internal.worker.run);`,
  "backend/confect/groups/lazy.ts": `export function read(environment: string, reference: string) {
  return environment + ":" + reference + ":" + new Error().stack;
}`,
  "backend/confect/other.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name: "unrelated", returns: () => { console.log("other schema"); return Schema.String; },
}));`,
  "backend/confect/other.impl.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import spec from "./other.spec";
import { environment } from "@app/environment";
console.log("other");
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "unrelated", () => Effect.succeed(environment))),
  GroupImpl.finalize,
);`,
  "backend/confect/worker.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({
  name: "run", returns: () => Schema.String,
}));`,
  "backend/confect/worker.impl.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import spec from "./worker.spec";
import { environment } from "@app/environment";
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "run", () => Effect.promise(async () =>
    (await import("./action")).run(environment)))),
  GroupImpl.finalize,
);`,
  "backend/confect/action.ts": `import * as NodePath from "node:path";
export const run = (environment: string) => NodePath.basename(environment);`,
  "backend/confect/dependencies.nodeAction.ts": `import * as Layer from "effect/Layer";
import { createHook } from "node:async_hooks";
if (typeof createHook !== "function") throw new Error("missing native Node API");
console.log("node only");
export default Layer.empty;`,
  "backend/confect/tables/jobs.ts": `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { field } from "schema-codec";
export default Table.make(() => {
  console.log("table fields");
  return Schema.Struct({ value: field(Schema.String) });
});`,
  "backend/confect/auth.ts": `export default { providers: [] };`,
  "backend/confect/http.ts": `import { httpRouter } from "convex/server"; export default httpRouter();`,
  "backend/confect/crons.ts": `import * as CronJobs from "@confect/server/CronJobs"; export default CronJobs.make();`,
};

const exercise = `import * as NodeAssert from "node:assert/strict";
const unavailable = () => NodeAssert.fail("unexpected backend call");
const context = { db: {}, meta: {}, auth: {}, storage: {}, scheduler: {},
  runQuery: unavailable, runMutation: unavailable, runAction: unavailable, vectorSearch: unavailable };
const group = await import("./groups/metadata.js");
NodeAssert.equal(group.experimental_reuseContext, true);
NodeAssert.equal(group.read.isPublic, true);
NodeAssert.equal(group.read.isQuery, true);
const result = await group.read._handler(context, {});
NodeAssert.ok(result.startsWith("shared:isolate:common:worker:run:"), result);
NodeAssert.ok(result.replaceAll("\\\\", "/").includes("confect/groups/lazy.ts:2:"), result);
console.log("query invoked");
NodeAssert.equal((await import("./other.js")).unrelated.isQuery, true);
NodeAssert.equal((await import("./http.js")).default.isRouter, true);
NodeAssert.deepEqual((await import("./auth.config.js")).default.providers, []);
NodeAssert.ok((await import("./crons.js")).default);
console.log("isolate loaded");
NodeAssert.deepEqual(Object.keys((await import("./schema.js")).default.tables), ["jobs"]);
console.log("schema loaded");
const { run } = await import("./worker.js");
NodeAssert.equal(run.isAction, true);
NodeAssert.equal(run.isInternal, true);
NodeAssert.equal(await run._handler(context, {}), "shared:action:common");
console.log("action invoked");`;

const invoke = Effect.fn("BundleTest.invoke")(function* (script: string) {
  const child = yield* ChildProcess.make("node", [
    "--enable-source-maps",
    script,
  ]);
  const [output, status] = yield* Effect.all(
    [child.all.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: "unbounded" },
  );
  NodeAssert.equal(status, 0, output);
  return String.split(String.trim(output), /\r?\n/u);
});

const buildFromDisk = Effect.fn("BundleTest.buildFromDisk")(function* (
  packageRoot: string,
) {
  const builds = [
    {
      entryPoints: ["groups/metadata", "other", "http", "crons"],
      platform: "browser",
      splitting: true,
    },
    { entryPoints: ["worker"], platform: "node", splitting: true },
    { entryPoints: ["auth.config"], platform: "browser", splitting: false },
    { entryPoints: ["schema"], platform: "browser", splitting: false },
  ] as const;
  const results = yield* Effect.forEach(
    builds,
    ({ entryPoints, platform, splitting }) =>
      Effect.promise(() =>
        Esbuild.build({
          absWorkingDir: packageRoot,
          entryPoints: Array.map(
            entryPoints,
            (name) => `backend/functions/${name}.ts`,
          ),
          outbase: "backend/functions",
          outdir: "disk",
          platform,
          bundle: true,
          format: "esm",
          target: "esnext",
          minifySyntax: true,
          minifyIdentifiers: true,
          keepNames: true,
          conditions: ["convex", "module"],
          splitting,
          chunkNames:
            platform === "node" ? "_deps/node/[hash]" : "_deps/[hash]",
          sourcemap: true,
          metafile: true,
          define: { "process.env.NODE_ENV": '"production"' },
        }),
      ),
    { concurrency: 1 },
  );
  return Array.flatMap(results, ({ metafile }) =>
    Array.flatMap(Record.toEntries(metafile.outputs), ([path, output]) =>
      String.endsWith(path, ".map")
        ? []
        : [
            {
              path: String.slice(path, "disk/".length),
              imports: Array.flatMap(output.imports, (dependency) =>
                dependency.external === true
                  ? []
                  : [
                      {
                        path: String.slice(dependency.path, "disk/".length),
                        dynamic: dependency.kind === "dynamic-import",
                      },
                    ],
              ),
            },
          ],
    ),
  );
});

interface GraphModule {
  readonly path: string;
  readonly imports: ReadonlyArray<{
    readonly path: string;
    readonly dynamic: boolean;
  }>;
}

const importGraph = (modules: ReadonlyArray<GraphModule>) => {
  const byPath = Record.fromIterableBy(modules, (module) => module.path);
  const edges = (module: GraphModule): ReadonlyArray<string> =>
    Array.sort(
      Array.map(module.imports, ({ path, dynamic }) => {
        const target = byPath[path];
        NodeAssert.ok(target, path);
        const incoming = Array.filter(modules, (importer) =>
          Array.some(
            importer.imports,
            (dependency) => dependency.path === path,
          ),
        ).length;
        const directory = String.replace(path, /\/[^/]+$/u, "");
        return `${directory}:${dynamic ? "lazy" : "static"}:${incoming}(${Array.join(edges(target), ",")})`;
      }),
      String.Order,
    );
  return Record.fromEntries(
    Array.flatMap(modules, (module) =>
      String.startsWith(module.path, "_deps/")
        ? []
        : [[module.path, edges(module)] as const],
    ),
  );
};

const check = Effect.gen(function* () {
  const { packageRoot, fileSystem, writeFile, absolutePath } =
    yield* ProjectFixture.make;
  for (const [path, contents] of Record.toEntries(inputs)) {
    yield* writeFile(path, contents);
  }
  const project = yield* Project.discover(packageRoot, {
    allowMissingFunctionsDirectory: true,
  });
  const load = ConfectApp.fromProject(project);
  const plan = load.pipe(
    Effect.flatMap((app) => Effect.fromResult(ConvexApp.fromConfectApp(app))),
  );
  const convexApp = yield* plan;
  const bundle = yield* Bundle.fromConvexApp(convexApp);
  for (const path of [
    "backend/functions",
    "backend/confect/_generated",
    "out",
  ]) {
    const exists = yield* fileSystem.exists(absolutePath(path));
    NodeAssert.equal(exists, false);
  }
  for (const dependency of [
    "shared/environment.ts",
    "backend/confect/groups/lazy.ts",
    "node_modules/deployment-conditions/isolate.js",
    "node_modules/deployment-conditions/action.js",
    "node_modules/schema-codec/formatter.js",
  ]) {
    NodeAssert.ok(
      Array.contains(bundle.dependencyPaths, absolutePath(dependency)),
      dependency,
    );
  }
  for (const module of bundle.modules) {
    NodeAssert.ok(module.sourceMap.length > 0);
    NodeAssert.equal(
      module.runtime,
      module.path === "worker.js" ||
        String.startsWith(module.path, "_deps/node/")
        ? "Node"
        : "Convex",
    );
    if (module.runtime === "Convex") {
      NodeAssert.ok(!String.includes(module.source, "node only"));
      NodeAssert.ok(!String.includes(module.sourceMap, "worker.impl.ts"));
      NodeAssert.ok(
        !String.includes(module.sourceMap, "dependencies.nodeAction.ts"),
      );
    }
    yield* writeFile(`virtual/${module.path}`, module.source);
    yield* writeFile(`virtual/${module.path}.map`, module.sourceMap);
  }
  yield* writeFile("virtual/invoke.mjs", exercise);
  const observations = yield* invoke(absolutePath("virtual/invoke.mjs"));
  NodeAssert.deepEqual(observations, [
    "query invoked",
    "other",
    "other schema",
    "isolate loaded",
    "table fields",
    "schema loaded",
    "node only",
    "action invoked",
  ]);
  const virtualGraph = importGraph(
    Array.map(bundle.modules, (module) => ({
      path: module.path,
      imports: [
        ...Array.map(module.staticImports, (path) => ({
          path,
          dynamic: false,
        })),
        ...Array.map(module.dynamicImports, (path) => ({
          path,
          dynamic: true,
        })),
      ],
    })),
  );
  const moduleAt = (path: string) =>
    Option.getOrThrow(
      Array.findFirst(bundle.modules, (module) => module.path === path),
    );
  NodeAssert.ok(
    Array.intersection(
      moduleAt("groups/metadata.js").staticImports,
      moduleAt("other.js").staticImports,
    ).length > 0,
  );
  NodeAssert.ok(
    Array.some(
      bundle.modules,
      (module) => module.dynamicImports.length > 0 && module.runtime === "Node",
    ),
  );
  yield* fileSystem.makeDirectory(project.functionsDirectory);
  yield* ConvexModules.write(ConvexModules.fromConvexApp(convexApp));
  const diskModules = yield* buildFromDisk(packageRoot);
  NodeAssert.deepEqual(virtualGraph, importGraph(diskModules));
  yield* writeFile("disk/invoke.mjs", exercise);
  const diskObservations = yield* invoke(absolutePath("disk/invoke.mjs"));
  NodeAssert.deepEqual(diskObservations, observations);

  yield* writeFile(
    "node_modules/deployment-conditions/isolate.js",
    `export const wrong = "invalid";`,
  );
  const failure = yield* Effect.flip(Bundle.fromConvexApp(convexApp));
  NodeAssert.ok(Bundle.ModuleBuildError.is(failure), failure.message);
  const [diagnostic] = failure.diagnostics;
  NodeAssert.equal(diagnostic.location?.file, "shared/environment.ts");
  NodeAssert.equal(diagnostic.location.line, 1);
  NodeAssert.equal(diagnostic.location.column, 9);
  yield* writeFile(
    "backend/confect/groups/metadata.impl.ts",
    String.replace(queryImpl, 'import("./lazy.js")', "import(reference)"),
  );
  const computedImportError = yield* Effect.flip(load);
  NodeAssert.ok(ConfectApp.ComputedImportError.is(computedImportError));
});

await Effect.runPromise(
  check.pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
