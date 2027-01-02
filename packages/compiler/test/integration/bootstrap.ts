import * as NodeAssert from "node:assert/strict";
import { ConfectApp, Project, Source } from "@confect/compiler";
import * as Bootstrap from "../../src/internal/Bootstrap";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Path from "effect/Path";
import * as String from "effect/String";
import * as ProjectFixture from "../ProjectFixture";

const conditionalComponent = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath } = yield* ProjectFixture.make;
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
import queue from "queue/convex.config";
const convexApp = defineApp();
convexApp.use(queue);
export default convexApp;`,
  );
  yield* writeFile(
    "node_modules/queue/package.json",
    `{"name":"queue","type":"module","exports":{
      "./convex.config":{"convex":"./isolate.js","default":"./worker.js"},
      "./_generated/component.js":{"types":"./component.d.ts"}
    }}`,
  );
  for (const target of ["isolate", "worker"]) {
    yield* writeFile(
      `node_modules/queue/${target}.js`,
      `import { defineComponent } from "convex/server";
export default defineComponent("queue");`,
    );
  }
  yield* writeFile(
    "node_modules/queue/component.d.ts",
    "export type ComponentApi<Name> = { queue: Name };",
  );
  const project = yield* Project.discover(packageRoot);
  for (const load of [
    ConfectApp.fromProjectForBundle,
    ConfectApp.fromProject,
  ]) {
    const confectApp = yield* load(project);
    const registry = Array.findFirst(
      confectApp.helperModules,
      (helper) =>
        helper.absoluteFilePath ===
        absolutePath("confect/_generated/components.ts"),
    );
    NodeAssert.equal(registry._tag, "Some");
    NodeAssert.ok(
      String.includes(
        registry.value.sourceText,
        `import("queue/_generated/component.js").ComponentApi<"queue">`,
      ),
      registry.value.sourceText,
    );
  }
});

const cleanProject = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
  yield* writeFile(
    "backend/functions/convex.config.ts",
    `import { defineApp } from "convex/server";
import cache from "@child/convex.config.js";
import exactCache, { exactName } from "@cache";
import { mountName } from "@cache";
import installed from "installed/convex.config";
import shared from "child-pkg";
const app = defineApp();
app.use(cache);
app.use(cache, { name: mountName });
app.use(exactCache, { name: exactName });
app.use(installed);
app.use(shared, { name: "directChild" });
export default app;`,
  );
  yield* writeFile(
    "child/convex.config.ts",
    `import { defineComponent } from "convex/server";
import grandchild from "../grandchild/convex.config";
const cache = defineComponent("cache");
cache.use(grandchild);
export const mountName = "otherCache";
export const exactName = "exactCache";
export default cache;`,
  );
  yield* writeFile(
    "grandchild/convex.config.ts",
    `import { defineComponent } from "convex/server";
export default defineComponent("grandchild");`,
  );
  yield* writeFile(
    "child/_generated/component.d.ts",
    `export type ComponentApi<Name> = { readonly name: Name };`,
  );
  yield* writeFile("tsconfig.json", `{"extends":"./base.json"}`);
  yield* writeFile(
    "base.json",
    `{"compilerOptions":{"paths":{"@app/*":["./backend/confect/*"],"@child/*":["./child/*"],"@cache":["./child/convex.config.ts"]}}}`,
  );
  yield* writeFile(
    "node_modules/installed/package.json",
    `{"name":"installed","exports":{"./convex.config":"./convex.config.cjs"}}`,
  );
  yield* writeFile(
    "node_modules/installed/convex.config.cjs",
    `const parent = require("convex/server").defineComponent("installed");
parent.use(require("./child/convex.config.cjs"));
const child = require("./esm/convex.config.mjs");
if (child.mountName !== "nestedEsm") throw new Error("lost named component export");
parent.use(child.default);
parent.use(require("child-pkg"));
module.exports = parent;`,
  );
  yield* writeFile(
    "node_modules/installed/child/convex.config.cjs",
    `module.exports = require("convex/server").defineComponent("nestedInstalled");`,
  );
  yield* writeFile(
    "node_modules/installed/esm/convex.config.mjs",
    `import { defineComponent } from "convex/server";
export const mountName = "nestedEsm";
export default defineComponent(mountName);`,
  );
  yield* writeFile(
    "node_modules/child-pkg/package.json",
    `{"name":"child-pkg","exports":"./convex.config.cjs"}`,
  );
  yield* writeFile(
    "node_modules/child-pkg/convex.config.cjs",
    `module.exports = require("convex/server").defineComponent("nestedPackage");`,
  );
  yield* writeFile(
    "backend/confect/tsconfig.json",
    `{"compilerOptions":{"paths":{"@app/*":["./wrong/*"],"conditioned":["./wrong/ordinary.ts"],"nested-only":["./wrong/ordinary.ts"]}}}`,
  );
  yield* writeFile(
    "backend/confect/wrong/ordinary.ts",
    `throw new Error("nested alias map");`,
  );
  yield* writeFile(
    "node_modules/conditioned/package.json",
    `{"exports":{".":{"compiler-test":"./entry.mjs","default":"./missing.js"},"./value":"./value.cjs","./bridge":{"compiler-test":"./server.mjs","default":"./entry.mjs"}}}`,
  );
  yield* writeFile(
    "node_modules/conditioned/entry.mjs",
    `export const name = "jobs";`,
  );
  yield* writeFile(
    "node_modules/conditioned/value.cjs",
    `module.exports = "jobs";`,
  );
  yield* writeFile(
    "node_modules/conditioned/server.mjs",
    `export * from "@confect/server";`,
  );
  yield* writeFile(
    "node_modules/conditioned/bridge.cjs",
    `module.exports = require("./server");`,
  );
  yield* writeFile("node_modules/conditioned/server.ts", `export {};`);
  yield* writeFile(
    "node_modules/conditioned/server.js",
    `module.exports = require("@confect/server");`,
  );
  yield* writeFile(
    "node_modules/conditioned/inner",
    `module.exports = require("@confect/server/Auth");`,
  );
  yield* writeFile(
    "backend/confect/ordinary.js",
    `throw new Error("loaded a different file from the checked TypeScript module");`,
  );
  yield* writeFile(
    "backend/confect/ordinary.ts",
    `import type { PathLike } from "node:fs";
import * as NodeModule from "node:module";
const createRequire = "isBuiltin";
const { [createRequire]: isBuiltin } = NodeModule;
if (!isBuiltin("node:fs")) throw new Error("variable key");
enum Queue { Jobs = "jobs" }
class Config { constructor(readonly queue: PathLike) {} }
const key = (exports: Record<string, string>) => exports["."];
const data = { createRequire: () => Queue.Jobs };
const info = { createRequire: data.createRequire() };
export const configuration = new Config(key({ ".": info.createRequire }));`,
  );
  yield* writeFile(
    "backend/confect/tables/nested/jobs.ts",
    `import { Table } from "@confect/core";
import { name } from "conditioned";
import jobName from "conditioned/value";
import { configuration } from "@app/ordinary";
import { configuration as relative } from "../../ordinary";
import { Id } from "../../_generated/id";
if (relative !== configuration) throw new Error("duplicate module identity");
if (!Id(name) || jobName !== "jobs" || configuration.queue !== jobName) throw new Error("missing ID or config");
export default Table.make(() => { throw new Error("forced fields"); });`,
  );
  yield* writeFile(
    "backend/confect/groups.spec.ts",
    `import { GroupSpec } from "@confect/core";
export default GroupSpec.makeNode();`,
  );
  yield* writeFile(
    "backend/confect/groups.impl.ts",
    `import spec from "./groups.spec";
import { GroupImpl } from "./_generated/server";
export default GroupImpl.finalize(GroupImpl.make(spec));`,
  );
  yield* writeFile(
    "backend/confect/groups/jobs.spec.ts",
    `import { FunctionSpec, GroupSpec } from "@confect/core";
import type { DatabaseReader } from "@confect/server";
import { components } from "../_generated/components";
import jobs from "../_generated/tables/jobs.js";
if (jobs.tableName !== "jobs" || !components.otherCache) throw new Error("missing helpers");
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name: "list",
  args: () => { throw new Error("forced args"); },
  returns: () => { throw new Error("forced returns"); },
  error: () => { throw new Error("forced error"); },
}));`,
  );
  yield* writeFile(
    "backend/confect/lazy.ts",
    `throw new Error("executed deferred module"); export const handler = () => {};`,
  );
  yield* writeFile(
    "backend/confect/groups/jobs.impl.ts",
    `import * as Layer from "effect/Layer";
import { Ref } from "@confect/core";
import spec from "./jobs.spec";
import { DatabaseReader } from "../_generated/services";
import { FunctionImpl, MiddlewareImpl, GroupImpl } from "../_generated/server";
import refs from "../_generated/refs";
const list = refs.public.groups.jobs.list;
if (!DatabaseReader || !MiddlewareImpl || spec.name !== "" || !Ref.hasErrorSchema(list) || Ref.getConvexFunctionName(list) !== "groups/jobs:list") throw new Error("invalid assembled helpers");
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "list", async () => (await import("../lazy")).handler())),
  GroupImpl.finalize,
);`,
  );
  for (const role of [
    "dependencies",
    "dependencies.query",
    "dependencies.nodeAction",
    "auth",
    "crons",
    "http",
  ]) {
    yield* writeFile(
      `backend/confect/${role}.ts`,
      `import refs from "./_generated/refs";
throw new Error("executed ${role}");
export default { refs };`,
    );
  }
  const project = yield* Project.discover(packageRoot);
  const bootstrap = yield* Bootstrap.fromProject(project);
  const componentsModule = Array.findFirst(
    bootstrap.helperModules,
    ({ logicalModulePath }) =>
      logicalModulePath === "backend/confect/_generated/components.ts",
  );
  NodeAssert.ok(componentsModule._tag === "Some");
  NodeAssert.match(componentsModule.value.sourceText, /ComponentApi<"cache">/u);
  NodeAssert.match(
    componentsModule.value.sourceText,
    /ComponentApi<"otherCache">/u,
  );
  NodeAssert.match(
    componentsModule.value.sourceText,
    /ComponentApi<"exactCache">/u,
  );
  NodeAssert.match(componentsModule.value.sourceText, /"installed":/u);
  NodeAssert.match(componentsModule.value.sourceText, /"directChild":/u);
  NodeAssert.doesNotMatch(componentsModule.value.sourceText, /grandchild/u);
  NodeAssert.doesNotMatch(
    componentsModule.value.sourceText,
    /nestedInstalled/u,
  );
  NodeAssert.doesNotMatch(
    componentsModule.value.sourceText,
    /nestedEsm|nestedPackage/u,
  );
  const withoutFiles = yield* Bootstrap.evaluate(bootstrap);
  NodeAssert.equal(withoutFiles.evaluation.declarations.length, 3);
  NodeAssert.ok(
    Array.contains(
      withoutFiles.dependencyPaths,
      absolutePath("child/convex.config.ts"),
    ),
  );
  NodeAssert.deepEqual(
    Array.filter(withoutFiles.dependencyPaths, (filePath) =>
      String.includes("_generated")(filePath),
    ),
    [absolutePath("backend/confect/_generated/.confect-outputs.json")],
  );
  const hasHelpers = yield* fileSystem.exists(
    absolutePath("backend/confect/_generated"),
  );
  const hasSdk = yield* fileSystem.exists(
    absolutePath("backend/functions/_generated"),
  );
  NodeAssert.equal(hasHelpers, false);
  NodeAssert.equal(hasSdk, false);
  for (const { logicalModulePath } of bootstrap.helperModules) {
    yield* writeFile(logicalModulePath);
  }
  const withStaleFiles = yield* Bootstrap.evaluate(bootstrap);
  NodeAssert.deepEqual(
    withStaleFiles.evaluation.declarations,
    withoutFiles.evaluation.declarations,
  );
  yield* writeFile(
    "backend/confect/http.ts",
    `import "./_generated/obsolete"; export default {};`,
  );
  yield* writeFile("backend/confect/_generated/obsolete.ts", "export {};");
  const obsoleteHelperError = yield* Effect.flip(
    ConfectApp.fromProject(project),
  );
  NodeAssert.ok(
    ConfectApp.UnresolvedImportError.is(obsoleteHelperError),
    obsoleteHelperError.message,
  );
  yield* writeFile(
    "backend/confect/groups.spec.ts",
    `import "conditioned/bridge"; throw new Error("executed unsafe Spec");`,
  );
  const serverImportError = yield* Effect.flip(ConfectApp.fromProject(project));
  NodeAssert.ok(
    ConfectApp.ServerImportError.is(serverImportError),
    serverImportError.message,
  );
  NodeAssert.equal(serverImportError.moduleSpecifier, "@confect/server");
  yield* writeFile(
    "node_modules/conditioned/server.mjs",
    `import "./bridge.cjs";`,
  );
  const commonJsServerImportError = yield* Effect.flip(
    ConfectApp.fromProject(project),
  );
  NodeAssert.ok(
    ConfectApp.ServerImportError.is(commonJsServerImportError),
    commonJsServerImportError.message,
  );
  NodeAssert.equal(
    commonJsServerImportError.importerFilePath,
    absolutePath("node_modules/conditioned/server.js"),
  );
  yield* writeFile(
    "node_modules/conditioned/bridge.cjs",
    `module.exports = require("./inner");`,
  );
  const extensionlessImportError = yield* Effect.flip(
    ConfectApp.fromProject(project),
  );
  NodeAssert.ok(
    ConfectApp.ServerImportError.is(extensionlessImportError),
    extensionlessImportError.message,
  );
  NodeAssert.equal(
    extensionlessImportError.importerFilePath,
    absolutePath("node_modules/conditioned/inner"),
  );
  NodeAssert.equal(
    extensionlessImportError.moduleSpecifier,
    "@confect/server/Auth",
  );
  for (const [moduleSource, tag] of [
    [`import "./local.cjs";`, "CommonJsError"],
    [`import "./local.cts";`, "CommonJsError"],
    [`const data = require("./local");`, "CommonJsError"],
    [`module.exports = {};`, "CommonJsError"],
    [`module.exports.name = "jobs";`, "CommonJsError"],
    [`exports.name = "jobs";`, "CommonJsError"],
    [`import value = require("./local");`, "CommonJsError"],
    [`export = {};`, "CommonJsError"],
    [`const load = (path: string) => require(path);`, "CommonJsError"],
    [
      `export const lazy = (path: string) => import(path);`,
      "ComputedImportError",
    ],
    [`import "@app/_generated/id";`, "HelperPathError"],
    [`import "nested-only";`, "UnresolvedImportError"],
    [`await import("./ordinary");`, "StaticImportRequiredError"],
  ]) {
    yield* writeFile("backend/confect/groups.spec.ts", moduleSource);
    const rejected = yield* Effect.flip(ConfectApp.fromProject(project));
    NodeAssert.equal(rejected._tag, tag, rejected.message);
    NodeAssert.match(rejected.message, /groups\.spec\.ts/u);
  }
});

const linkedProject = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* fileSystem.makeDirectory(absolutePath("src"));
  yield* fileSystem.rename(
    absolutePath("confect"),
    absolutePath("src/confect"),
  );
  yield* fileSystem.symlink(
    absolutePath("src/confect"),
    absolutePath("confect"),
  );
  yield* writeFile(
    "confect/tables/nested#queue/jobs.ts",
    `import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced fields"); });`,
  );
  yield* writeFile(
    "confect/jobs.spec.ts",
    `import { GroupSpec } from "@confect/core";
import { Id } from "./_generated/id";
import jobs from "./_generated/tables/jobs";
if (jobs.tableName !== "jobs") throw new Error("missing table handle");
if (!Id("jobs")) throw new Error("missing virtual helper");
export default GroupSpec.make();`,
  );
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import spec from "./jobs.spec";
import { GroupImpl } from "./_generated/server";
export default GroupImpl.finalize(GroupImpl.make(spec));`,
  );
  const project = yield* Project.discover(packageRoot);
  const app = yield* ConfectApp.fromProject(project);
  NodeAssert.equal(
    app.groups[0]?.groupSpec.logicalModulePath,
    "confect/jobs.spec.ts",
  );
  NodeAssert.ok(
    !Array.some(app.dependencyPaths, String.includes("_generated")),
  );
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import spec from "./jobs.spec";
export const load = () => import("./tables/nested%23queue/jobs");
export default spec;`,
  );
  const dynamicImport = yield* Effect.flip(ConfectApp.fromProject(project));
  NodeAssert.ok(
    ConfectApp.StaticImportRequiredError.is(dynamicImport),
    dynamicImport.message,
  );
  NodeAssert.equal(
    dynamicImport.importerFilePath,
    absolutePath("src/confect/jobs.impl.ts"),
  );
  NodeAssert.equal(
    dynamicImport.moduleSpecifier,
    "./tables/nested%23queue/jobs",
  );
});

const linkedBackend = Effect.gen(function* () {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
  yield* fileSystem.makeDirectory(absolutePath("src/functions"), {
    recursive: true,
  });
  yield* fileSystem.symlink(absolutePath("src"), absolutePath("backend"));
  yield* writeFile(
    "backend/confect/http.ts",
    `export default () => import("../functions/_generated/api.js");`,
  );
  const project = yield* Project.discover(packageRoot);
  const missing = yield* Effect.flip(ConfectApp.fromProject(project));
  NodeAssert.ok(ConfectApp.MissingSdkError.is(missing), missing.message);
  NodeAssert.equal(
    missing.sdkDirectory,
    absolutePath("backend/functions/_generated"),
  );
  NodeAssert.equal(missing.moduleSpecifier, "../functions/_generated/api.js");
  NodeAssert.match(missing.message, /convex codegen/u);
});

const workpool = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const exampleRoot = path.resolve(
    import.meta.dirname,
    "../../../../apps/example",
  );
  const packageRoot = yield* fileSystem.makeTempDirectoryScoped({
    directory: exampleRoot,
    prefix: "compiler-workpool-",
  });
  yield* fileSystem.writeFileString(
    path.join(packageRoot, "package.json"),
    `{"type":"module"}`,
  );
  yield* fileSystem.makeDirectory(path.join(packageRoot, "convex"));
  yield* fileSystem.makeDirectory(path.join(packageRoot, "confect"));
  for (const fileName of [
    "confect/app.ts",
    "confect/workpool.ts",
    "confect/workpool.spec.ts",
    "confect/workpool.impl.ts",
  ]) {
    yield* fileSystem.copyFile(
      path.join(exampleRoot, fileName),
      path.join(packageRoot, fileName),
    );
  }
  const project = yield* Project.discover(packageRoot);
  const bootstrap = yield* Bootstrap.fromProject(project);
  NodeAssert.ok(
    Array.some(bootstrap.helperModules, ({ sourceText }) =>
      String.includes(
        `import("@convex-dev/workpool/_generated/component.js").ComponentApi<"workpool">`,
      )(sourceText),
    ),
  );
  const missingSdk = yield* Effect.flip(ConfectApp.fromProject(project));
  NodeAssert.ok(ConfectApp.MissingSdkError.is(missingSdk), missingSdk.message);
  NodeAssert.equal(missingSdk.moduleSpecifier, "../convex/_generated/api");
  NodeAssert.equal(
    missingSdk.importerFilePath,
    path.join(packageRoot, "confect/workpool.ts"),
  );
  const confectApp = yield* ConfectApp.fromProjectForBundle(project);
  NodeAssert.equal(confectApp.groups[0]?.functionDeclarations.length, 4);
  const sdkDirectory = path.join(
    project.physicalFunctionsDirectory,
    "_generated",
  );
  const hasSdk = yield* fileSystem.exists(sdkDirectory);
  NodeAssert.equal(hasSdk, false);
  for (const name of ["api", "server"] as const) {
    const sdkFilePath = path.join(sdkDirectory, `${name}.js`);
    NodeAssert.equal(
      Array.contains(confectApp.dependencyPaths, sdkFilePath),
      false,
    );
    NodeAssert.equal(
      HashMap.getUnsafe(
        confectApp.runtimeImports.deploymentGraphs.Convex.modules,
        Source.FileSystemPath.make(sdkFilePath),
      ).applicationSourceText,
      ConfectApp.virtualSdk[name],
    );
  }
  yield* fileSystem.copy(
    path.join(exampleRoot, "convex/_generated"),
    path.join(packageRoot, "convex/_generated"),
  );
  const app = yield* ConfectApp.fromProject(project);
  const workpoolDeclaration = app.groups[0];
  NodeAssert.ok(workpoolDeclaration?.groupSpec.role === "spec");
  NodeAssert.equal(workpoolDeclaration.functionDeclarations.length, 4);
  const workpoolFilePath = path.join(packageRoot, "confect/workpool.ts");
  const workpoolSource = yield* fileSystem.readFileString(workpoolFilePath);
  yield* fileSystem.writeFileString(
    path.join(sdkDirectory, "api.js"),
    `throw new Error("stale SDK");`,
  );
  yield* fileSystem.writeFileString(
    path.join(sdkDirectory, "legacy.js"),
    `throw new Error("stale SDK"); export const unused = 1;`,
  );
  yield* fileSystem.writeFileString(
    workpoolFilePath,
    `import { unused } from "../convex/_generated/legacy.js";\n${String.replace(
      String.replace(workpoolSource, `_generated/api"`, `_generated/api.js"`),
      `_generated/server"`,
      `_generated/server.ts"`,
    )}`,
  );
  yield* ConfectApp.fromProjectForBundle(project);
  for (const sdkImport of [
    `import * as sdk from "../convex/_generated/api"; void sdk;`,
    `export * from "../convex/_generated/api";`,
    `import "../convex/_generated/dataModel";`,
    `import "../convex/_generated/legacy.js";`,
    `export const load = () => import("../convex/_generated/api");`,
  ]) {
    yield* fileSystem.writeFileString(
      workpoolFilePath,
      `${sdkImport}\n${workpoolSource}`,
    );
    const unsupported = yield* Effect.flip(
      ConfectApp.fromProjectForBundle(project),
    );
    NodeAssert.ok(
      ConfectApp.UnsupportedSdkImportError.is(unsupported),
      unsupported.message,
    );
  }
  for (const [exportName, sdkImport] of [
    [
      "default",
      `import sdk, * as bindings from "../convex/_generated/api"; void [sdk, bindings];`,
    ],
    [
      "legacy",
      `import { legacy as binding } from "../convex/_generated/server"; void binding;`,
    ],
  ] as const) {
    yield* fileSystem.writeFileString(
      workpoolFilePath,
      `${sdkImport}\n${workpoolSource}`,
    );
    const missingExport = yield* Effect.flip(
      ConfectApp.fromProjectForBundle(project),
    );
    NodeAssert.ok(
      ConfectApp.MissingSdkExportError.is(missingExport),
      missingExport.message,
    );
    NodeAssert.equal(missingExport.exportName, exportName);
  }
  const hasHelpers = yield* fileSystem.exists(
    path.join(packageRoot, "confect/_generated"),
  );
  NodeAssert.equal(hasHelpers, false);
});

await Effect.runPromise(
  Effect.all(
    [
      conditionalComponent,
      cleanProject,
      linkedProject,
      linkedBackend,
      workpool,
    ],
    {
      concurrency: 1,
    },
  ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
