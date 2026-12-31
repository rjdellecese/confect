import * as NodeAssert from "node:assert/strict";
import * as NodeBuffer from "node:buffer";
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
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";
import { standaloneExample } from "./example";

NodeAssert.equal(
  process.argv[2],
  process.versions.bun === undefined ? "node" : "bun",
);

const localConfig = `import { defineComponent } from "convex/server";
export default defineComponent("cache");`;
const query = `import { query } from "./_generated/server.js";
export const read = query({ handler: () => "cache" });`;

const standaloneMounts = Effect.gen(function* () {
  const projectBundle = yield* standaloneExample;
  const {
    components,
    root: { definition, modules },
  } = projectBundle;
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  const encoded = yield* Artifact.encode(artifact);
  const restored = yield* Artifact.decode(encoded);
  NodeAssert.equal(restored.digest, artifact.digest);
  NodeAssert.equal(restored.contents.components.length, components.length);
  NodeAssert.equal(restored.contents.options.externalPackages.length, 0);
  NodeAssert.deepEqual(restored.contents.definition.mounts, definition.mounts);
  NodeAssert.ok(
    Array.some(
      restored.contents.modules,
      (module) => module.runtime === "Node",
    ),
  );
  NodeAssert.equal(definition.path, "convex.config.js");
  NodeAssert.equal(components.length, 3);
  NodeAssert.deepEqual(
    Array.map(definition.mounts, ({ name }) => name),
    ["workpool", "child", "renamed"],
  );
  const [workpool, child, renamed] = definition.mounts;
  NodeAssert.equal(child.definitionPath, "local/confect/child");
  NodeAssert.equal(renamed.definitionPath, child.definitionPath);
  NodeAssert.deepEqual(
    new Set(definition.dependencies),
    new Set([child.definitionPath, workpool.definitionPath]),
  );
  const byPath = Record.fromIterableBy(
    components,
    (component) => component.definitionPath,
  );
  const pool = byPath[workpool.definitionPath];
  const [worker] = pool.definition.mounts;
  NodeAssert.equal(worker.name, "batchWorker");
  NodeAssert.deepEqual(pool.definition.dependencies, [worker.definitionPath]);
  NodeAssert.ok(Record.has(byPath, worker.definitionPath));
  NodeAssert.ok(Array.some(modules, (module) => module.path === "workpool.js"));
  NodeAssert.ok(
    Array.some(
      byPath[child.definitionPath].modules,
      (module) => module.path === "state.js",
    ),
  );
});

const generatedRoot = Effect.gen(function* () {
  const { packageRoot, absolutePath, writeFile, fileSystem } =
    yield* ProjectFixture.make;
  yield* writeFile("confect/child/convex.config.ts", localConfig);
  yield* writeFile(
    "confect/app.ts",
    `import { defineApp } from "convex/server";
import cache from "./child/convex.config";
const convexApp = defineApp();
convexApp.use(cache);
export default convexApp;`,
  );
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  yield* ConvexModules.write(renderedConvexModules);
  const build = Project.discover(packageRoot).pipe(
    Effect.flatMap(ProjectBundle.fromProject),
  );
  const withGeneratedEntry = yield* build;
  NodeAssert.deepEqual(withGeneratedEntry.root.definition.dependencies, [
    "local/confect/child",
  ]);
  NodeAssert.deepEqual(
    Array.map(withGeneratedEntry.root.modules, ({ path }) => path),
    ["schema.js"],
  );
  yield* fileSystem.remove(absolutePath("confect/app.ts"));
  const withoutApp = yield* build;
  NodeAssert.deepEqual(withoutApp.root.definition.dependencies, []);
  const stillOnDisk = yield* fileSystem.exists(
    absolutePath("convex/convex.config.ts"),
  );
  NodeAssert.equal(stillOnDisk, true);
});

const definitionIdentity = Effect.gen(function* () {
  const { writeFile, packageRoot, absolutePath } = yield* ProjectFixture.make;
  const inputs = {
    "package.json": `{"type":"module","imports":{"#name":{"convex":"./deployment.js","default":"./host.js"}}}`,
    "deployment.js": `export const name = "deployment";`,
    "host.js": `export const name = "host";`,
    "identity.ts": `export default {};`,
    "environment.ts": `const { NODE_ENV } = process.env;
      const env = process.env;
      export const environment = NODE_ENV === "production" && env["NODE_ENV"] === NODE_ENV
        && globalThis.process.env === env && env.PATH === undefined ? "fixed" : "changed";
      export const detection = typeof process === "object" && process.versions?.node ? "node" : "other";`,
    "convex/runtime.ts": `import { query } from "./_generated/server";
      export const read = query({ handler: () => process.env.RUNTIME_VALUE });`,
    "cache/convex.config.ts": localConfig,
    "convex/convex.config.ts": `import { defineApp } from "convex/server";
      import cache from "../cache/convex.config";
      import { name } from "#name";
      import { environment, detection } from "../environment";
      import first from "../identity.ts?first";
      import second from "../identity.ts?second";
      if (process.env.PATH !== undefined) throw new Error("inherited host environment");
      const app = defineApp();
      app.use(cache, { name });
      app.use(cache, { name: first === second ? "same" : "distinct" });
      app.use(cache, { name: process.env.NODE_ENV === "production" ? "prod" : "dev" });
      app.use(cache, { name: environment });
      app.use(cache, { name: detection });
      export default app;`,
  };
  for (const [name, source] of Record.toEntries(inputs)) {
    yield* writeFile(name, source);
  }
  const project = yield* Project.discover(packageRoot);
  const {
    root: { definition, modules },
  } = yield* ProjectBundle.fromProject(project);
  for (const module of modules) {
    yield* writeFile(`output/${module.path}`, module.source);
  }
  const [componentDefinitionPath] = definition.dependencies;
  const componentId = NodeBuffer.Buffer.from(componentDefinitionPath).toString(
    "base64url",
  );
  yield* writeFile(
    `output/_componentDeps/${componentId}`,
    `export default { componentDefinitionPath: "${componentDefinitionPath}", defaultName: "cache" };`,
  );
  yield* writeFile("output/definition.js", definition.source);
  const checked = Array.map(definition.mounts, ({ name }) => name);
  yield* writeFile(
    "output/inspect.mjs",
    `import assert from "node:assert/strict";
    import { Worker, isMainThread, workerData } from "node:worker_threads";
    if (isMainThread) {
      new Worker(new URL(import.meta.url), { env: {}, workerData: process.argv.slice(2) });
      new Worker(new URL(import.meta.url), {
        env: { PATH: "unexpected", NODE_ENV: "development", RUNTIME_VALUE: "available" },
        workerData: process.argv.slice(2)
      });
    } else {
      const { default: definition } = await import("./definition.js");
      const bundled = definition._childComponents.map(([name]) => name);
      const expected = ["deployment", "distinct", "prod", "fixed", "node"];
      assert.deepEqual({ checked: workerData, bundled }, { checked: expected, bundled: expected });
      const { read } = await import("./runtime.js");
      assert.equal(await read._handler({}, {}), process.env.RUNTIME_VALUE);
    }`,
  );
  yield* ProjectFixture.checkCommand("node", [
    absolutePath("output/inspect.mjs"),
    ...checked,
  ]);
});

const siblingWorkspace = Effect.gen(function* () {
  const { writeFile, fileSystem, absolutePath } = yield* ProjectFixture.make;
  yield* writeFile("app/package.json", `{"type":"module"}`);
  yield* fileSystem.makeDirectory(absolutePath("app/confect"));
  yield* fileSystem.makeDirectory(absolutePath("app/node_modules/@org"), {
    recursive: true,
  });
  yield* writeFile(
    "cache/package.json",
    `{"name":"@org/cache","version":"1.0.0","exports":{"./convex.config":"./dist/esm/convex.config.js"}}`,
  );
  yield* writeFile("cache/dist/esm/package.json", `{"type":"module"}`);
  yield* writeFile("cache/dist/esm/convex.config.js", localConfig);
  yield* writeFile("cache/dist/esm/read.js", query);
  yield* fileSystem.symlink(
    absolutePath("cache"),
    absolutePath("app/node_modules/@org/cache"),
  );
  const config = (specifier: string) =>
    writeFile(
      "app/convex/convex.config.ts",
      `import {defineApp} from "convex/server"; import cache from "${specifier}";
     const app = defineApp(); app.use(cache); export default app;`,
    );
  yield* config("@org/cache/convex.config");
  const project = yield* Project.discover(absolutePath("app"));
  const projectBundle = yield* ProjectBundle.fromProject(project);
  NodeAssert.deepEqual(projectBundle.root.definition.mounts, [
    { name: "cache", definitionPath: "npm/%40org%2Fcache@1.0.0/dist/esm" },
  ]);
  NodeAssert.ok(
    Array.some(
      projectBundle.components[0].modules,
      (module) => module.path === "read.js",
    ),
  );
  yield* config("../../cache/dist/esm/convex.config.js");
  const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(ConfectApp.PackageBoundaryError.is(failure), failure.message);
});

const localPackageOwner = Effect.gen(function* () {
  for (const named of [true, false]) {
    const { packageRoot, writeFile } = yield* ProjectFixture.make;
    yield* writeFile(
      "package.json",
      named
        ? `{"name":"local-app","type":"module","exports":{"./convex.config":"./dist/esm/convex.config.js"}}`
        : `{"type":"module"}`,
    );
    yield* writeFile("dist/esm/package.json", `{"type":"module"}`);
    yield* writeFile("dist/esm/convex.config.js", localConfig);
    if (!named) {
      yield* writeFile(
        "node_modules/queue/package.json",
        `{"name":"queue","type":"module","exports":{"./convex.config":"./convex.config.js"}}`,
      );
      yield* writeFile(
        "node_modules/queue/convex.config.js",
        `import { defineComponent } from "convex/server";
        import cache from "../../dist/esm/convex.config.js";
        const queue = defineComponent("queue"); queue.use(cache); export default queue;`,
      );
    }
    yield* writeFile(
      "convex/convex.config.ts",
      `import {defineApp} from "convex/server";
      import child from "${named ? "local-app" : "queue"}/convex.config";
      const app = defineApp(); app.use(child); export default app;`,
    );
    const project = yield* Project.discover(packageRoot);
    const { components } = yield* ProjectBundle.fromProject(project);
    NodeAssert.deepEqual(
      Array.map(components, ({ definitionPath }) => definitionPath),
      named ? ["local/dist/esm"] : ["local/dist/esm", "npm/queue"],
    );
  }
});

const sharedNodeDependency = Effect.gen(function* () {
  const { writeFile, packageRoot } = yield* ProjectFixture.make;
  yield* writeFile(
    "confect/dependencies.nodeAction.ts",
    `import * as Layer from "effect/Layer";
    import { create } from "../hooks";
    export const hook = create;
    export default Layer.empty;`,
  );
  yield* writeFile(
    "hooks.ts",
    `import hooks from "node:async_hooks";
    export const create = () => hooks.createHook({});`,
  );
  yield* writeFile(
    "convex/probe.ts",
    `import { create } from "../hooks";
    import { query } from "./_generated/server";
    export const read = query({ handler: create });`,
  );
  const project = yield* Project.discover(packageRoot);
  const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(failure), failure.message);
  NodeAssert.match(failure.message, /hooks\.ts.*node:async_hooks/u);
});

const nodeSourceRoles = Effect.gen(function* () {
  const { writeFile, packageRoot } = yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","imports":{"#policy":"./policy.js"}}`,
  );
  yield* writeFile(
    "confect/dependencies.nodeAction.ts",
    `import * as Layer from "effect/Layer";
    export const directory = () => process.cwd();
    export default Layer.empty;`,
  );
  const probe = (source: string) =>
    writeFile(
      "convex/probe.ts",
      `import { directory } from "../confect/${source}";
      import { query } from "./_generated/server";
      export const read = query({ handler: directory });`,
    );
  yield* probe("dependencies.nodeAction");
  const project = yield* Project.discover(packageRoot);
  const provider = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(provider), provider.message);
  NodeAssert.match(
    provider.message,
    /Isolate code reaches .*dependencies\.nodeAction\.ts/u,
  );
  yield* writeFile("policy.js", `export default {};`);
  yield* writeFile("confect/auth.ts", `export { default } from "#policy";`);
  yield* writeFile(
    "confect/jobs.spec.ts",
    `import { FunctionSpec, GroupSpec } from "@confect/core";
    import * as Schema from "effect/Schema";
    export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({
      name: "run", returns: () => Schema.String,
    }));`,
  );
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import * as Effect from "effect/Effect";
    import * as Layer from "effect/Layer";
    import { FunctionImpl, GroupImpl } from "./_generated/server";
    import spec from "./jobs.spec";
    export const directory = () => process.cwd();
    export default GroupImpl.make(spec).pipe(
      Layer.provide(FunctionImpl.make(spec, "run", () => Effect.sync(directory))),
      GroupImpl.finalize,
    );`,
  );
  yield* probe("jobs.impl");
  const withNodeGroup = yield* Project.discover(packageRoot);
  const impl = yield* Effect.flip(ProjectBundle.fromProject(withNodeGroup));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(impl), impl.message);
  NodeAssert.match(impl.message, /Isolate code reaches .*jobs\.impl\.ts/u);
  yield* writeFile(
    "convex/probe.ts",
    `"use node";
    import { directory } from "../confect/jobs.impl";
    import { action } from "./_generated/server";
    export const run = action({ handler: directory });`,
  );
  yield* ProjectBundle.fromProject(withNodeGroup);
  yield* writeFile("cache/convex.config.ts", localConfig);
  yield* writeFile(
    "confect/app.ts",
    `import { defineApp } from "convex/server";
    import { directory } from "./dependencies.nodeAction";
    import cache from "../cache/convex.config";
    const app = defineApp();
    app.use(cache, { name: directory() ? "node" : "fallback" });
    export default app;`,
  );
  const withRoot = yield* Project.discover(packageRoot);
  const root = yield* Effect.flip(ProjectBundle.fromProject(withRoot));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(root), root.message);
  NodeAssert.match(
    root.message,
    /Isolate code reaches .*dependencies\.nodeAction\.ts/u,
  );
  yield* writeFile(
    "confect/app.ts",
    `import { defineApp } from "convex/server";
    import cache from "../cache/convex.config";
    const app = defineApp();
    app.use(cache);
    export default app;`,
  );
  yield* writeFile(
    "cache/convex.config.ts",
    `import { defineComponent } from "convex/server";
    import { directory } from "../confect/dependencies.nodeAction";
    export default defineComponent(directory() ? "node" : "fallback");`,
  );
  const child = yield* Effect.flip(ProjectBundle.fromProject(withRoot));
  NodeAssert.ok(ProjectBundle.ModuleBuildError.is(child), child.message);
  NodeAssert.match(
    child.message,
    /Isolate code reaches .*dependencies\.nodeAction\.ts/u,
  );
});

const sdkFallback = Effect.gen(function* () {
  const { writeFile, packageRoot, absolutePath } = yield* ProjectFixture.make;
  yield* writeFile(
    "tsconfig.json",
    `{"compilerOptions":{"paths":{
      "@backend/*":["./shared/*","./convex/_generated/*"],
      "_generated/*":["./shared/*","./convex/_generated/*"],
      "@sdkFirst/*":["./convex/_generated/*","./shared/*"]
    }}}`,
  );
  yield* writeFile(
    "shared/server.ts",
    `export const customQuery = "local"; export const query = "local query";`,
  );
  yield* writeFile("shared/label.json", `{"value":"local JSON"}`);
  yield* writeFile("shared/title.ts", `export const title = "local title";`);
  yield* writeFile(
    "convex/probe.ts",
    `import { customQuery } from "@backend/server";
    import { internal } from "@backend/api";
    import label from "@backend/label";
    import { title } from "@sdkFirst/title";
    import { query } from "./_generated/server";
    import { query as bareQuery, customQuery as bareCustom } from "_generated/server";
    import { internal as bareInternal } from "_generated/api";
    export const read = query({handler: () => [customQuery, typeof internal, label.value, title, bareQuery, bareCustom, typeof bareInternal]});`,
  );
  const project = yield* Project.discover(packageRoot);
  yield* ProjectBundle.fromProject(project);
  yield* writeFile(
    "confect/auth.ts",
    `import { customQuery, query } from "@backend/server";
    import { title } from "@sdkFirst/title";
    export default { customQuery, query, title };`,
  );
  const withAuth = yield* Project.discover(packageRoot);
  const projectBundle = yield* ProjectBundle.fromProject(withAuth);
  for (const module of projectBundle.root.modules) {
    yield* writeFile(`output/${module.path}`, module.source);
  }
  yield* writeFile(
    "output/inspect.mjs",
    `import assert from "node:assert/strict";
    import auth from "./auth.config.js";
    import { read } from "./probe.js";
    assert.deepEqual(auth, { customQuery: "local", query: "local query", title: "local title" });
    assert.deepEqual(await read._handler({}, {}), ["local", "object", "local JSON", "local title", "local query", "local", "object"]);`,
  );
  yield* ProjectFixture.checkCommand("node", [
    absolutePath("output/inspect.mjs"),
  ]);
  yield* writeFile(
    "convex/probe.ts",
    `import * as sdk from "@backend/api"; export const read = sdk.internal;`,
  );
  const unsupported = yield* Effect.flip(ProjectBundle.fromProject(withAuth));
  NodeAssert.ok(
    ProjectBundle.ModuleBuildError.is(unsupported),
    unsupported.message,
  );
  NodeAssert.match(unsupported.message, /@backend\/api/u);
  yield* writeFile(
    "convex/probe.ts",
    `export { customQuery } from "@sdkFirst/server";`,
  );
  const handwritten = yield* Effect.flip(ProjectBundle.fromProject(withAuth));
  NodeAssert.ok(
    ProjectBundle.ModuleBuildError.is(handwritten),
    handwritten.message,
  );
  NodeAssert.match(handwritten.message, /customQuery/u);
  yield* writeFile(
    "confect/auth.ts",
    `import { customQuery } from "@sdkFirst/server";
    export default {customQuery};`,
  );
  const compiler = yield* Effect.flip(ProjectBundle.fromProject(withAuth));
  NodeAssert.ok(
    ConfectApp.MissingSdkExportError.is(compiler),
    compiler.message,
  );
  NodeAssert.equal(compiler.exportName, "customQuery");
});

const componentGraph = Effect.fn("BundleTest.componentGraph")(function* (
  workerPackageRoot: string,
) {
  const { packageRoot, writeFile, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  const inputs = {
    "convex.json": `{"functions":"backend/functions"}`,
    "tsconfig.json": `{"extends":"./config/base.json"}`,
    "config/base.json": `{"compilerOptions":{"paths":{
      "@cache":["../backend/functions/cache/convex.config.ts"],
      "@shared/*":["../missing/*","../shared/*"],
      "@sdk/*":["../backend/functions/_generated/*"]
    }}}`,
    "shared/value.ts": `export { value } from "@shared/cache";`,
    "shared/cache.ts": `export const value = "cache";`,
    "backend/confect/auth.ts": `import { internal } from "../functions/_generated/api";
      import { getFunctionName } from "convex/server";
      export default { name: getFunctionName(internal.probe.read) };`,
    "backend/functions/convex.config.ts": `import { defineApp } from "convex/server";
      import cache from "@cache";
      import queue from "queue/convex.config";
      const app = defineApp();
      app.use(cache);
      app.use(cache, { name: "backup" });
      app.use(queue, { name: "jobs" });
      export default app;`,
    "backend/functions/probe.ts": `import { query } from "@sdk/server";
      import { value } from "@shared/value";
      export const read = query({ handler: () => value });`,
    "backend/functions/probe.test.ts": `throw new Error("not an entry");`,
    "backend/functions/auth.config.test.ts": `import "node:test";`,
    "backend/functions/runtime.ts": `/* directive */ "use strict"; "use node";
      import { basename } from "node:path";
      import { action } from "./_generated/server";
      export const run = action({ handler: () => basename("/root/node") });`,
    "backend/functions/cache/convex.config.ts": localConfig,
    "backend/functions/cache/auth.config.test.ts": `import "node:test";`,
    "backend/functions/cache/schema.ts": `import { defineSchema, defineTable } from "convex/server";
      import { v } from "convex/values";
      export const status = v.string();
      export default defineSchema({ items: defineTable({ status }) });`,
    "backend/functions/cache/probe.ts": `import { query } from "./_generated/server.js";
      import { value } from "@shared/value";
      export const read = query({ handler: () => value });`,
    "node_modules/queue/package.json": `{"type":"module","name":"queue","version":"1.0.0","exports":{"./convex.config":{"convex":{"browser":"./dist/convex.config.js"},"default":"./host/convex.config.js"}}}`,
    "node_modules/queue/host/convex.config.js": `throw new Error("host variant");`,
    "node_modules/queue/dist/deps.js": `
      import worker from "worker/convex.config";
      export default worker;`,
    "node_modules/queue/dist/convex.config.js": `import { defineComponent } from "convex/server";
      import worker from "./deps.js";
      const queue = defineComponent("queue");
      queue.use(worker, { name: "left" });
      queue.use(worker, { name: "right" });
      export default queue;`,
    "node_modules/queue/dist/probe.js": query,
    [`${workerPackageRoot}/package.json`]: `{"type":"module","name":"worker","version":"2.0.0","exports":{"./convex.config":"./convex.config.js"}}`,
    [`${workerPackageRoot}/convex.config.js`]: `import { defineComponent } from "convex/server";
      export default defineComponent("worker");`,
    [`${workerPackageRoot}/run.js`]: query,
  };
  for (const [name, source] of Record.toEntries(inputs)) {
    yield* writeFile(name, source);
  }
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* ProjectBundle.fromProject(project);
  for (const directory of [
    "backend/functions",
    "backend/functions/cache",
    "backend/confect",
    workerPackageRoot,
  ]) {
    const generated = yield* fileSystem.exists(
      absolutePath(`${directory}/_generated`),
    );
    NodeAssert.equal(generated, false);
  }
  NodeAssert.ok(
    !Array.some(projectBundle.dependencyPaths, (filePath) =>
      /[/\\]_generated[/\\](?:api|server)\.js$/u.test(filePath),
    ),
  );
  const {
    components,
    root: { definition, modules },
  } = projectBundle;
  NodeAssert.equal(components.length, 3);
  NodeAssert.equal(definition.dependencies.length, 2);
  NodeAssert.deepEqual(
    Array.map(definition.mounts, (mount) => mount.name),
    ["cache", "backup", "jobs"],
  );
  NodeAssert.equal(
    definition.mounts[0].definitionPath,
    definition.mounts[1].definitionPath,
  );
  const children = Record.fromIterableBy(
    components,
    (component) => component.definitionPath,
  );
  const cache = children[definition.mounts[0].definitionPath];
  NodeAssert.ok(Array.some(modules, (module) => module.role === "auth"));
  NodeAssert.equal(
    Array.some(
      cache.modules,
      (module) => module.path === "auth.config.test.js",
    ),
    false,
  );
  const queue = children[definition.mounts[2].definitionPath];
  NodeAssert.equal(queue.definition.dependencies.length, 1);
  const worker = children[queue.definition.dependencies[0]];
  NodeAssert.deepEqual(queue.definition.mounts, [
    { name: "left", definitionPath: worker.definitionPath },
    { name: "right", definitionPath: worker.definitionPath },
  ]);
  NodeAssert.ok(
    Array.some(cache.modules, (module) => module.role === "schema"),
  );
  NodeAssert.ok(
    Array.some(worker.modules, (module) => module.path === "run.js"),
  );
  NodeAssert.ok(
    Array.every(components, (component) =>
      Array.every(component.modules, (module) => module.runtime === "Convex"),
    ),
  );
  NodeAssert.ok(
    Array.some(
      modules,
      (module) => module.path === "runtime.js" && module.runtime === "Node",
    ),
  );
  NodeAssert.equal(
    Array.some(modules, (module) =>
      /cache\/|\.test\.|^run\.js$/u.test(module.path),
    ),
    false,
  );
  for (const module of modules) {
    yield* writeFile(`output/${module.path}`, module.source);
  }
  yield* writeFile(
    "output/check.mjs",
    `import assert from "node:assert/strict";
    import { read } from "./probe.js";
    import { run } from "./runtime.js";
    import auth from "./auth.config.js";
    assert.equal(auth.name, "probe:read");
    assert.equal(await read._handler({}, {}), "cache");
    assert.equal(await run._handler({}, {}), "node");`,
  );
  yield* ProjectFixture.checkCommand("node", [
    absolutePath("output/check.mjs"),
  ]);
  return Array.map(components, ({ definitionPath, definition: child }) => ({
    definitionPath,
    dependencies: child.dependencies,
    mounts: child.mounts,
  }));
});

const rejectedChildren = Effect.gen(function* () {
  const { writeFile, packageRoot } = yield* ProjectFixture.make;
  yield* writeFile(
    "convex/cache/convex.config.ts",
    `${localConfig} export const mountName = "cache";`,
  );
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
    import cache from "./cache/convex.config";
    import { mountName } from "./cache/convex.config";
    const app = defineApp(); app.use(cache, { name: mountName }); export default app;`,
  );
  const project = yield* Project.discover(packageRoot);
  const namedImport = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ProjectBundle.ModuleBuildError.is(namedImport),
    namedImport.message,
  );
  NodeAssert.match(namedImport.message, /default component definition/u);
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
    import cache, * as options from "./cache/convex.config";
    const app = defineApp(); app.use(cache, { name: options.mountName }); export default app;`,
  );
  const namespaceImport = yield* Effect.flip(
    ProjectBundle.fromProject(project),
  );
  NodeAssert.ok(
    ProjectBundle.ModuleBuildError.is(namespaceImport),
    namespaceImport.message,
  );
  NodeAssert.match(namespaceImport.message, /default component definition/u);
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
    import cache from "./cache/convex.config"; const app = defineApp(); app.use(cache); export default app;`,
  );
  for (const [source, expected] of [
    [
      `/* comment */ "use strict"; "use node"; export const noop = 1;`,
      "IsolateRequiredError",
    ],
    [
      `import { read } from "./_generated/legacy.js"; export { read };`,
      "UnsupportedSdkImportError",
    ],
    [
      `import * as sdk from "./_generated/api"; export const bad = sdk.missing;`,
      "UnsupportedSdkImportError",
    ],
    [
      `import { missing } from "./_generated/server"; export { missing };`,
      "MissingSdkExportError",
    ],
    [
      `import { readFile } from "node:fs"; export { readFile };`,
      "ModuleBuildError",
    ],
    [
      `import hooks from "node:async_hooks"; export const run = () => hooks.createHook({});`,
      "ModuleBuildError",
    ],
    [
      `import hooks, * as allHooks from "async_hooks"; export const run = () => [hooks.createHook({}), allHooks.createHook({})];`,
      "ModuleBuildError",
    ],
  ] as const) {
    yield* writeFile("convex/cache/lib.ts", source);
    const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
    NodeAssert.equal(failure._tag, expected, failure.message);
  }
  yield* writeFile(
    "convex/cache/lib.ts",
    `export { read } from "./lib.extra";`,
  );
  for (const source of [
    `"use node"; export const read = 1;`,
    `import * as hooks from "async_hooks"; export const read = () => hooks.createHook({});`,
    `import * as sdk from "./_generated/server"; export const read = sdk.query;`,
  ]) {
    yield* writeFile("convex/cache/lib.extra.ts", source);
    const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
    NodeAssert.ok(ProjectBundle.ModuleBuildError.is(failure), failure.message);
    NodeAssert.match(failure.message, /lib\.extra\.ts/u);
  }
  yield* writeFile("convex/cache/lib.ts", query);
  yield* writeFile("convex/cache/schema.ts", `export const status = "ready";`);
  const missingSchema = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ProjectBundle.EntryExportsError.is(missingSchema),
    missingSchema.message,
  );
  NodeAssert.deepEqual(missingSchema.missing, ["default"]);
  yield* writeFile("convex/cache/schema.ts", `export default null;`);
  yield* writeFile("convex/cache/auth.config.ts", "export default {};");
  const unsupported = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ProjectBundle.UnsupportedEntryError.is(unsupported),
    unsupported.message,
  );
  yield* writeFile(
    "convex/cache/convex.config.ts",
    `import { defineComponent } from "convex/server";
    import worker from "./worker/convex.config";
    const cache = defineComponent("cache"); cache.use(worker); cache.use(worker); export default cache;`,
  );
  yield* writeFile("convex/cache/worker/convex.config.ts", localConfig);
  const duplicate = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ConfectApp.ApplicationDefinitionError.is(duplicate),
    duplicate.message,
  );
});

const packagedHelpers = Effect.gen(function* () {
  const { writeFile, packageRoot } = yield* ProjectFixture.make;
  yield* writeFile(
    "convex/runtime.ts",
    `"use node";
    import hooks from "node:async_hooks";
    import { action } from "./_generated/server";
    export const run = action({ handler: () => hooks.createHook({}) });`,
  );
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
    import cache from "cache/convex.config";
    const app = defineApp(); app.use(cache); export default app;`,
  );
  yield* writeFile(
    "node_modules/cache/package.json",
    `{"type":"module","name":"cache","version":"1.0.0","exports":{"./convex.config":"./dist/component/convex.config.js"}}`,
  );
  yield* writeFile(
    "node_modules/cache/dist/component/package.json",
    `{"type":"module"}`,
  );
  yield* writeFile(
    "node_modules/cache/dist/component/convex.config.js",
    localConfig,
  );
  yield* writeFile(
    "node_modules/cache/dist/component/probe.js",
    `export { read } from "../shared.js";`,
  );
  const project = yield* Project.discover(packageRoot);
  const helperPath = "node_modules/cache/dist/shared.js";
  for (const source of [
    `"use node"; export const read = 1;`,
    `import * as sdk from "./component/_generated/server.js"; export const read = sdk.missing;`,
    `import hooks from "node:async_hooks"; export const read = () => hooks.createHook({});`,
  ]) {
    yield* writeFile(helperPath, source);
    const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
    NodeAssert.ok(ProjectBundle.ModuleBuildError.is(failure), failure.message);
    NodeAssert.match(failure.message, /shared\.js/u);
  }
  yield* writeFile(
    helperPath,
    `import { AsyncResource } from "async_hooks";
    import { query } from "./component/_generated/server.js";
    export const read = query({ handler: () => typeof AsyncResource });`,
  );
  const valid = yield* ProjectBundle.fromProject(project);
  NodeAssert.equal(valid.components.length, 1);
  NodeAssert.equal(
    valid.components[0].definitionPath,
    "npm/cache@1.0.0/dist/component",
  );
  NodeAssert.ok(
    Array.some(
      valid.root.modules,
      (module) => module.path === "runtime.js" && module.runtime === "Node",
    ),
  );
});

const rootEntries = Effect.gen(function* () {
  const { writeFile, packageRoot, absolutePath, fileSystem } =
    yield* ProjectFixture.make;
  yield* fileSystem.remove(absolutePath("convex"));
  const project = yield* Project.discover(packageRoot);
  const empty = yield* ProjectBundle.fromProject(project);
  NodeAssert.deepEqual(empty.components, []);
  NodeAssert.equal(empty.root.definition.path, "convex.config.js");
  const exists = yield* fileSystem.exists(absolutePath("convex"));
  NodeAssert.equal(exists, false);
  yield* writeFile(
    "confect/app.ts",
    `import { defineApp } from "convex/server"; export default defineApp();`,
  );
  yield* writeFile("convex/convex.config.js");
  const withApp = yield* Project.discover(packageRoot);
  const stale = yield* Effect.flip(ProjectBundle.fromProject(withApp));
  NodeAssert.ok(ProjectBundle.DefinitionOriginError.is(stale), stale.message);
  NodeAssert.equal(
    stale.absoluteFilePath,
    absolutePath("convex/convex.config.js"),
  );
  NodeAssert.ok(String.includes(stale.cause, absolutePath("confect/app.ts")));
  NodeAssert.doesNotMatch(stale.cause, /convex\.config\.ts/u);
  yield* fileSystem.remove(absolutePath("convex/convex.config.js"));
  yield* fileSystem.remove(absolutePath("confect/app.ts"));
  yield* writeFile("convex/probe.ts", query);
  yield* writeFile(
    "convex/_generated/server.js",
    `throw new Error("stale SDK");`,
  );
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  yield* ConvexModules.write(ConvexModules.fromConvexApp(convexApp));
  const mixed = yield* ProjectBundle.fromProject(project);
  NodeAssert.deepEqual(
    Array.sort(
      Array.map(mixed.root.modules, (module) => module.path),
      String.Order,
    ),
    ["probe.js", "schema.js"],
  );
  yield* writeFile("convex/probe.js", query);
  const duplicate = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ConvexApp.OutputCollisionError.is(duplicate),
    duplicate.message,
  );
  yield* writeFile("convex/schema.ts", "export default null;");
  const modified = yield* Effect.flip(ProjectBundle.fromProject(project));
  NodeAssert.ok(
    ConvexModules.ModifiedOutputError.is(modified),
    modified.message,
  );
});

await Effect.gen(function* () {
  yield* standaloneMounts;
  yield* generatedRoot;
  yield* definitionIdentity;
  yield* siblingWorkspace;
  yield* localPackageOwner;
  yield* sharedNodeDependency;
  yield* nodeSourceRoles;
  yield* sdkFallback;
  const hoisted = yield* componentGraph("node_modules/worker");
  const nested = yield* componentGraph(
    "node_modules/queue/node_modules/worker",
  );
  NodeAssert.deepEqual(hoisted, nested);
  yield* rejectedChildren;
  yield* packagedHelpers;
  yield* rootEntries;
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
