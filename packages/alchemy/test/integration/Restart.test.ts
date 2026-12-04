import { Confect, Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it, expect } from "@effect/vitest";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import {
  localState,
  State,
  InMemoryService,
  StateStoreError,
} from "alchemy/State";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { renderStackFailure, stackFixture } from "./StackFixture.js";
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

const readEnvironmentValue = (
  fake: ConvexFake.ConvexFake,
  deploymentName: string,
  name: string,
) =>
  Record.get(fake.env(deploymentName), name).pipe(
    Option.map(Redacted.value),
    Option.getOrUndefined,
  );

const writes = (fake: ConvexFake.ConvexFake) =>
  Array.filter(
    fake.calls,
    (calledOperation) => calledOperation === "updateEnvironmentVariables",
  ).length;

it.effect(
  "only unsets possibly-applied first writes after recreating every service from disk",
  () =>
    Effect.gen(function* () {
      for (const [status, rejection] of [
        [401, "Unauthorized"],
        [403, "Forbidden"],
        [503, "ServiceUnavailable"],
      ] as const) {
        const stateDirectory = yield* storeDir;
        const { fake, deployment, deployKey } = hosted();
        let unsets = 0;
        fake.on(
          "updateEnvironmentVariables",
          (proceed, _deploymentUrl, requestDeployKey, changes) =>
            Effect.gen(function* () {
              expect(Redacted.value(requestDeployKey)).toBe(
                Redacted.value(deployKey),
              );
              if (Record.values(changes)[0] !== null) {
                return yield* ConvexFake.httpError(status);
              }
              yield* proceed;
              unsets++;
            }),
        );
        const failed = yield* renderStackFailure(
          reopen(stateDirectory, fake).deploy(writer(deployment, deployKey)),
        );
        expect(failed).toContain(rejection);
        yield* reopen(stateDirectory, fake).deploy(Effect.void);
        expect(unsets).toBe(status === 503 ? 1 : 0);
      }
    }),
);

it.effect(
  "after a rejected key change, a new engine unsets the writer using the last valid key",
  () =>
    Effect.gen(function* () {
      const stateDirectory = yield* storeDir;
      const { fake, deployment, deployKey: oldKey } = hosted();
      const { deployKey: newKey } = fake.issueKey(deployment.name, "viewer", [
        "deployment:env:view",
      ]);
      fake.setEnv(deployment.name, "SECRET", "old");
      const value = () => readEnvironmentValue(fake, deployment.name, "SECRET");
      let cleanupKey: string | undefined;
      fake.on(
        "updateEnvironmentVariables",
        (proceed, _deploymentUrl, requestDeployKey) =>
          Effect.gen(function* () {
            if (Redacted.value(requestDeployKey) === Redacted.value(newKey)) {
              return yield* ConvexFake.httpError(403);
            }
            yield* proceed;
            if (value() === undefined) {
              cleanupKey = Redacted.value(requestDeployKey);
            }
          }),
      );
      yield* reopen(stateDirectory, fake).deploy(writer(deployment, oldKey));
      const failed = yield* renderStackFailure(
        reopen(stateDirectory, fake).deploy(writer(deployment, newKey)),
      );
      expect(failed).toContain("Forbidden");
      yield* reopen(stateDirectory, fake).deploy(Effect.void);
      expect(value()).toBeUndefined();
      expect(cleanupKey).toBe(Redacted.value(oldKey));
    }),
);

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

it.effect(
  "does not write when the state store rejects the cleanup receipt",
  () =>
    Effect.gen(function* () {
      const state = Layer.succeed(
        State,
        InMemoryService({}).pipe(
          Effect.map((store) => ({
            ...store,
            set: (request) =>
              "attr" in request.value && request.value.attr !== undefined
                ? Effect.fail(
                    new StateStoreError({ message: "injected state failure" }),
                  )
                : store.set(request),
          })),
        ),
      );
      const { fake, deployment, deployKey } = hosted();
      const diagnostic = yield* renderStackFailure(
        stackFixture({ fetch: fake.fetch, config: fake.config, state }).deploy(
          writer(deployment, deployKey),
        ),
      );
      expect(diagnostic).toContain("checkpoint failed");
      expect(writes(fake)).toBe(0);
    }),
);

const loseWrites = (fake: ConvexFake.ConvexFake) =>
  fake.on("updateEnvironmentVariables", (proceed) =>
    proceed.pipe(Effect.andThen(Effect.fail(ConvexFake.transportError()))),
  );

it.effect(
  "lets a new engine repeat an explicit unset whose response was lost, touching only the declared name",
  () =>
    Effect.gen(function* () {
      const stateDirectory = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      fake.setEnv(deployment.name, "OTHER", "untouched");
      yield* reopen(stateDirectory, fake).deploy(
        Convex.EnvironmentVariable("Write", {
          deployment,
          deployKey,
          name: "SECRET",
          value: "managed",
        }).pipe(RemovalPolicy.destroy(), Effect.asVoid),
      );
      loseWrites(fake);
      const lost = yield* renderStackFailure(
        reopen(stateDirectory, fake).deploy(Effect.void),
      );
      expect(lost).toContain("TransportError");
      fake.on("updateEnvironmentVariables", undefined);
      yield* reopen(stateDirectory, fake).deploy(Effect.void);
      yield* reopen(stateDirectory, fake).deploy(Effect.void);
      expect(Record.map(fake.env(deployment.name), Redacted.value)).toEqual({
        OTHER: "untouched",
      });
      expect(writes(fake)).toBe(3);
      expect(fake.calls).not.toContain("listEnvironmentVariables");
    }),
);

it.effect(
  "keeps each backend env name under its own resource across engines that read local state",
  () =>
    Effect.gen(function* () {
      const stateDirectory = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      const backendEnv = { SERVICE_TOKEN: "a", _LEADING: "b", TRAILING_: "c" };
      const declared = Confect.Backend("Notes", {
        deployment,
        deployKey,
        cwd: import.meta.dirname,
        env: backendEnv,
      }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
      yield* reopen(stateDirectory, fake).deploy(declared);
      yield* reopen(stateDirectory, fake).deploy(declared);
      expect(Record.map(fake.env(deployment.name), Redacted.value)).toEqual(
        backendEnv,
      );
      expect(writes(fake)).toBe(6);
      yield* reopen(stateDirectory, fake).deploy(Effect.void);
      expect(fake.env(deployment.name)).toEqual({});
    }),
);
