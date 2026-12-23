import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Functions from "@distilled.cloud/convex/functions";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { cleanExample } from "../../../packages/bundle/test/integration/example.ts";
import type { Bundle } from "../../../packages/bundle/test/integration/example.ts";
import * as DeploymentChecks from "./DeploymentChecks.ts";
import * as DisposableBackend from "./DisposableBackend.ts";

const pushModule = ({
  path,
  source,
  sourceMap,
  runtime,
}: Bundle.Module): Push.ModuleConfig => ({
  path,
  source,
  sourceMap,
  environment: runtime === "Node" ? "node" : "isolate",
});

const definitionConfig = ({
  definition,
  modules,
}: Pick<Bundle.ProjectBundle, "definition" | "modules">) => ({
  definition: {
    path: definition.path,
    source: definition.source,
    sourceMap: definition.sourceMap,
    environment: "isolate",
  },
  dependencies: [...definition.dependencies],
  udfServerVersion: "1.51.2",
  schema: Array.findFirst(modules, (module) => module.role === "schema").pipe(
    Option.map(pushModule),
    Option.getOrUndefined,
  ),
});

const functions = (modules: ReadonlyArray<Bundle.Module>) =>
  Array.map(
    Array.filter(modules, (module) => module.role !== "schema"),
    pushModule,
  );

const query = (path: string) =>
  Functions.query({ path, args: {} }).pipe(
    Effect.map(DeploymentChecks.success),
  );

const exercise = Effect.gen(function* () {
  const executable = process.argv[2];
  NodeAssert.ok(executable, "Pass the path to convex-local-backend");
  const projectBundle = yield* cleanExample;
  const { components } = projectBundle;
  NodeAssert.equal(components.length, 3);
  const child = Option.getOrThrow(
    Array.findFirst(components, (component) =>
      Array.some(component.modules, (module) => module.path === "state.js"),
    ),
  );
  const workpool = Option.getOrThrow(
    Array.findFirst(
      components,
      (component) => component.definition.dependencies.length === 1,
    ),
  );
  NodeAssert.notEqual(child.definitionPath, workpool.definitionPath);
  const worker = Option.getOrThrow(
    Array.findFirst(
      components,
      (component) => component !== child && component !== workpool,
    ),
  );
  NodeAssert.equal(projectBundle.definition.dependencies.length, 2);
  NodeAssert.deepEqual(
    new Set(projectBundle.definition.dependencies),
    new Set([child.definitionPath, workpool.definitionPath]),
  );
  NodeAssert.deepEqual(workpool.definition.dependencies, [
    worker.definitionPath,
  ]);
  NodeAssert.deepEqual(projectBundle.definition.mounts, [
    { name: "workpool", definitionPath: workpool.definitionPath },
    { name: "child", definitionPath: child.definitionPath },
    { name: "renamed", definitionPath: child.definitionPath },
  ]);
  NodeAssert.deepEqual(workpool.definition.mounts, [
    { name: "batchWorker", definitionPath: worker.definitionPath },
  ]);
  NodeAssert.ok(
    Array.some(workpool.modules, (module) => module.role === "schema"),
  );
  NodeAssert.ok(
    Array.every(components, (component) =>
      Array.every(component.modules, (module) => module.runtime === "Convex"),
    ),
  );
  yield* Console.log("Deploying the clean example and local component");
  const adminKey = yield* DisposableBackend.start(executable);
  const started = yield* Push.startPush({
    adminKey,
    dryRun: false,
    functions: "convex/",
    nodeDependencies: [],
    appDefinition: {
      ...definitionConfig(projectBundle),
      changedModules: functions(projectBundle.modules),
    },
    componentDefinitions: Array.map(components, (component) => ({
      ...definitionConfig(component),
      definitionPath: component.definitionPath,
      functions: functions(component.modules),
    })),
  });
  const status = yield* Push.waitForSchema({
    adminKey,
    schemaChange: started.schemaChange,
  }).pipe(Effect.repeat({ while: (state) => state.type === "inProgress" }));
  NodeAssert.equal(status.type, "complete");
  const finished = yield* Push.finishPush({
    adminKey,
    startPush: started,
    dryRun: false,
  });
  for (const mount of ["child", "renamed", "workpool"]) {
    NodeAssert.equal(finished.componentDiffs[mount]?.diffType.type, "create");
  }
  const notes = yield* query("notes_and_random/notes:list");
  NodeAssert.deepEqual(notes, []);
  const initialCounts = yield* query("probe:counts");
  NodeAssert.deepEqual(initialCounts, [0, 0]);
  const write = yield* Functions.mutation({ path: "probe:write", args: {} });
  DeploymentChecks.success(write);
  const updatedCounts = yield* query("probe:counts");
  NodeAssert.deepEqual(updatedCounts, [0, 1]);
  const inbox = yield* Functions.action({ path: "email:getInbox", args: {} });
  NodeAssert.deepEqual(DeploymentChecks.success(inbox), [
    { to: "test@example.com", subject: "Test email", body: "Test email body" },
  ]);
  yield* DeploymentChecks.exerciseWorkpool(adminKey);
  yield* Console.log("Clean example push passed");
});

exercise.pipe(
  Effect.scoped,
  Effect.timeout("3 minutes"),
  Effect.mapError((error) => error._tag),
  Effect.provide([
    DisposableBackend.layer,
    Convex.fromDeployment({ url: DisposableBackend.url }),
  ]),
  NodeRuntime.runMain,
);
