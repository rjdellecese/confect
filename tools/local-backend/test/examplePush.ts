import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Functions from "@distilled.cloud/convex/functions";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  Artifact,
  cleanExample,
} from "../../../packages/bundle/test/integration/example.ts";
import { Deployment } from "../../../packages/deploy/dist/index.js";
import * as DeploymentChecks from "./DeploymentChecks.ts";
import * as DisposableBackend from "./DisposableBackend.ts";

const query = (path: string) =>
  Functions.query({ path, args: {} }).pipe(
    Effect.map(DeploymentChecks.success),
  );

const exercise = Effect.gen(function* () {
  const executable = process.argv[2];
  NodeAssert.ok(executable, "Pass the path to convex-local-backend");
  const projectBundle = yield* Effect.scoped(cleanExample);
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
  NodeAssert.equal(projectBundle.root.definition.dependencies.length, 2);
  NodeAssert.deepEqual(
    new Set(projectBundle.root.definition.dependencies),
    new Set([child.definitionPath, workpool.definitionPath]),
  );
  NodeAssert.deepEqual(workpool.definition.dependencies, [
    worker.definitionPath,
  ]);
  NodeAssert.deepEqual(projectBundle.root.definition.mounts, [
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
  const target = { url: DisposableBackend.url, adminKey };
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  const artifactBytes = yield* Artifact.encode(artifact);
  const evaluation = yield* Deployment.evaluate(artifactBytes).pipe(
    Effect.provideService(Deployment.Target, target),
  );
  NodeAssert.equal(evaluation.digest, artifact.digest);
  NodeAssert.ok(
    evaluation.indexChanges !== null && evaluation.indexChanges.added > 0,
  );
  const afterEvaluation = yield* Push.getConfigHashes({ adminKey });
  NodeAssert.equal(afterEvaluation.moduleHashes.length, 0);
  const commit = yield* Deployment.push(artifactBytes).pipe(
    Effect.provideService(Deployment.Target, target),
  );
  NodeAssert.equal(commit.digest, artifact.digest);
  const committed = yield* Push.getConfigHashes({ adminKey });
  NodeAssert.equal(
    committed.udfServerVersion,
    artifact.contents.options.convexVersion,
  );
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
