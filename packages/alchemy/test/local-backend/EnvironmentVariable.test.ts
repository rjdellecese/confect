import { Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, layer } from "@effect/vitest";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { localState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as LocalStack from "./LocalStack.js";

const secret = "private-value-for-tests";
const unrecognizedAdminKey = Redacted.make(
  "unrecognized-backend|0123456789abcdef",
);

const countCalls = (
  calls: ReadonlyArray<Network.Operation>,
  operation: Network.Operation,
) =>
  Array.filter(calls, (calledOperation) => calledOperation === operation)
    .length;

const makeStateDirectory = Effect.gen(function* () {
  const services = yield* Layer.build(NodeFileSystem.layer);
  return yield* Context.get(services, FileSystem).makeTempDirectoryScoped();
});

/**
 * A stack fixture whose engine reads and writes the local state in
 * `stateDirectory`, as a new `alchemy` process would.
 */
const reopen = (sandbox: LocalStack.Sandbox, stateDirectory: string) =>
  sandbox.stackFixture({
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

const destroyedWriter = (
  sandbox: LocalStack.Sandbox,
  adminKey: Redacted.Redacted<string>,
) =>
  Convex.EnvironmentVariable("Write", {
    selfHostedUrl: sandbox.url,
    adminKey,
    name: sandbox.variableName("SECRET"),
    value: Redacted.make("new-value"),
  }).pipe(RemovalPolicy.destroy(), Effect.asVoid);

layer(LocalStack.layer, { excludeTestServices: true })(
  "Convex.EnvironmentVariable on a self-hosted backend",
  (it) => {
    it.effect(
      "writes a declared variable on every deploy with its current key without reading it",
      () =>
        Effect.gen(function* () {
          for (const exists of [false, true]) {
            const sandbox = yield* LocalStack.sandbox;
            yield* sandbox.setVariables(
              exists
                ? { OTHER: "unrelated", TOKEN: "existing" }
                : { OTHER: "unrelated" },
            );
            const fixture = sandbox.stackFixture();
            const token = (
              adminKey: Redacted.Redacted<string>,
              value: string,
            ) =>
              Convex.EnvironmentVariable("Token", {
                selfHostedUrl: sandbox.url,
                adminKey,
                name: sandbox.variableName("TOKEN"),
                value,
              }).pipe(Effect.asVoid);
            yield* fixture.deploy(token(sandbox.adminKey, "first"));
            yield* sandbox.expectVariables({
              OTHER: "unrelated",
              TOKEN: "first",
            });
            const plan = yield* fixture.plan(token(sandbox.adminKey, "first"));
            expect(plan.resources.Token.action).toBe("update");
            yield* fixture.deploy(token(sandbox.adminKey, "first"));
            const rejected = yield* renderStackFailure(
              fixture.deploy(token(unrecognizedAdminKey, "replacement")),
            );
            expect(rejected).toContain("Unauthorized");
            expect(rejected).not.toContain(
              Redacted.value(unrecognizedAdminKey),
            );
            yield* fixture.deploy(token(sandbox.adminKey, "replacement"));
            yield* sandbox.expectVariables({
              OTHER: "unrelated",
              TOKEN: "replacement",
            });
            expect(
              countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
            ).toBe(4);
            expect(sandbox.network.calls).not.toContain(
              "listEnvironmentVariables",
            );
          }
        }),
    );

    it.effect(
      "replaces a renamed variable and unsets the old name only under RemovalPolicy.destroy",
      () =>
        Effect.gen(function* () {
          for (const destroy of [true, false]) {
            const sandbox = yield* LocalStack.sandbox;
            const fixture = sandbox.stackFixture();
            const writer = (label: string) => {
              const declared = Convex.EnvironmentVariable("W", {
                ...sandbox.target,
                name: sandbox.variableName(label),
                value: "initial",
              });
              return (
                destroy ? declared.pipe(RemovalPolicy.destroy()) : declared
              ).pipe(Effect.asVoid);
            };
            yield* fixture.deploy(writer("A"));
            yield* fixture.deploy(writer("B"));
            yield* sandbox.expectVariables(
              destroy ? { B: "initial" } : { A: "initial", B: "initial" },
            );
          }
        }),
    );

    it.effect(
      "keeps managing a variable when its backend URL only gains a trailing slash or names the same backend another way",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const fixture = sandbox.stackFixture();
          const declared = (selfHostedUrl: string) =>
            Convex.EnvironmentVariable("Written", {
              selfHostedUrl,
              adminKey: sandbox.adminKey,
              name: sandbox.variableName("TOKEN"),
              value: "desired",
            }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
          for (const selfHostedUrl of [
            `${sandbox.url}/`,
            sandbox.url,
            String.replace("127.0.0.1", "localhost")(sandbox.url),
          ]) {
            yield* fixture.deploy(declared(selfHostedUrl));
            yield* sandbox.expectVariables({ TOKEN: "desired" });
          }
          expect(
            countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
          ).toBe(3);
          yield* fixture.deploy(Effect.void);
          yield* sandbox.expectVariables({});
        }),
    );

    it.effect(
      "never reads write-only values, skips drift, retains by default, and unsets on explicit destroy",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* sandbox.setVariables({ SECRET: "old" });
          const fixture = sandbox.stackFixture();
          const stack = Convex.EnvironmentVariable("Write", {
            ...sandbox.target,
            name: sandbox.variableName("SECRET"),
            value: Redacted.make(secret),
          }).pipe(Effect.asVoid);
          yield* fixture.plan(stack);
          expect(sandbox.network.calls).toEqual([]);
          yield* fixture.deploy(stack);
          yield* fixture.deploy(stack);
          yield* sandbox.expectVariables({ SECRET: secret });
          const drift = yield* fixture.drift;
          expect(drift.resources.Write.action).toBe("skipped");
          yield* fixture.deploy(Effect.void);
          expect(sandbox.network.calls).toEqual([
            "updateEnvironmentVariables",
            "updateEnvironmentVariables",
          ]);
          yield* sandbox.expectVariables({ SECRET: secret });
          yield* fixture.deploy(stack.pipe(RemovalPolicy.destroy()));
          yield* fixture.deploy(Effect.void);
          expect(sandbox.network.calls).toEqual(
            Array.replicate("updateEnvironmentVariables", 4),
          );
          yield* sandbox.expectVariables({});
        }),
    );

    it.effect(
      "drops a first write that Convex never confirmed on destroy without unsetting it",
      () =>
        Effect.gen(function* () {
          for (const [rejection, refusal] of [
            ["Unauthorized", undefined],
            ["Forbidden", Network.respond(403)],
            ["ServiceUnavailable", Network.respond(503)],
          ] as const) {
            const sandbox = yield* LocalStack.sandbox;
            const stateDirectory = yield* makeStateDirectory;
            sandbox.network.on("updateEnvironmentVariables", refusal);
            const failed = yield* renderStackFailure(
              reopen(sandbox, stateDirectory).deploy(
                destroyedWriter(
                  sandbox,
                  refusal === undefined
                    ? unrecognizedAdminKey
                    : sandbox.adminKey,
                ),
              ),
            );
            expect(failed).toContain(rejection);
            sandbox.network.on("updateEnvironmentVariables", undefined);
            yield* reopen(sandbox, stateDirectory).deploy(Effect.void);
            expect(sandbox.network.calls).toEqual([
              "updateEnvironmentVariables",
            ]);
            yield* sandbox.expectVariables({});
          }
        }),
    );

    it.effect(
      "after a rejected key change, destroys the writer once the stack declares a working key again",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const stateDirectory = yield* makeStateDirectory;
          yield* sandbox.setVariables({ SECRET: "old" });
          yield* reopen(sandbox, stateDirectory).deploy(
            destroyedWriter(sandbox, sandbox.adminKey),
          );
          const failed = yield* renderStackFailure(
            reopen(sandbox, stateDirectory).deploy(
              destroyedWriter(sandbox, unrecognizedAdminKey),
            ),
          );
          expect(failed).toContain("Unauthorized");
          const refused = yield* renderStackFailure(
            reopen(sandbox, stateDirectory).deploy(Effect.void),
          );
          expect(refused).toContain("Unauthorized");
          yield* sandbox.expectVariables({ SECRET: "new-value" });
          yield* reopen(sandbox, stateDirectory).deploy(
            destroyedWriter(sandbox, sandbox.adminKey),
          );
          yield* reopen(sandbox, stateDirectory).deploy(Effect.void);
          yield* sandbox.expectVariables({});
        }),
    );

    it.effect(
      "lets a new engine repeat an explicit unset whose response was lost, touching only the declared name",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const stateDirectory = yield* makeStateDirectory;
          yield* sandbox.setVariables({ OTHER: "untouched" });
          yield* reopen(sandbox, stateDirectory).deploy(
            Convex.EnvironmentVariable("Write", {
              ...sandbox.target,
              name: sandbox.variableName("SECRET"),
              value: "managed",
            }).pipe(RemovalPolicy.destroy(), Effect.asVoid),
          );
          sandbox.network.on(
            "updateEnvironmentVariables",
            Network.loseResponse,
          );
          const lost = yield* renderStackFailure(
            reopen(sandbox, stateDirectory).deploy(Effect.void),
          );
          expect(lost).toContain("TransportError");
          yield* sandbox.expectVariables({ OTHER: "untouched" });
          sandbox.network.on("updateEnvironmentVariables", undefined);
          yield* reopen(sandbox, stateDirectory).deploy(Effect.void);
          yield* reopen(sandbox, stateDirectory).deploy(Effect.void);
          yield* sandbox.expectVariables({ OTHER: "untouched" });
          expect(sandbox.network.calls).toEqual(
            Array.replicate("updateEnvironmentVariables", 3),
          );
        }),
    );
  },
);
