import * as NodeAssert from "node:assert/strict";
import * as NodeUrl from "node:url";
import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as Bootstrap from "../../src/internal/Bootstrap";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as ProjectFixture from "../ProjectFixture";

const exerciseModules = `import * as NodeAssert from "node:assert/strict";
import * as Ref from "effect/Ref";
import { Ref as FunctionRef } from "@confect/core";
import { observations } from "./confect/services";

const observed = () => Ref.getUnsafe(observations);
const group = await import("./functions/__proto__/metadata");
NodeAssert.deepEqual(observed(), ["query"]);
NodeAssert.equal(group.experimental_reuseContext, true);
NodeAssert.equal(group.queryMetadata.isPublic, true);
NodeAssert.equal(group.queryMetadata.isQuery, true);
NodeAssert.equal(group.__proto__.isInternal, true);
NodeAssert.equal(group.__proto__, (await import("./confect/native")).native);
const unavailable = () => NodeAssert.fail("unexpected backend call");
const context = { db: {}, meta: {}, auth: {}, storage: {}, scheduler: {},
  runQuery: unavailable, runMutation: unavailable, runAction: unavailable, vectorSearch: unavailable };
NodeAssert.equal(await group.queryMetadata._handler(context, {}), "shared query");
NodeAssert.deepEqual(observed(), ["query", "middleware"]);
const { default: refs } = await import("./confect/_generated/refs");
NodeAssert.equal(FunctionRef.getConvexFunctionName(refs.public.__proto__.metadata.queryMetadata), "__proto__/metadata:queryMetadata");
NodeAssert.equal(FunctionRef.getConvexFunctionName(refs.internal.__proto__.metadata.__proto__), "__proto__/metadata:__proto__");
NodeAssert.equal(FunctionRef.getConvexFunctionName(refs.internal.__proto__.metadata.worker.run), "__proto__/metadata/worker:run");
NodeAssert.deepEqual(observed(), ["query", "middleware"]);
const { default: schema } = await import("./functions/schema");
NodeAssert.equal(schema, (await import("./confect/_generated/convexSchema")).default);
NodeAssert.deepEqual(Object.keys(schema.tables), ["jobs"]);
NodeAssert.deepEqual(observed(), ["query", "middleware", "fields"]);
NodeAssert.equal((await import("./functions/http")).default, (await import("./confect/http")).default);
NodeAssert.equal((await import("./functions/auth.config")).default, (await import("./confect/auth")).default);
NodeAssert.equal((await import("./functions/crons")).default, (await import("./confect/crons")).default.convexCronJobs);
NodeAssert.deepEqual(observed(), ["query", "middleware", "fields"]);
const worker = await import("./functions/__proto__/metadata/worker");
NodeAssert.equal("experimental_reuseContext" in worker, false);
NodeAssert.equal(worker.run.isAction, true);
NodeAssert.equal(worker.run.isInternal, true);
NodeAssert.equal(await worker.run._handler(context, {}), "shared node");
NodeAssert.deepEqual(observed(), ["query", "middleware", "fields", "worker", "node"]);`;

const checkEvaluatedTypeClauses = Effect.gen(function* () {
  const { packageRoot, absolutePath, writeFile } = yield* ProjectFixture.make;
  yield* writeFile(
    "confect/jobs.spec.ts",
    `import { GroupSpec } from "@confect/core";
export default GroupSpec.make();`,
  );
  yield* writeFile("confect/input.ts", `export type Input = string;`);
  yield* writeFile("confect/output.ts", `export type Output = number;`);
  yield* writeFile("confect/event.ts", `export class Event {}`);
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import { type TableNames } from "./_generated/id";
export { type Docs } from "./_generated/docs";
import {
  type Input
} from "./input";
export { type Output } from "./output";
import { Event } from "./event";
export type JobEvent = Event;
import spec from "./jobs.spec";
import { GroupImpl } from "./_generated/server";
export default GroupImpl.finalize(GroupImpl.make(spec));`,
  );
  for (const verbatimModuleSyntax of [undefined, false, true]) {
    yield* writeFile(
      "tsconfig.json",
      verbatimModuleSyntax === undefined
        ? "{}"
        : `{"compilerOptions":{"verbatimModuleSyntax":${verbatimModuleSyntax}}}`,
    );
    const { evaluation } = yield* Project.discover(packageRoot).pipe(
      Effect.flatMap(Bootstrap.fromProject),
      Effect.flatMap(Bootstrap.evaluate),
    );
    for (const source of ["input", "output", "event"]) {
      NodeAssert.equal(
        Array.contains(
          evaluation.dependencyPaths,
          absolutePath(`confect/${source}.ts`),
        ),
        verbatimModuleSyntax === true,
      );
    }
  }
  yield* writeFile("tsconfig.json", "{}");
  yield* writeFile(
    "confect/input.ts",
    `throw new Error("erased import was evaluated"); export type Input = string;`,
  );
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import { Input } from "./input";
import {
  Id,
  TableNames
} from "./_generated/id";
import { GroupImpl } from "./_generated/server";
import spec from "./jobs.spec";
export const makeId = Id;
export type Names = Input | TableNames;
export default GroupImpl.finalize(GroupImpl.make(spec));`,
  );
  const project = yield* Project.discover(packageRoot);
  const bootstrap = yield* Bootstrap.fromProject(project);
  const { evaluation } = yield* Bootstrap.evaluate(bootstrap);
  NodeAssert.ok(
    !Array.contains(
      evaluation.dependencyPaths,
      absolutePath("confect/input.ts"),
    ),
  );
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GroupImpl } from "./_generated/server";
import spec from "./jobs.spec";
const finalized = GroupImpl.finalize(GroupImpl.make(spec));
export default Layer.unwrap(Effect.promise(async () => finalized));`,
  );
  const registrationError = yield* ConfectApp.fromProject(project).pipe(
    Effect.flip,
  );
  NodeAssert.ok(ConfectApp.AsyncRegistrationError.is(registrationError));
});

const renderWriteAndExerciseModules = Effect.gen(function* () {
  const { packageRoot, fileSystem, absolutePath, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
  yield* writeFile(
    "backend/functions/convex.config.ts",
    `import { defineApp } from "convex/server"; export default defineApp();`,
  );
  const writeSource = (fileName: string, text: string) =>
    writeFile(`backend/confect/${fileName}.ts`, text);
  yield* writeSource(
    "services",
    `import * as Context from "effect/Context";
import * as Ref from "effect/Ref";
import * as Effect from "effect/Effect";
export const Shared = Context.Service<string>("Shared");
export const Runtime = Context.Service<string>("Runtime");
export const observations = Ref.makeUnsafe<ReadonlyArray<string>>([]);
export const observe = (name: string) => Effect.runSync(Ref.update(observations, values => [...values, name]));
export const read = () => Effect.gen(function* () { return (yield* Shared) + " " + (yield* Runtime); });`,
  );
  yield* writeSource(
    "dependencies",
    `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Shared } from "./services";
export default Layer.effect(Shared, Effect.promise(async () => "shared"));`,
  );
  yield* writeSource(
    "dependencies.query",
    `import * as Layer from "effect/Layer";
import { Runtime, observe } from "./services";
observe("query");
export default Layer.succeed(Runtime, "query");`,
  );
  yield* writeSource(
    "dependencies.nodeAction",
    `import * as NodePath from "node:path";
import * as NodeAsyncHooks from "node:async_hooks";
import * as Layer from "effect/Layer";
import { Runtime, observe } from "./services";
if (typeof NodeAsyncHooks.createHook !== "function") throw new Error("missing Node API");
observe("node");
export default Layer.succeed(Runtime, NodePath.basename("node"));`,
  );
  for (const role of ["action", "mutation"]) {
    yield* writeSource(
      `dependencies.${role}`,
      `throw new Error("unrelated provider"); export default {};`,
    );
  }
  yield* writeSource(
    "tables/jobs",
    `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { observe } from "../services";
export default Table.make(() => { observe("fields"); return Schema.Struct({ value: Schema.String }); });`,
  );
  yield* writeSource(
    "native",
    `import { internalQueryGeneric } from "convex/server";
export const native = internalQueryGeneric(() => 1);`,
  );
  yield* writeSource(
    "__proto__/metadata.spec",
    `import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import type { native } from "../native";
import * as Schema from "effect/Schema";
export class Audit extends MiddlewareSpec.MiddlewareSpec<Audit>()("Audit",
  { functionTypes: { query: true, mutation: false, action: false } }) {}
export default GroupSpec.make({ experimental_reuseContext: true })
  .addFunction(FunctionSpec.publicQuery({name:"queryMetadata", returns: () => Schema.String}).middleware(Audit))
  .addFunction(FunctionSpec.convexInternalQuery<typeof native>()("__proto__"));`,
  );
  yield* writeSource(
    "__proto__/metadata.impl",
    `import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import type * as NodePath from "node:path";
import { FunctionImpl, GroupImpl, MiddlewareImpl } from "../_generated/server";
import metadataSpec, { Audit } from "./metadata.spec";
import { observe, read } from "../services";
import { native } from "../native";
export default GroupImpl.make(metadataSpec).pipe(
  Layer.provide(FunctionImpl.make(metadataSpec, "queryMetadata", read)),
  Layer.provide(FunctionImpl.make(metadataSpec, "__proto__", native)),
  Layer.provide(MiddlewareImpl.make(Audit, handler => Effect.andThen(Effect.sync(() => observe("middleware")), handler))),
  GroupImpl.finalize,
);`,
  );
  yield* writeSource(
    "__proto__/metadata/worker.spec",
    `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({ name:"run", returns: () => Schema.String }));`,
  );
  yield* writeSource(
    "__proto__/metadata/worker.impl",
    `import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../../_generated/server";
import workerSpec from "./worker.spec";
import { observe, read } from "../../services";
observe("worker");
export default GroupImpl.make(workerSpec).pipe(Layer.provide(FunctionImpl.make(workerSpec, "run", read)), GroupImpl.finalize);`,
  );
  yield* writeSource(
    "http",
    `import { httpRouter } from "convex/server"; export default httpRouter();`,
  );
  yield* writeSource("auth", `export default { providers: [] };`);
  yield* writeSource(
    "crons",
    `import * as CronJobs from "@confect/server/CronJobs"; export default CronJobs.make();`,
  );
  const confectApp = yield* Project.discover(packageRoot).pipe(
    Effect.flatMap(ConfectApp.fromProject),
  );
  NodeAssert.deepEqual(
    confectApp.groups[0].functionDeclarations[0].middlewareKeys,
    ["Audit"],
  );
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const [definition] = convexApp.modules;
  NodeAssert.ok(definition.role === "convexSchema");
  NodeAssert.equal(
    definition.tables[0].tableSource.logicalModulePath,
    "backend/confect/tables/jobs.ts",
  );
  NodeAssert.equal(
    definition.tables[0].handle.logicalModulePath,
    "backend/confect/_generated/tables/jobs.ts",
  );
  const registrations = Array.filter(
    convexApp.modules,
    (module) => module.role === "registration",
  );
  const [metadata, worker] = registrations;
  NodeAssert.ok(metadata.runtime === "Convex");
  NodeAssert.deepEqual(
    Array.map(
      metadata.functionDeclarations,
      (declaration) => declaration.registration,
    ),
    ["forward", "native"],
  );
  NodeAssert.equal(
    metadata.tableNamesModule?.logicalModulePath,
    "backend/confect/_generated/tableNames.ts",
  );
  NodeAssert.ok(worker.runtime === "Node");
  NodeAssert.equal(
    worker.groupImpl.logicalModulePath,
    "backend/confect/__proto__/metadata/worker.impl.ts",
  );
  NodeAssert.equal(
    worker.functionDeclarations[0].functionVisibility,
    "internal",
  );
  NodeAssert.equal(worker.functionDeclarations[0].functionType, "action");
  NodeAssert.deepEqual(
    Array.map(worker.dependencyProviders, (provider) => provider.role),
    ["dependencies.nodeAction", "dependencies"],
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const moduleAt = (fileName: string) =>
    Option.getOrThrow(
      Array.findFirst(
        renderedConvexModules.modules,
        ({ logicalModulePath }) =>
          logicalModulePath === `backend/${fileName}.ts`,
      ),
    );
  const isolate = moduleAt("functions/__proto__/metadata");
  const node = moduleAt("functions/__proto__/metadata/worker");
  NodeAssert.equal(isolate.runtime, "Convex");
  NodeAssert.deepEqual(isolate.exportNames, [
    "experimental_reuseContext",
    "queryMetadata",
    "__proto__",
  ]);
  NodeAssert.equal(node.runtime, "Node");
  NodeAssert.match(node.sourceText, /^"use node";/u);
  NodeAssert.deepEqual(node.exportNames, ["run"]);
  NodeAssert.equal(renderedConvexModules.modules.length, 9);
  NodeAssert.ok(
    Array.every(
      renderedConvexModules.modules,
      (module) => module.component === "root",
    ),
  );
  NodeAssert.deepEqual(
    Array.map(isolate.imports, (entry) => entry.moduleSpecifier),
    ["../../confect/_generated/registeredFunctions/__proto__/metadata"],
  );
  const registry = moduleAt(
    "confect/_generated/registeredFunctions/__proto__/metadata",
  );
  NodeAssert.deepEqual(
    Array.filterMap(registry.imports, (entry) =>
      Match.value(entry).pipe(
        Match.discriminator("kind")("application", ({ origin, typeOnly }) => [
          origin.role,
          typeOnly,
        ]),
        Match.result,
      ),
    ),
    [
      ["spec", true],
      ["impl", false],
      ["dependencies.query", false],
      ["dependencies", false],
    ],
  );
  const hasHelpers = yield* fileSystem.exists(
    absolutePath("backend/confect/_generated"),
  );
  const hasWrapper = yield* fileSystem.exists(isolate.absoluteFilePath);
  NodeAssert.equal(hasHelpers, false);
  NodeAssert.equal(hasWrapper, false);
  yield* ConvexModules.write(renderedConvexModules);
  for (const { absoluteFilePath, sourceText } of [
    ...renderedConvexModules.helperModules,
    ...renderedConvexModules.modules,
  ]) {
    const contents = yield* fileSystem.readFileString(absoluteFilePath);
    NodeAssert.equal(contents, sourceText);
  }
  yield* writeFile("backend/check.ts", exerciseModules);
  yield* Effect.promise(
    () => import(NodeUrl.pathToFileURL(absolutePath("backend/check.ts")).href),
  );
});

await Effect.runPromise(
  checkEvaluatedTypeClauses.pipe(
    Effect.andThen(renderWriteAndExerciseModules),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);
