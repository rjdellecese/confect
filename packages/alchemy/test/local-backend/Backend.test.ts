import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, layer } from "@effect/vitest";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { localState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as CodeStack from "../fixtures/CodeStack.js";
import type * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as LocalStack from "./LocalStack.js";

const secret = "private-value-for-tests";

const countCalls = (
  calls: ReadonlyArray<Network.Operation>,
  operation: Network.Operation,
) =>
  Array.filter(calls, (calledOperation) => calledOperation === operation)
    .length;

/**
 * The backend's `env`, by the labels of the test's variables.
 */
const labelledEnv = (
  sandbox: LocalStack.Sandbox,
  env: NonNullable<Confect.BackendProps["env"]>,
) => Record.mapKeys(env, sandbox.variableName);

layer(LocalStack.layer, { excludeTestServices: true })(
  "Confect.Backend on a self-hosted backend",
  (it) => {
    it.effect(
      "sets every env name on each deploy without reading any, after codegen and the type check, then pushes code that reads them",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* sandbox.setVariables({ ORIGIN: "old", UNRELATED: "kept" });
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const fixture = sandbox.stackFixture({
            config: { value: secret },
            spawn: sandbox.runCommands(log),
          });
          const declared = Confect.Backend("Notes", {
            ...sandbox.target,
            cwd: sandbox.fixturesDirectory,
            env: labelledEnv(sandbox, {
              ORIGIN: "https://example.com",
              TOKEN: Redacted.make(secret),
              CONFIGURED: Config.Redacted("value"),
            }),
          }).pipe(Effect.asVoid);
          const plan = yield* fixture.plan(declared);
          expect(Record.keys(plan.resources)).toEqual(["Notes/Code"]);
          yield* fixture.deploy(declared);
          yield* fixture.deploy(declared);
          const eachDeploy = [
            "prepare",
            "typecheck",
            "write ORIGIN",
            "write TOKEN",
            "write CONFIGURED",
            "deploy",
          ];
          expect(log).toEqual([...eachDeploy, ...eachDeploy]);
          yield* sandbox.expectVariables({
            ORIGIN: "https://example.com",
            TOKEN: secret,
            CONFIGURED: secret,
            UNRELATED: "kept",
          });
          const tokenInFunctions = yield* sandbox.readFromFunctions("TOKEN");
          const originInFunctions = yield* sandbox.readFromFunctions("ORIGIN");
          expect([tokenInFunctions, originInFunctions]).toEqual([
            secret,
            "https://example.com",
          ]);
          expect(sandbox.network.calls).not.toContain(
            "listEnvironmentVariables",
          );
          const drift = yield* fixture.drift;
          expect(
            Array.filter(
              Record.values(drift.resources),
              (plannedResource) => plannedResource.action !== "skipped",
            ),
          ).toEqual([]);
        }),
      120_000,
    );

    it.effect(
      "pushes only after the env write succeeds, so a value that Convex refuses stops the push and sets nothing",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const declared = (secondValue: string) =>
            Confect.Backend("Notes", {
              ...sandbox.target,
              cwd: sandbox.fixturesDirectory,
              env: labelledEnv(sandbox, {
                FIRST: "1",
                SECOND: secondValue,
                THIRD: "3",
              }),
            }).pipe(Effect.asVoid);
          const failed = yield* renderStackFailure(
            fixture.deploy(declared(String.repeat(8193)("x"))),
          );
          expect(failed).toContain("EnvironmentVariableValueTooLarge");
          expect(failed).toContain("which is too large");
          expect(log).toEqual(["prepare", "typecheck"]);
          yield* sandbox.expectVariables({});
          yield* fixture.deploy(declared("2"));
          expect(log.slice(2)).toEqual([
            "prepare",
            "typecheck",
            "write FIRST",
            "write SECOND",
            "write THIRD",
            "deploy",
          ]);
          yield* sandbox.expectVariables({
            FIRST: "1",
            SECOND: "2",
            THIRD: "3",
          });
        }),
      120_000,
    );

    it.effect(
      "puts the previous env values back when the push fails, so the functions deployed before keep reading them",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* sandbox.setVariables({ UNRELATED: "kept" });
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const spawnCommand = sandbox.runCommands(log);
          const push = { fails: false };
          const fixture = sandbox.stackFixture({
            spawn: (command) =>
              push.fails && command.args.includes("deploy")
                ? spawnCommand(
                    ChildProcess.make(
                      process.execPath,
                      ["-e", "process.exit(7)", "deploy"],
                      command.options,
                    ),
                  )
                : spawnCommand(command),
          });
          const backend = (env: NonNullable<Confect.BackendProps["env"]>) =>
            Confect.Backend("Notes", {
              ...sandbox.target,
              cwd: sandbox.fixturesDirectory,
              env: labelledEnv(sandbox, env),
            }).pipe(Effect.asVoid);
          yield* fixture.deploy(
            backend({ ORIGIN: "old", TOKEN: Redacted.make(secret) }),
          );
          push.fails = true;
          log.length = 0;
          const failed = yield* renderStackFailure(
            fixture.deploy(backend({ ORIGIN: "new", ADDED: "added" })),
          );
          expect(failed).toContain("The deploy command exited with status 7.");
          expect(failed).not.toContain("EnvironmentRestoreFailure");
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "write ORIGIN",
            "write ADDED",
            "deploy",
            "write ORIGIN",
            "unset ADDED",
          ]);
          yield* sandbox.expectVariables({
            UNRELATED: "kept",
            ORIGIN: "old",
            TOKEN: secret,
          });
          const originInFunctions = yield* sandbox.readFromFunctions("ORIGIN");
          expect(originInFunctions).toBe("old");
          push.fails = false;
          log.length = 0;
          yield* fixture.deploy(backend({ ORIGIN: "new", ADDED: "added" }));
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "write ORIGIN",
            "write ADDED",
            "deploy",
            "unset TOKEN",
          ]);
          yield* sandbox.expectVariables({
            UNRELATED: "kept",
            ORIGIN: "new",
            ADDED: "added",
          });
        }),
      120_000,
    );

    it.effect(
      "unsets a name removed from env after the push, leaving the other names, and keeps every name when a retained backend is removed",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* sandbox.setVariables({ UNRELATED: "kept" });
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const backend = (env: NonNullable<Confect.BackendProps["env"]>) =>
            Confect.Backend("Notes", {
              ...sandbox.target,
              cwd: sandbox.fixturesDirectory,
              env: labelledEnv(sandbox, env),
            }).pipe(Effect.asVoid);
          yield* fixture.deploy(backend({ KEPT: "a", UNSET: "b" }));
          log.length = 0;
          yield* fixture.deploy(backend({ KEPT: "a" }));
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "write KEPT",
            "deploy",
            "unset UNSET",
          ]);
          yield* sandbox.expectVariables({ UNRELATED: "kept", KEPT: "a" });
          yield* fixture.deploy(
            backend({ KEPT: "a", RETAINED: "c" }).pipe(RemovalPolicy.retain()),
          );
          log.length = 0;
          yield* fixture.deploy(Effect.void);
          expect(log).toEqual([]);
          yield* sandbox.expectVariables({
            UNRELATED: "kept",
            KEPT: "a",
            RETAINED: "c",
          });
        }),
      120_000,
    );

    it.effect(
      "writes a declared value before the push that needs it, keeps a value changed outside the stack until the declaration changes, and unsets it on removal unless retained",
      () =>
        Effect.gen(function* () {
          for (const retain of [false, true]) {
            const sandbox = yield* LocalStack.sandbox;
            yield* sandbox.setVariables({
              TOKEN: "hidden-original",
              OTHER: "untouched",
            });
            const pushedValues: Array<string | undefined> = [];
            const spawnCommand = sandbox.runCommands([]);
            const fixture = sandbox.stackFixture({
              spawn: (command) =>
                (command.args.includes("deploy")
                  ? sandbox.variables.pipe(
                      Effect.map((variables) =>
                        pushedValues.push(variables.TOKEN),
                      ),
                      Effect.orDie,
                    )
                  : Effect.void
                ).pipe(Effect.andThen(spawnCommand(command))),
            });
            const declared = (value: string) =>
              Effect.gen(function* () {
                const write = Convex.EnvironmentVariable("Token", {
                  ...sandbox.target,
                  name: sandbox.variableName("TOKEN"),
                  value: Redacted.make(value),
                });
                const token = yield* retain
                  ? write.pipe(RemovalPolicy.retain())
                  : write;
                yield* Confect.Backend("Backend", {
                  selfHostedUrl: token.url,
                  adminKey: sandbox.adminKey,
                  cwd: sandbox.fixturesDirectory,
                });
              });
            yield* fixture.deploy(declared("desired"));
            yield* sandbox.setVariables({ TOKEN: "external-drift" });
            yield* fixture.deploy(declared("desired"));
            yield* fixture.deploy(declared("rotated"));
            expect(pushedValues).toEqual([
              "desired",
              "external-drift",
              "rotated",
            ]);
            yield* fixture.deploy(Effect.void);
            expect(sandbox.network.calls).not.toContain(
              "listEnvironmentVariables",
            );
            yield* sandbox.expectVariables(
              retain
                ? { OTHER: "untouched", TOKEN: "rotated" }
                : { OTHER: "untouched" },
            );
          }
        }),
      180_000,
    );

    it.effect(
      "refuses a backend whose self-hosted URL is unusable before touching its environment, then retries or tears down",
      () =>
        Effect.gen(function* () {
          for (const retry of [false, true]) {
            const sandbox = yield* LocalStack.sandbox;
            yield* sandbox.setVariables({ ORIGIN: "original" });
            const log: Array<string> = [];
            const fixture = sandbox.stackFixture({
              spawn: sandbox.runCommands(log),
            });
            const backend = (selfHostedUrl: string) =>
              Confect.Backend("Backend", {
                selfHostedUrl,
                adminKey: sandbox.adminKey,
                cwd: sandbox.fixturesDirectory,
                env: labelledEnv(sandbox, { ORIGIN: "managed" }),
              }).pipe(Effect.asVoid);
            const refused = yield* renderStackFailure(
              fixture.deploy(
                backend(String.replace("://", "://user:secret@")(sandbox.url)),
              ),
            );
            expect(refused).toContain("InvalidTarget");
            expect(refused).toContain("selfHostedUrl");
            expect(sandbox.network.calls).toEqual([]);
            if (retry) {
              yield* fixture.deploy(backend(sandbox.url));
              yield* sandbox.expectVariables({ ORIGIN: "managed" });
            }
            expect(log).toEqual(
              retry ? ["prepare", "typecheck", "deploy"] : [],
            );
            yield* fixture.deploy(Effect.void);
            yield* sandbox.expectVariables(retry ? {} : { ORIGIN: "original" });
          }
        }),
      120_000,
    );

    it.effect(
      "with memo, skips an unchanged push even when the backend sets env, and pushes again after an env value changes",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const declared = (origin: string) =>
            Confect.Backend("Notes", {
              ...sandbox.target,
              cwd: sandbox.fixturesDirectory,
              memo: true,
              env: labelledEnv(sandbox, { ORIGIN: origin }),
            }).pipe(Effect.asVoid);
          yield* fixture.deploy(declared("https://example.com"));
          const unchangedPlan = yield* fixture.plan(
            declared("https://example.com"),
          );
          yield* fixture.deploy(declared("https://example.com"));
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "write ORIGIN",
            "deploy",
          ]);
          expect(unchangedPlan.resources["Notes/Code"]?.action).toBe("noop");
          yield* fixture.deploy(declared("https://example.org"));
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "write ORIGIN",
            "deploy",
            "prepare",
            "typecheck",
            "write ORIGIN",
            "deploy",
          ]);
          yield* sandbox.expectVariables({ ORIGIN: "https://example.org" });
        }),
      180_000,
    );

    it.effect(
      "sets and removes its env across engines that read local state",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const stateDirectory = yield* Layer.build(NodeFileSystem.layer).pipe(
            Effect.flatMap((services) =>
              Context.get(services, FileSystem).makeTempDirectoryScoped(),
            ),
          );
          const reopen = () =>
            sandbox.stackFixture({
              spawn: sandbox.runCommands([]),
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
          const backendEnv = { SERVICE_TOKEN: "a", TRAILING_: "c" };
          const declared = Confect.Backend("Notes", {
            ...sandbox.target,
            cwd: sandbox.fixturesDirectory,
            env: labelledEnv(sandbox, backendEnv),
          }).pipe(Effect.asVoid);
          yield* reopen().deploy(declared);
          yield* reopen().deploy(declared);
          yield* sandbox.expectVariables(backendEnv);
          expect(
            countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
          ).toBe(2);
          yield* reopen().deploy(Effect.void);
          yield* sandbox.expectVariables({});
        }),
      120_000,
    );

    it.effect(
      "returns the canonical URLs, which follow a custom-domain override, while url stays the self-hosted URL and name stays absent",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* Effect.addFinalizer(() =>
            Effect.forEach(
              ["convexCloud", "convexSite"] as const,
              (requestDestination) =>
                sandbox.deploymentClient.updateCanonicalUrl({
                  requestDestination,
                }),
              { concurrency: 1, discard: true },
            ).pipe(Effect.orDie),
          );
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands([]),
          });
          const declared = Confect.Backend("Notes", {
            ...sandbox.target,
            cwd: sandbox.fixturesDirectory,
          }).pipe(
            Effect.map((backend) => [
              backend.name,
              backend.url,
              backend.convexCloudUrl,
              backend.convexSiteUrl,
            ]),
          );
          const defaults = yield* fixture.deploy(declared);
          expect(defaults).toEqual([
            undefined,
            sandbox.url,
            sandbox.url,
            sandbox.siteUrl,
          ]);
          yield* sandbox.deploymentClient.updateCanonicalUrl({
            requestDestination: "convexCloud",
            url: "https://api.example.com",
          });
          yield* sandbox.deploymentClient.updateCanonicalUrl({
            requestDestination: "convexSite",
            url: "https://hooks.example.com",
          });
          const overridden = yield* fixture.deploy(declared);
          expect(overridden).toEqual([
            undefined,
            sandbox.url,
            "https://api.example.com",
            "https://hooks.example.com",
          ]);
        }),
      120_000,
    );

    it.effect(
      "keeps each backend's push in its own namespace, runs its workspace's Confect codegen first, and declares no variables for an empty or omitted env",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const first = yield* CodeStack.workspace;
          const second = yield* CodeStack.workspace;
          const runs: Array<ReadonlyArray<unknown>> = [];
          const fixture = sandbox.stackFixture({
            run: (command: ChildProcess.StandardCommand) =>
              Effect.sync(() => {
                runs.push([command.options.cwd, ...command.args.slice(0, 2)]);
                return 0;
              }),
          });
          const backends = Effect.gen(function* () {
            const firstBackend = yield* Confect.Backend("First", {
              ...sandbox.target,
              cwd: first.cwd,
            });
            const secondBackend = yield* Confect.Backend("Second", {
              ...sandbox.target,
              cwd: second.cwd,
              env: {},
            });
            return [
              firstBackend.name,
              firstBackend.url,
              secondBackend.name,
              secondBackend.url,
            ];
          });
          const plan = yield* fixture.plan(backends);
          expect(new Set(Record.keys(plan.resources))).toEqual(
            new Set(["First/Code", "Second/Code"]),
          );
          const outputs = yield* fixture.deploy(backends);
          expect(outputs).toEqual([
            undefined,
            sandbox.url,
            undefined,
            sandbox.url,
          ]);
          for (const workspace of [first, second]) {
            expect(
              Array.filter(
                runs,
                ([commandDirectory]) => commandDirectory === workspace.cwd,
              ),
            ).toEqual([
              [workspace.cwd, workspace.scripts.confect, "codegen"],
              [workspace.cwd, workspace.scripts.convex, "typecheck"],
              [workspace.cwd, workspace.scripts.convex, "deploy"],
            ]);
          }
          expect(runs).toHaveLength(6);
          expect(sandbox.network.calls).not.toContain(
            "updateEnvironmentVariables",
          );
        }),
    );
  },
);
