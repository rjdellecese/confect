import { Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it, expect } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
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
import { failureOf, stackFixture } from "./StackFixture.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import * as Array from "effect/Array";

const storeDir = Effect.gen(function* () {
  const ctx = yield* Layer.build(NodeFileSystem.layer);
  const fs = Context.get(ctx, FileSystem);
  return yield* fs.makeTempDirectoryScoped();
});
const reopen = (dir: string, fake: ConvexFake.ConvexFake) =>
  stackFixture({
    fetch: fake.fetch,
    config: fake.config,
    state: localState().pipe(
      Layer.provide(
        Layer.succeed(AlchemyContext, {
          dotAlchemy: dir,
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
  key: Redacted.Redacted<string>,
) =>
  Convex.EnvironmentVariable("Write", {
    deployment,
    deployKey: key,
    name: "SECRET",
    value: Redacted.make("new-value"),
  }).pipe(RemovalPolicy.destroy(), Effect.asVoid);

const valueOf = (
  fake: ConvexFake.ConvexFake,
  deploymentName: string,
  name: string,
) =>
  Record.get(fake.env(deploymentName), name).pipe(
    Option.map(Redacted.value),
    Option.getOrUndefined,
  );

const writes = (fake: ConvexFake.ConvexFake) =>
  Array.filter(fake.calls, (op) => op === "updateEnvironmentVariables").length;

it.effect(
  "only unsets possibly-applied first writes after recreating every service from disk",
  () =>
    Effect.gen(function* () {
      for (const [status, rejection] of [
        [401, "Unauthorized"],
        [403, "Forbidden"],
        [503, "ServiceUnavailable"],
      ] as const) {
        const dir = yield* storeDir;
        const { fake, deployment, deployKey } = hosted();
        let unsets = 0;
        fake.on("updateEnvironmentVariables", (proceed, _url, key, changes) =>
          Effect.gen(function* () {
            expect(Redacted.value(key)).toBe(Redacted.value(deployKey));
            if (Record.values(changes)[0] !== null) {
              return yield* ConvexFake.httpError(status);
            }
            yield* proceed;
            unsets++;
          }),
        );
        const failed = yield* failureOf(
          reopen(dir, fake).deploy(writer(deployment, deployKey)),
        );
        expect(failed).toContain(rejection);
        yield* reopen(dir, fake).deploy(Effect.void);
        expect(unsets).toBe(status === 503 ? 1 : 0);
      }
    }),
);

it.effect(
  "after a rejected key change, a new engine restores the borrowed values or unsets the writer using the last valid key",
  () =>
    Effect.gen(function* () {
      for (const kind of ["map", "writer"]) {
        const dir = yield* storeDir;
        const { fake, deployment, deployKey: oldKey } = hosted();
        const { deployKey: newKey } = fake.issueKey(deployment.name, "viewer", [
          "deployment:env:view",
        ]);
        fake.setEnv(deployment.name, "SECRET", "old");
        const value = () => valueOf(fake, deployment.name, "SECRET");
        let cleanupKey: string | undefined;
        fake.on("updateEnvironmentVariables", (proceed, _url, key) =>
          Effect.gen(function* () {
            if (Redacted.value(key) === Redacted.value(newKey)) {
              return yield* ConvexFake.httpError(403);
            }
            yield* proceed;
            if (value() === "old" || value() === undefined) {
              cleanupKey = Redacted.value(key);
            }
          }),
        );
        const declare = (key: Redacted.Redacted<string>) =>
          kind === "writer"
            ? writer(deployment, key)
            : Convex.BorrowedEnvironmentVariables("Borrow", {
                deployment,
                deployKey: key,
                variables: {
                  SECRET:
                    Redacted.value(key) === Redacted.value(oldKey)
                      ? "initial"
                      : "different",
                },
              }).pipe(adopt(), Effect.asVoid);
        yield* reopen(dir, fake).deploy(declare(oldKey));
        const failed = yield* failureOf(
          reopen(dir, fake).deploy(declare(newKey)),
        );
        expect(failed).toContain("Forbidden");
        yield* reopen(dir, fake).deploy(Effect.void);
        expect(value()).toBe(kind === "map" ? "old" : undefined);
        expect(cleanupKey).toBe(Redacted.value(oldKey));
      }
    }),
);

it.effect(
  "persists pre-write originals despite losing the first adoption response, even if recovery first retries",
  () =>
    Effect.gen(function* () {
      for (const retry of [false, true]) {
        const dir = yield* storeDir;
        const { fake, deployment, deployKey } = hosted();
        fake.setEnv(deployment.name, "BORROWED", "original");
        const value = () => valueOf(fake, deployment.name, "BORROWED");
        let lose = true;
        fake.on("updateEnvironmentVariables", (proceed) =>
          Effect.gen(function* () {
            yield* proceed;
            if (lose) {
              lose = false;
              return yield* ConvexFake.transportError();
            }
          }),
        );
        const declaration = Convex.BorrowedEnvironmentVariables("Borrow", {
          deployment,
          deployKey,
          variables: { BORROWED: "managed" },
        }).pipe(adopt(), Effect.asVoid);
        const failed = yield* failureOf(reopen(dir, fake).deploy(declaration));
        expect(failed).toContain("TransportError");
        expect(value()).toBe("managed");
        if (retry) {
          yield* reopen(dir, fake).deploy(declaration);
        }
        yield* reopen(dir, fake).deploy(Effect.void);
        expect(value()).toBe("original");
      }
    }),
);

it.effect(
  "ignores only a missing deployment during authoritative cleanup",
  () =>
    Effect.gen(function* () {
      const dir = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      yield* reopen(dir, fake).deploy(writer(deployment, deployKey));
      fake.on("updateEnvironmentVariables", () =>
        Effect.fail(ConvexFake.httpError(403)),
      );
      const denied = yield* failureOf(reopen(dir, fake).deploy(Effect.void));
      expect(denied).toContain("Forbidden");
      fake.on("updateEnvironmentVariables", undefined);
      fake.deleteDeployment(deployment.name);
      fake.settle();
      yield* reopen(dir, fake).deploy(Effect.void);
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
      const diagnostic = yield* failureOf(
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
      const dir = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      fake.setEnv(deployment.name, "OTHER", "untouched");
      yield* reopen(dir, fake).deploy(
        Convex.EnvironmentVariable("Write", {
          deployment,
          deployKey,
          name: "SECRET",
          value: "managed",
        }).pipe(RemovalPolicy.destroy(), Effect.asVoid),
      );
      loseWrites(fake);
      const lost = yield* failureOf(reopen(dir, fake).deploy(Effect.void));
      expect(lost).toContain("TransportError");
      fake.on("updateEnvironmentVariables", undefined);
      yield* reopen(dir, fake).deploy(Effect.void);
      yield* reopen(dir, fake).deploy(Effect.void);
      expect(Record.map(fake.env(deployment.name), Redacted.value)).toEqual({
        OTHER: "untouched",
      });
      expect(writes(fake)).toBe(3);
      expect(fake.calls).not.toContain("listEnvironmentVariables");
    }),
);

it.effect(
  "restores borrowed originals once when a new engine repeats a destroy whose response was lost",
  () =>
    Effect.gen(function* () {
      const dir = yield* storeDir;
      const { fake, deployment, deployKey } = hosted();
      fake.setEnv(deployment.name, "BORROWED", "original");
      fake.setEnv(deployment.name, "OTHER", "unrelated");
      yield* reopen(dir, fake).deploy(
        Convex.BorrowedEnvironmentVariables("Borrow", {
          deployment,
          deployKey,
          variables: { BORROWED: "managed" },
        }).pipe(adopt(), Effect.asVoid),
      );
      loseWrites(fake);
      const lost = yield* failureOf(reopen(dir, fake).deploy(Effect.void));
      expect(lost).toContain("TransportError");
      fake.on("updateEnvironmentVariables", undefined);
      yield* reopen(dir, fake).deploy(Effect.void);
      expect(Record.map(fake.env(deployment.name), Redacted.value)).toEqual({
        BORROWED: "original",
        OTHER: "unrelated",
      });
      expect(writes(fake)).toBe(2);
    }),
);
