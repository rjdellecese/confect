import { Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it, expect } from "@effect/vitest";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";
import { renderStackFailure, stackFixture } from "../fixtures/StackFixture.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import * as Array from "effect/Array";

const storeDir = Effect.gen(function* () {
  const services = yield* Layer.build(NodeFileSystem.layer);
  const fileSystem = Context.get(services, FileSystem);
  return yield* fileSystem.makeTempDirectoryScoped();
});
const reopen = (stateDirectory: string, fake: ConvexFake.ConvexFake) =>
  stackFixture({
    fetch: fake.fetch,
    config: fake.config,
    run: () => Effect.succeed(0),
    state: localState().pipe(
      Layer.provide(
        Layer.succeed(AlchemyContext, {
          dotAlchemy: stateDirectory,
          dev: false,
          adopt: false,
        }),
      ),
    ),
  });

const hosted = () => {
  const fake = ConvexFake.make();
  const { name } = fake.addDeployment(fake.addProject("Notes").id, {
    reference: "notes",
  });
  return {
    fake,
    deployment: { name, url: `https://${name}.convex.cloud` },
    deployKey: fake.issueKey(name, "ci").deployKey,
  };
};

const writer = (
  deployment: { readonly name: string; readonly url: string },
  deployKey: Redacted.Redacted<string>,
) =>
  Convex.EnvironmentVariable("Write", {
    deployment,
    deployKey,
    name: "SECRET",
    value: Redacted.make("new-value"),
  }).pipe(RemovalPolicy.destroy(), Effect.asVoid);

const writes = (fake: ConvexFake.ConvexFake) =>
  Array.filter(
    fake.calls,
    (calledOperation) => calledOperation === "updateEnvironmentVariables",
  ).length;

it.effect(
  "ignores only a missing deployment during authoritative cleanup",
  () =>
    Effect.gen(function* () {
      const stateDirectory = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      yield* reopen(stateDirectory, fake).deploy(writer(deployment, deployKey));
      fake.on("updateEnvironmentVariables", () =>
        Effect.fail(ConvexFake.httpError(403)),
      );
      const denied = yield* renderStackFailure(
        reopen(stateDirectory, fake).deploy(Effect.void),
      );
      expect(denied).toContain("Forbidden");
      fake.on("updateEnvironmentVariables", undefined);
      fake.deleteDeployment(deployment.name);
      fake.settle();
      yield* reopen(stateDirectory, fake).deploy(Effect.void);
      expect(writes(fake)).toBe(3);
    }),
);
