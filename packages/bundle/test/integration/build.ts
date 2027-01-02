import * as NodeAssert from "node:assert/strict";
import { Artifact, ProjectBundle } from "@confect/bundle";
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
import * as ModuleBundle from "../../src/internal/ModuleBundle";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";
import * as ExternalPackages from "./externalPackages";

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
  "package.json": `{
    "name":"inventory-test","type":"module",
    "imports":{
      "#issuer":{"convex":{"browser":"./isolate.js","node":"./action.js"},"default":"./host.js"},
      "#policy":{"convex":{"browser":"./public.js","node":"./policy.node.js"},"default":"./public.js"}
    },
    "exports":{"./region":{"convex":"./region.js","default":"./host.js"}}
  }`,
  "host.js": `import { basename } from "node:path"; export default basename("/host");`,
  "isolate.js": `export default "browser";`,
  "action.js": `export default "node";`,
  "public.js": `export const policy = () => "public";`,
  "policy.node.js": `export const policy = async () => (await import("./lazy.js")).policy;`,
  "lazy.js": `export const policy = "private";`,
  "region.ts": `export { default } from "@app/region";`,
  "shared/region.ts": `export default "deployment";`,
  "convex.json": `{"functions":"backend/functions"}`,
  "base.json": `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]},"verbatimModuleSyntax":true,"useDefineForClassFields":false}}`,
  "tsconfig.json": `{"extends":"./base.json"}`,
  "shared/environment.ts": `import { platform } from "deployment-conditions";
import common from "common-package";
import issuer from "#issuer";
import region from "inventory-test/region";
enum Prefix { Value = "shared" }
class Settings { value!: number }
class Environment { constructor(readonly name: string) {} }
export const environment = new Environment([Prefix.Value, platform, common.suffix, issuer, region, Object.hasOwn(new Settings(), "value")].join(":")).name;`,
  "node_modules/deployment-conditions/package.json": `{"type":"module","exports":{"convex":{"module":{"browser":"./isolate.js","node":"./action.js"}},"default":"./host.js"}}`,
  "node_modules/deployment-conditions/host.js": `export const platform = "host";`,
  "node_modules/deployment-conditions/isolate.js": `export const platform = "isolate";`,
  "node_modules/deployment-conditions/action.js": `export const platform = "action";`,
  "node_modules/common-package/package.json": `{"main":"index.cjs"}`,
  "node_modules/common-package/index.cjs": `module.exports = { suffix: "common" };`,
  "node_modules/node-package/package.json": `{"main":"index.cjs"}`,
  "node_modules/node-package/index.cjs": `module.exports = require("node:path").basename("/tmp/file");`,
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
  "backend/confect/other.spec.ts": `import "#policy";
import { FunctionSpec, GroupSpec } from "@confect/core";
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
import { policy } from "#policy";
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "run", () => Effect.promise(async () =>
    (await import("./action")).run(environment) + ":" + await policy()))),
  GroupImpl.finalize,
);`,
  "backend/confect/action.ts": `import * as NodePath from "node:path";
import filename from "node-package";
export const run = (environment: string) => NodePath.basename(environment) + ":" + filename;`,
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

const handlerContext = `import * as NodeAssert from "node:assert/strict";
const unavailable = () => NodeAssert.fail("unexpected backend call");
const context = { db: {}, meta: {}, auth: {}, storage: {}, scheduler: {},
  runQuery: unavailable, runMutation: unavailable, runAction: unavailable, vectorSearch: unavailable };`;

const exerciseIsolate = `${handlerContext}
NodeAssert.equal(typeof globalThis.require, "undefined");
const group = await import("./groups/metadata.js");
NodeAssert.equal(group.experimental_reuseContext, true);
NodeAssert.equal(group.read.isPublic, true);
NodeAssert.equal(group.read.isQuery, true);
const result = await group.read._handler(context, {});
NodeAssert.ok(result.startsWith("shared:isolate:common:browser:deployment:false:worker:run:"), result);
NodeAssert.ok(result.replaceAll("\\\\", "/").includes("confect/groups/lazy.ts:2:"), result);
console.log("query invoked");
NodeAssert.equal((await import("./other.js")).unrelated.isQuery, true);
NodeAssert.equal((await import("./http.js")).default.isRouter, true);
NodeAssert.deepEqual((await import("./auth.config.js")).default.providers, []);
NodeAssert.ok((await import("./crons.js")).default);
console.log("isolate loaded");
NodeAssert.deepEqual(Object.keys((await import("./schema.js")).default.tables), ["jobs"]);
console.log("schema loaded");`;

const exerciseNode = `${handlerContext}
NodeAssert.equal(typeof globalThis.require, "function");
const { run } = await import("./worker.js");
NodeAssert.equal(run.isAction, true);
NodeAssert.equal(run.isInternal, true);
NodeAssert.equal(await run._handler(context, {}), "shared:action:common:node:deployment:false:file:private");
console.log("action invoked");`;

const invoke = Effect.fn("BundleTest.invoke")(function* (
  script: string,
  executorArguments: ReadonlyArray<string> = [],
) {
  const child = yield* ChildProcess.make("node", [
    "--enable-source-maps",
    ...executorArguments,
    script,
  ]);
  const [output, status] = yield* Effect.all(
    [child.all.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: "unbounded" },
  );
  NodeAssert.equal(status, 0, output);
  return String.split(String.trim(output), /\r?\n/u);
});

const authBuild = {
  entryPoints: ["auth.config"],
  platform: "browser",
  splitting: false,
} as const;
const buildFromDisk = Effect.fn("BundleTest.buildFromDisk")(function* (
  packageRoot: string,
  functionsDirectory: string,
  builds: ReadonlyArray<{
    readonly entryPoints: ReadonlyArray<string>;
    readonly platform: "browser" | "node";
    readonly splitting: boolean;
  }> = [
    {
      entryPoints: ["groups/metadata", "other", "http", "crons"],
      platform: "browser",
      splitting: true,
    },
    { entryPoints: ["worker"], platform: "node", splitting: true },
    authBuild,
    { entryPoints: ["schema"], platform: "browser", splitting: false },
  ],
) {
  const results = yield* Effect.forEach(
    builds,
    ({ entryPoints, platform, splitting }) =>
      Effect.promise(() =>
        Esbuild.build({
          absWorkingDir: packageRoot,
          entryPoints: Array.map(
            entryPoints,
            (name) => `${functionsDirectory}/${name}.ts`,
          ),
          outbase: functionsDirectory,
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
  const project = yield* Project.discover(packageRoot);
  const confectAppEffect = ConfectApp.fromProject(project);
  const convexAppEffect = confectAppEffect.pipe(
    Effect.flatMap((confectApp) =>
      Effect.fromResult(ConvexApp.fromConfectApp(confectApp)),
    ),
  );
  const convexApp = yield* convexAppEffect;
  yield* writeFile("shared/region.ts");
  yield* writeFile("region.ts");
  const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
  yield* writeFile("shared/region.ts", inputs["shared/region.ts"]);
  yield* writeFile("region.ts", inputs["region.ts"]);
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
    "shared/region.ts",
    "region.ts",
    "isolate.js",
    "action.js",
    "backend/confect/groups/lazy.ts",
    "node_modules/deployment-conditions/isolate.js",
    "node_modules/deployment-conditions/action.js",
    "node_modules/schema-codec/formatter.js",
  ]) {
    NodeAssert.ok(
      Array.contains(moduleBundle.dependencyPaths, absolutePath(dependency)),
      dependency,
    );
  }
  for (const module of moduleBundle.modules) {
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
      NodeAssert.ok(!String.includes(module.sourceMap, "node-package"));
      NodeAssert.ok(!String.includes(module.sourceMap, "worker.impl.ts"));
      NodeAssert.ok(
        !String.includes(module.sourceMap, "dependencies.nodeAction.ts"),
      );
    }
    yield* writeFile(`virtual/${module.path}`, module.source);
    yield* writeFile(`virtual/${module.path}.map`, module.sourceMap);
  }
  const invokeBundle = Effect.fn("BundleTest.invokeBundle")(function* (
    directory: string,
  ) {
    yield* writeFile(`${directory}/isolate.mjs`, exerciseIsolate);
    yield* writeFile(`${directory}/node.mjs`, exerciseNode);
    const isolate = yield* invoke(absolutePath(`${directory}/isolate.mjs`));
    const node = yield* invoke(absolutePath(`${directory}/node.mjs`), [
      "--input-type=commonjs",
      "--eval",
      `import(require("node:url").pathToFileURL(process.argv[1]).href)`,
    ]);
    return [...isolate, ...node];
  });
  const observations = yield* invokeBundle("virtual");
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
    Array.map(moduleBundle.modules, (module) => ({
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
      Array.findFirst(moduleBundle.modules, (module) => module.path === path),
    );
  NodeAssert.ok(
    Array.intersection(
      moduleAt("groups/metadata.js").staticImports,
      moduleAt("other.js").staticImports,
    ).length > 0,
  );
  NodeAssert.ok(
    Array.some(
      moduleBundle.modules,
      (module) => module.dynamicImports.length > 0 && module.runtime === "Node",
    ),
  );
  yield* fileSystem.makeDirectory(project.functionsDirectory);
  yield* ConvexModules.write(ConvexModules.fromConvexApp(convexApp));
  const diskModules = yield* buildFromDisk(packageRoot, "backend/functions");
  NodeAssert.deepEqual(virtualGraph, importGraph(diskModules));
  const diskObservations = yield* invokeBundle("disk");
  NodeAssert.deepEqual(diskObservations, observations);

  const workerImpl = "backend/confect/worker.impl.ts";
  for (const specifier of [
    "./other.spec",
    "./_generated/spec",
    "./_generated/refs",
  ]) {
    yield* writeFile(
      workerImpl,
      `${inputs[workerImpl]}\nimport "${specifier}";`,
    );
    const error = yield* Effect.flip(confectAppEffect);
    NodeAssert.ok(
      ConfectApp.StaticImportRequiredError.is(error),
      error.message,
    );
    NodeAssert.equal(error.importerFilePath, absolutePath("policy.node.js"));
  }
  const querySpec = "backend/confect/other.spec.ts";
  yield* writeFile(
    "backend/confect/shared.js",
    `export { policy } from "./alias.js";`,
  );
  yield* writeFile(
    "backend/confect/alias.js",
    `export { policy } from "#policy";`,
  );
  yield* writeFile(
    querySpec,
    String.replace(inputs[querySpec], "#policy", "./shared.js"),
  );
  yield* writeFile(
    workerImpl,
    `${String.replace(inputs[workerImpl], "#policy", "./shared.js")}\nimport "./_generated/refs";`,
  );
  const sharedError = yield* Effect.flip(confectAppEffect);
  NodeAssert.ok(ConfectApp.StaticImportRequiredError.is(sharedError));
  NodeAssert.equal(
    sharedError.importerFilePath,
    absolutePath("policy.node.js"),
  );
  yield* writeFile(querySpec, inputs[querySpec]);
  yield* writeFile(workerImpl, inputs[workerImpl]);
  yield* writeFile("public.js", inputs["policy.node.js"]);
  const invalidSpec = yield* Effect.flip(confectAppEffect);
  NodeAssert.ok(ConfectApp.StaticImportRequiredError.is(invalidSpec));
  NodeAssert.equal(invalidSpec.importerFilePath, absolutePath("public.js"));
  yield* writeFile("public.js", inputs["public.js"]);

  yield* writeFile(
    "node_modules/deployment-conditions/isolate.js",
    `export const wrong = "invalid";`,
  );
  const failure = yield* Effect.flip(ModuleBundle.fromConvexApp(convexApp));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(failure), failure.message);
  const [diagnostic] = failure.diagnostics;
  NodeAssert.equal(diagnostic.location?.file, "shared/environment.ts");
  NodeAssert.equal(diagnostic.location.line, 1);
  NodeAssert.equal(diagnostic.location.column, 9);
  yield* writeFile(
    "isolate.js",
    `export default () => import(globalThis.target);`,
  );
  const deployedImportError = yield* Effect.flip(confectAppEffect);
  NodeAssert.ok(ConfectApp.ComputedImportError.is(deployedImportError));
  yield* writeFile("isolate.js", `import "node:fs"; export default "wrong";`);
  const deployedDependencyError = yield* Effect.flip(convexAppEffect);
  NodeAssert.ok(ConvexApp.NodeDependencyError.is(deployedDependencyError));
  yield* writeFile("isolate.js", inputs["isolate.js"]);
  yield* writeFile(
    "backend/confect/groups/metadata.impl.ts",
    String.replace(queryImpl, 'import("./lazy.js")', "import(reference)"),
  );
  const computedImportError = yield* Effect.flip(confectAppEffect);
  NodeAssert.ok(ConfectApp.ComputedImportError.is(computedImportError));
});

const checkOptionalRequire = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath } =
    yield* ExternalPackages.fixture;
  yield* writeFile(
    "package.json",
    `{"type":"module","optionalDependencies":{"@fixture/accelerator":"*"}}`,
  );
  yield* writeFile(
    "node_modules/common/index.js",
    `try { module.exports = require("@fixture/accelerator"); }
     catch { module.exports = "fallback"; }`,
  );
  yield* writeFile(
    "convex/runtime.ts",
    `"use node";
     import { actionGeneric } from "convex/server";
     import value from "common";
     export const run = actionGeneric({handler: () => value});`,
  );
  for (const config of [`{}`, `{"node":{"externalPackages":["*"]}}`]) {
    yield* writeFile("convex.json", config);
    const project = yield* Project.discover(packageRoot);
    const projectBundle = yield* ProjectBundle.fromProject(project);
    NodeAssert.ok(
      Array.some(projectBundle.root.modules, (module) =>
        Array.some(
          module.externalImports,
          (specifier) => specifier === "@fixture/accelerator",
        ),
      ),
    );
    const artifact = yield* Artifact.fromProjectBundle(projectBundle);
    const encoded = yield* Artifact.encode(artifact);
    const decoded = yield* Artifact.decode(encoded);
    NodeAssert.deepEqual(decoded.contents.options.externalPackages, []);
    for (const module of decoded.contents.modules) {
      if (module.runtime === "Node") {
        NodeAssert.deepEqual(module.externalPackages, []);
        yield* writeFile(`output/${module.path}`, module.source);
      }
    }
    yield* writeFile(
      "output/check-optional.mjs",
      `import { createRequire } from "node:module";
       globalThis.require = createRequire(import.meta.url);
       const { run } = await import("./runtime.js");
       console.log(await run._handler({}, {}));`,
    );
    const output = yield* invoke(absolutePath("output/check-optional.mjs"));
    NodeAssert.deepEqual(output, ["fallback"]);
  }
  yield* writeFile(
    "node_modules/common/index.js",
    `module.exports = require("@fixture/accelerator");`,
  );
  const project = yield* Project.discover(packageRoot);
  const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(failure));
});

const workerImpl = `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import spec from "./worker.spec";
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "run", () => Effect.succeed("ok"))),
  GroupImpl.finalize,
);`;

const checkExternalAlias = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ExternalPackages.fixture;
  yield* writeFile("convex.json", `{"node":{"externalPackages":["*"]}}`);
  yield* writeFile(
    "tsconfig.json",
    `{"compilerOptions":{"paths":{"shared":["./missing","./local.ts"],"server-only":["./marker.ts"]}}}`,
  );
  yield* writeFile(
    "convex/runtime.ts",
    `"use node";
     import "server-only";
     import { actionGeneric } from "convex/server";
     import value from "shared";
     export const run = actionGeneric({handler: () => value});`,
  );
  yield* writeFile(
    "confect/worker.spec.ts",
    inputs["backend/confect/worker.spec.ts"],
  );
  yield* writeFile(
    "confect/worker.impl.ts",
    `import "./helper";\n${workerImpl}`,
  );
  yield* writeFile("confect/helper.ts", `import "server-only";`);
  yield* writeFile(
    "confect/auth.ts",
    `import "server-only"; export default { providers: [] };`,
  );
  for (const marker of ["installed", "local", "absent"]) {
    const local = marker === "local";
    if (local) {
      yield* writeFile("local.ts", `export default "checked-local";`);
      yield* writeFile("marker.ts", `console.log("checked-marker");`);
    }
    if (marker === "absent") {
      yield* fileSystem.remove(absolutePath("local.ts"));
      yield* fileSystem.remove(absolutePath("marker.ts"));
      yield* fileSystem.remove(absolutePath("node_modules/server-only"), {
        recursive: true,
      });
    }
    const project = yield* Project.discover(packageRoot);
    if (marker === "installed") {
      const failure = yield* Effect.flip(ConfectApp.fromProject(project));
      NodeAssert.ok(ConfectApp.ImplLoadError.is(failure));
      NodeAssert.match(failure.message, /marker-should-not-run/u);
    }
    const projectBundle = yield* ProjectBundle.fromProject(project);
    NodeAssert.deepEqual(
      Array.map(projectBundle.options.externalPackages, ({ name }) => name),
      local ? [] : ["shared"],
    );
    NodeAssert.equal(
      Array.some(projectBundle.root.modules, (module) =>
        String.includes(module.source, "checked-local"),
      ),
      local,
    );
    const artifact = yield* Artifact.fromProjectBundle(projectBundle);
    for (const module of artifact.contents.modules) {
      yield* writeFile(`output/${module.path}`, module.source);
    }
    yield* writeFile(
      "output/check-marker.mjs",
      `import "./runtime.js"; import "./auth.config.js"; console.log("done");`,
    );
    const output = yield* invoke(absolutePath("output/check-marker.mjs"));
    NodeAssert.deepEqual(
      output,
      local ? ["checked-marker", "checked-marker", "done"] : ["done"],
    );
    if (local) {
      yield* writeFile(
        "marker.ts",
        `throw new Error("checked-marker-failure");`,
      );
      const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
      NodeAssert.ok(ConfectApp.ImplLoadError.is(failure));
      NodeAssert.match(failure.message, /checked-marker-failure/u);
    }
  }
});

const checkLiteralPaths = Effect.gen(function* () {
  const { packageRoot, fileSystem, writeFile, absolutePath } =
    yield* ProjectFixture.make;
  const root = "area#blue";
  yield* writeFile("convex.json", `{"functions":"${root}/convex"}`);
  const confect = `${root}/confect`;
  yield* fileSystem.makeDirectory(absolutePath(`${root}/convex`), {
    recursive: true,
  });
  for (const path of ["50%/jobs", "team#1/tasks", "team"]) {
    yield* writeFile(
      `${confect}/tables/${path}.ts`,
      `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
export default Table.make(() => { console.log("${path}"); return Schema.Struct({ name: Schema.String }); });`,
    );
  }
  const settings =
    process.platform !== "win32" ? "area?green/settings" : "settings";
  const settingsPath = `${confect}/${settings}.ts`;
  yield* writeFile(settingsPath, `export default "issuer";`);
  yield* writeFile(
    `${confect}/auth.ts`,
    `import settings from "./${String.replace(settings, "?", "%3F")}.js?raw#blue";
export default { settings };`,
  );
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
  NodeAssert.ok(
    Array.contains(moduleBundle.dependencyPaths, absolutePath(settingsPath)),
  );
  const projectBundle = yield* ProjectBundle.fromProject(project);
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  const artifactBytes = yield* Artifact.encode(artifact);
  const decoded = yield* Artifact.decode(artifactBytes);
  NodeAssert.equal(
    decoded.contents.options.functionsDirectory,
    `${root}/convex`,
  );
  for (const dependency of moduleBundle.dependencyPaths) {
    NodeAssert.notEqual(dependency, absolutePath("area"));
    NodeAssert.notEqual(dependency, absolutePath(`${confect}/area`));
    NodeAssert.ok(!String.includes(dependency, "_generated"), dependency);
    NodeAssert.ok(!String.includes(dependency, "?raw"), dependency);
  }
  for (const module of moduleBundle.modules) {
    yield* writeFile(`virtual/${module.path}`, module.source);
  }
  yield* writeFile(
    "virtual/check.mjs",
    `import * as NodeAssert from "node:assert/strict";
import schema from "./schema.js";
import auth from "./auth.config.js";
NodeAssert.equal(auth.settings, "issuer");
NodeAssert.deepEqual(Object.keys(schema.tables).sort(), ["jobs", "tasks", "team"]);`,
  );
  const loadedTables = yield* invoke(absolutePath("virtual/check.mjs"));
  NodeAssert.deepEqual(Array.sort(loadedTables, String.Order), [
    "50%/jobs",
    "team",
    "team#1/tasks",
  ]);
});

const checkClientBoundary = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","imports":{"#policy":{"convex":"./policy.js","default":"./host.js"}}}`,
  );
  yield* writeFile("host.js", `export const policy = { name: "worker" };`);
  yield* writeFile("policy.js", `export { policy } from "./leaf.js";`);
  yield* writeFile(
    "leaf.js",
    `export { Auth as policy } from "@confect/server/Auth";`,
  );
  yield* writeFile(
    "confect/auth.ts",
    `import { policy } from "../policy.js"; export default { policy };`,
  );
  yield* writeFile(
    "confect/tables/jobs.ts",
    `import { policy } from "#policy";
import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
export default Table.make(() => Schema.Struct({ [policy.name]: Schema.String }));`,
  );
  const project = yield* Project.discover(packageRoot);
  const error = yield* Effect.flip(ConfectApp.fromProject(project));
  NodeAssert.ok(ConfectApp.ServerImportError.is(error));
  NodeAssert.equal(error.source.role, "table");
  NodeAssert.equal(error.moduleSpecifier, "@confect/server/Auth");
  yield* fileSystem.remove(absolutePath("confect/auth.ts"));
  yield* writeFile("policy.js", `export { Auth as policy } from "bridge";`);
  yield* writeFile(
    "node_modules/bridge/package.json",
    `{"type":"module","exports":"./index.js"}`,
  );
  const bridge = "node_modules/bridge/index.js";
  yield* writeFile(bridge, `export { Auth } from "@confect/server/Auth";`);
  const tableProject = yield* Project.discover(packageRoot);
  const installedError = yield* Effect.flip(
    ConfectApp.fromProject(tableProject),
  );
  NodeAssert.ok(ConfectApp.ServerImportError.is(installedError));
  NodeAssert.equal(installedError.source.role, "table");
  NodeAssert.equal(installedError.importerFilePath, absolutePath(bridge));
  NodeAssert.equal(installedError.moduleSpecifier, "@confect/server/Auth");
});

const checkProviderRoots = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath } = yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","imports":{"#provider":{"browser":"./frontend.tsx","default":"./server.js"}}}`,
  );
  yield* writeFile("frontend.tsx", `export default <main />;`);
  yield* writeFile(
    "server.js",
    `import * as Layer from "effect/Layer"; export default Layer.empty;`,
  );
  yield* writeFile(
    "confect/worker.spec.ts",
    inputs["backend/confect/worker.spec.ts"],
  );
  yield* writeFile("confect/worker.impl.ts", workerImpl);
  for (const role of ["dependencies", "dependencies.query"]) {
    yield* writeFile(
      `confect/${role}.ts`,
      `export { default } from "#provider";`,
    );
  }
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
  NodeAssert.ok(
    !Array.contains(moduleBundle.dependencyPaths, absolutePath("frontend.tsx")),
  );
  NodeAssert.ok(
    Array.some(moduleBundle.modules, (module) => module.path === "worker.js"),
  );
});

const checkBrowserReplacement = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","browser":{"service":"./confect/browser.js"}}`,
  );
  yield* writeFile(
    "node_modules/service/package.json",
    `{"type":"module","main":"index.js"}`,
  );
  yield* writeFile("node_modules/service/index.js", `export default ["host"];`);
  yield* writeFile(
    "neighbor/package.json",
    `{"name":"neighbor","type":"module","exports":"./index.js"}`,
  );
  yield* writeFile(
    "neighbor/index.js",
    `export { default } from "import-only";`,
  );
  yield* writeFile(
    "node_modules/import-only/package.json",
    `{"type":"module","exports":{"import":"./index.js"}}`,
  );
  yield* writeFile(
    "node_modules/import-only/index.js",
    `export default "neighbor";`,
  );
  yield* fileSystem.symlink(
    absolutePath("neighbor"),
    absolutePath("node_modules/neighbor"),
  );
  yield* writeFile(
    "confect/auth.ts",
    `import names from "service"; export default { names };`,
  );
  const browserSource = `import names from "./_generated/tableNames";
import neighbor from "neighbor";
export default [...names, neighbor];`;
  yield* writeFile("confect/browser.js", browserSource);
  const project = yield* Project.discover(packageRoot);
  const confectAppEffect = ConfectApp.fromProject(project);
  const confectApp = yield* confectAppEffect;
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const uncheckedSource = `export default () => import(globalThis.target);`;
  yield* writeFile("confect/browser.js", uncheckedSource);
  const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
  for (const module of moduleBundle.modules) {
    yield* writeFile(`virtual/${module.path}`, module.source);
  }
  const checkAuth = `import * as NodeAssert from "node:assert/strict";
import auth from "./auth.config.js";
NodeAssert.deepEqual(auth.names, ["neighbor"]);`;
  yield* writeFile("virtual/check.mjs", checkAuth);
  yield* invoke(absolutePath("virtual/check.mjs"));
  const error = yield* Effect.flip(confectAppEffect);
  NodeAssert.ok(ConfectApp.ComputedImportError.is(error));
  yield* writeFile("confect/browser.js", browserSource);
  yield* ConvexModules.write(ConvexModules.fromConvexApp(convexApp));
  yield* buildFromDisk(packageRoot, "convex", [authBuild]);
  yield* writeFile("disk/check.mjs", checkAuth);
  yield* invoke(absolutePath("disk/check.mjs"));
  yield* writeFile("confect/browser.js", uncheckedSource);
  yield* writeFile(
    "package.json",
    `{"type":"module","browser":{"service.js":"./confect/browser.js"}}`,
  );
  const implicitProject = yield* Project.discover(packageRoot);
  const implicitConfectApp = yield* ConfectApp.fromProject(implicitProject);
  const implicitConvexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(implicitConfectApp),
  );
  const unchecked = yield* Effect.flip(
    ModuleBundle.fromConvexApp(implicitConvexApp),
  );
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(unchecked));
  NodeAssert.match(unchecked.message, /unchecked application file/u);
});

const checkInstalledSuffix = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath } = yield* ProjectFixture.make;
  yield* writeFile(
    "node_modules/service/package.json",
    `{"type":"module","main":"index.js"}`,
  );
  yield* writeFile(
    "node_modules/service/index.js",
    `export { default } from "./part.js?v=1";`,
  );
  yield* writeFile("node_modules/service/part.js", `export default "issuer";`);
  yield* writeFile(
    "confect/auth.ts",
    `import issuer from "service"; export default { issuer };`,
  );
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
  const part = absolutePath("node_modules/service/part.js");
  NodeAssert.ok(Array.contains(moduleBundle.dependencyPaths, part), part);
  NodeAssert.ok(!Array.contains(moduleBundle.dependencyPaths, `${part}?v=1`));
});

await Effect.runPromise(
  checkLiteralPaths.pipe(
    Effect.andThen(checkOptionalRequire),
    Effect.andThen(checkExternalAlias),
    Effect.andThen(checkClientBoundary),
    Effect.andThen(checkProviderRoots),
    Effect.andThen(checkBrowserReplacement),
    Effect.andThen(checkInstalledSuffix),
    Effect.andThen(check),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);
