import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import type * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import {
  Artifact,
  standaloneSources,
} from "../../../packages/bundle/test/integration/example.ts";
import * as ConfectCli from "./ConfectCli.ts";
import * as DeploymentChecks from "./DeploymentChecks.ts";
import * as DisposableBackend from "./DisposableBackend.ts";

const checkDeploy = Effect.fn("CliPush.checkDeploy")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
  adminKey: Redacted.Redacted<string>,
  digest: string,
) {
  const asserted = [...args, "--url", DisposableBackend.url];
  const unconfigured = yield* ConfectCli.run(cwd, asserted);
  NodeAssert.equal(unconfigured.status, 1);
  NodeAssert.ok(String.includes(unconfigured.output, "CONFECT_DEPLOY_URL"));
  const mismatch = yield* ConfectCli.run(
    cwd,
    [...args, "--url", `${DisposableBackend.url}/`],
    adminKey,
  );
  NodeAssert.equal(mismatch.status, 1);
  NodeAssert.ok(String.includes(mismatch.output, "Refusing deployment"));
  const unchanged = yield* Push.getConfigHashes({ adminKey });
  NodeAssert.equal(unchanged.moduleHashes.length, 0);
  for (const command of [args, asserted]) {
    const committed = yield* ConfectCli.run(cwd, command, adminKey);
    NodeAssert.equal(committed.status, 0, "Deployment failed");
    NodeAssert.ok(
      String.includes(committed.output, `Committed artifact ${digest}`),
    );
    NodeAssert.equal(
      String.includes(committed.output, "Confect build runtime:"),
      !args.includes("--artifact"),
    );
  }
  yield* DeploymentChecks.exerciseWorkpool(adminKey);
});

const exercise = Effect.gen(function* () {
  const executable = process.argv[2];
  NodeAssert.ok(executable, "Pass the path to convex-local-backend");
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const storage = yield* fileSystem.makeTempDirectoryScoped();
  const artifactPath = path.join(storage, "private artifact.json");
  const buildResult = yield* Effect.scoped(
    Effect.gen(function* () {
      const { packageRoot, destination } = yield* standaloneSources;
      const build = yield* ConfectCli.run(packageRoot, [
        "build",
        "--target",
        "bundle",
        "--out",
        artifactPath,
      ]);
      NodeAssert.equal(build.status, 0, "Offline CLI build failed");
      const artifactBytes = yield* fileSystem.readFile(artifactPath);
      const { digest } = yield* Artifact.decode(artifactBytes);
      NodeAssert.ok(String.includes(build.output, digest));
      const adminKey = yield* DisposableBackend.start(executable);
      yield* checkDeploy(packageRoot, ["deploy"], adminKey, digest);
      for (const name of [
        "convex",
        "confect/_generated",
        "confect/child/_generated",
      ]) {
        const exists = yield* fileSystem.exists(destination(name));
        NodeAssert.equal(exists, false);
      }
      return { digest, previousKey: adminKey, packageRoot };
    }),
  );
  const checkoutExists = yield* fileSystem.exists(buildResult.packageRoot);
  NodeAssert.equal(checkoutExists, false);
  const cwd = yield* fileSystem.makeTempDirectoryScoped();
  const adminKey = yield* DisposableBackend.start(executable);
  const args = ["deploy", "--artifact", artifactPath];
  const wrongKey = yield* ConfectCli.run(cwd, args, buildResult.previousKey);
  NodeAssert.equal(wrongKey.status, 1);
  NodeAssert.ok(String.includes(wrongKey.output, "RequestRejectedError"));
  yield* checkDeploy(cwd, args, adminKey, buildResult.digest);
  const files = yield* fileSystem.readDirectory(cwd);
  NodeAssert.deepEqual(files, []);
  yield* Console.log("Direct CLI source and saved artifact pushes passed");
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
