import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Match from "effect/Match";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Confect from "../../../packages/alchemy/dist/index.js";
import {
  Artifact,
  exampleSources,
} from "../../../packages/bundle/test/integration/example.ts";
import * as ConfectCli from "./ConfectCli.ts";
import * as DisposableBackend from "./DisposableBackend.ts";
import * as ExampleContract from "./ExampleContract.ts";

const Route = Schema.Literals(["official", "source", "artifact", "alchemy"]);

const applyRelease = Effect.fn("Routes.applyRelease")(
  function* (release: Confect.Release) {
    const deployment = {
      deploymentId: "disposable",
      url: DisposableBackend.url,
    };
    const stack = yield* Alchemy.Stack(
      "Example",
      { providers: Confect.providers(), state: Alchemy.inMemoryState() },
      Effect.gen(function* () {
        const code = yield* Confect.Functions("Code", { deployment, release });
        return { digest: code.digest };
      }),
    );
    yield* Alchemy.Plan.make(stack).pipe(
      Effect.flatMap(Alchemy.apply),
      Effect.provide(stack.services),
    );
  },
  Effect.provideService(Alchemy.Stage, "qualification"),
  Alchemy.Events.onEvent(() => Effect.void),
);

const deployOfficial = Effect.fn("Routes.deployOfficial")(function* (
  packageRoot: string,
  adminKey: Redacted.Redacted<string>,
) {
  const path = yield* Path;
  const runConvex = Effect.fnUntraced(function* (
    stage: string,
    ...args: ReadonlyArray<string>
  ) {
    const child = yield* ChildProcess.make(
      "node",
      [
        "node_modules/convex/bin/main.js",
        ...args,
        "--typecheck=disable",
        "--url",
        DisposableBackend.url,
        "--admin-key",
        adminKey,
      ],
      {
        ...DisposableBackend.isolatedProcessOptions(packageRoot, path),
        extendEnv: false,
        env: { HOME: packageRoot, PATH: yield* Config.String("PATH") },
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    const status = yield* child.exitCode;
    NodeAssert.equal(status, 0, `Convex ${stage} failed (exit ${status})`);
  });
  yield* runConvex("SDK bootstrap", "codegen");
  const generation = yield* ConfectCli.run(packageRoot, ["codegen"]);
  NodeAssert.equal(generation.status, 0, "Confect codegen failed");
  yield* runConvex("SDK refresh", "codegen");
  yield* runConvex("deployment", "deploy", "--yes", "--codegen=disable");
});

const exercise = Effect.fn("Routes.exercise")(function* (
  executable: string,
  route: typeof Route.Type,
) {
  yield* Console.log(
    `Checking ${route} on ${process.versions.bun ?? process.version}`,
  );
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const storage = yield* fileSystem.makeTempDirectoryScoped();
  const artifactPath = path.join(storage, "release.json");
  const adminKey = yield* DisposableBackend.start(executable);
  yield* Effect.scoped(
    Effect.gen(function* () {
      const { destination, packageRoot } = yield* exampleSources;
      yield* fileSystem.makeDirectory(destination("convex"));
      yield* fileSystem.writeFileString(
        destination("convex/native.ts"),
        ExampleContract.nativeModule,
      );
      yield* fileSystem.writeFileString(
        destination("confect/auth.ts"),
        ExampleContract.auth,
      );
      yield* Match.value(route).pipe(
        Match.when("official", () => deployOfficial(packageRoot, adminKey)),
        Match.when("source", () =>
          ConfectCli.run(packageRoot, ["deploy"], adminKey).pipe(
            Effect.map(({ status }) =>
              NodeAssert.equal(status, 0, "Source deployment failed"),
            ),
          ),
        ),
        Match.whenOr("artifact", "alchemy", () =>
          ConfectCli.run(packageRoot, [
            "build",
            "--target",
            "bundle",
            "--out",
            artifactPath,
          ]).pipe(
            Effect.map(({ status }) =>
              NodeAssert.equal(status, 0, "Artifact build failed"),
            ),
          ),
        ),
        Match.exhaustive,
      );
      for (const generated of [
        "confect/_generated",
        "convex/convex.config.ts",
        "convex/_generated",
      ]) {
        const exists = yield* fileSystem.exists(destination(generated));
        NodeAssert.equal(exists, route === "official", generated);
      }
    }),
  );
  if (route === "artifact") {
    const result = yield* ConfectCli.run(
      storage,
      ["deploy", "--artifact", artifactPath],
      adminKey,
    );
    NodeAssert.equal(result.status, 0, "Saved deployment failed");
  }
  if (route === "alchemy") {
    const text = yield* fileSystem.readFileString(artifactPath);
    const artifact = yield* Artifact.decode(text);
    yield* applyRelease({
      artifact,
      target: { url: DisposableBackend.url, adminKey },
    });
  }
  return yield* ExampleContract.verify(adminKey);
}, Effect.scoped);

Effect.gen(function* () {
  const executable = process.argv[2];
  NodeAssert.ok(executable, "Pass the path to convex-local-backend");
  const official = yield* exercise(executable, "official");
  for (const route of Route.literals.slice(1)) {
    const contract = yield* exercise(executable, route);
    NodeAssert.deepEqual(contract, official);
  }
  yield* Console.log("All four deployments match");
}).pipe(
  Effect.timeout("6 minutes"),
  Effect.mapError((error) => error._tag),
  Effect.provide([
    DisposableBackend.layer,
    Convex.fromDeployment({ url: DisposableBackend.url }),
  ]),
  NodeRuntime.runMain,
);
