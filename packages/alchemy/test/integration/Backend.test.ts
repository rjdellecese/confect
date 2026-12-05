import * as Array from "effect/Array";
import * as Rec from "effect/Record";
import { Confect, Convex } from "@confect/alchemy";
import { it, expect } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { StandardCommand } from "effect/process/ChildProcess";
import * as TeamId from "@confect/platform/TeamId";
import * as CodeStack from "../fixtures/CodeStack.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { stackFixture, renderStackFailure } from "../fixtures/StackFixture.js";

const name = "gentle-heron-7";
const deploymentUrl = `https://${name}.eu-west-1.convex.cloud`;
const rawKey = `prod:${name}|private-key-for-tests`;
const secret = "private-value-for-tests";
const deployKey = Redacted.make(rawKey);
const deployment = { name, url: deploymentUrl };
const workingDirectory = import.meta.dirname;
const Update = Schema.fromJsonString(
  Schema.Struct({
    changes: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);
const mockEnvironment = (live: Map<string, string>, log: Array<string>) =>
  Effect.fn(function* (request: Request) {
    const path = new URL(request.url);
    expect(path.origin).toBe(deploymentUrl);
    expect(request.headers.get("Authorization")).toBe(`Convex ${rawKey}`);
    if (
      request.method === "POST" &&
      path.pathname === "/api/v1/update_environment_variables"
    ) {
      const { changes } = yield* Effect.promise(() => request.text()).pipe(
        Effect.flatMap(Schema.decodeEffect(Update)),
      );
      for (const change of changes) {
        if (change.value === null) {
          live.delete(change.name);
        } else {
          live.set(change.name, change.value);
        }
      }
      log.push("write");
      return new Response(null);
    }
    log.push(`${request.method} ${path.pathname}`);
    return new Response(null, { status: 404 });
  });

const hostedBackend = () => {
  const target = CodeStack.hostedTarget();
  const { deployKey: writer } = target.fake.issueKey(
    target.deployment.name,
    "backend",
    ["deployment:deploy", "deployment:env:write"],
  );
  return { ...target, deployKey: writer };
};

const readEnvironmentValues = (
  fake: ConvexFake.ConvexFake,
  deploymentName: string,
) => Rec.map(fake.env(deploymentName), Redacted.value);

const recordWrites = (fake: ConvexFake.ConvexFake, log: Array<string>) =>
  fake.on(
    "updateEnvironmentVariables",
    (proceed, _deploymentUrl, _deployKey, changes) =>
      proceed.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            for (const [variable, value] of Rec.toEntries(changes)) {
              log.push(
                value === null ? `unset ${variable}` : `write ${variable}`,
              );
            }
          }),
        ),
      ),
  );

const recordPush = (log: Array<string>) => (command: StandardCommand) =>
  Effect.sync(() => {
    log.push(command.args.includes("codegen") ? "prepare" : "deploy");
    return 0;
  });

it.effect(
  "refuses a reserved env name or an unresolved env map before evaluating any value or calling Convex",
  () =>
    Effect.gen(function* () {
      let evaluated = 0;
      const value = Output.fromEffect(
        Effect.sync(() => {
          evaluated++;
          return secret;
        }),
      );
      const log: Array<string> = [];
      const fixture = stackFixture({ fetch: mockEnvironment(new Map(), log) });
      const reserved = yield* renderStackFailure(
        fixture.plan(
          Confect.Backend("Notes", {
            deployment,
            deployKey,
            cwd: workingDirectory,
            env: { READY: value, SERVICE__TOKEN: value },
          }),
        ),
      );
      expect(reserved).toContain("ReservedEnvironmentVariableName");
      expect(reserved).toContain("SERVICE__TOKEN");
      expect(reserved).not.toContain(secret);
      const unresolved = yield* renderStackFailure(
        fixture.plan(
          Confect.Backend("Notes", {
            deployment,
            deployKey,
            cwd: workingDirectory,
            env: Output.fromEffect(
              Effect.sync(() => {
                evaluated++;
                return { READY: "private" };
              }),
            ) as never,
          }),
        ),
      );
      expect(unresolved).toContain("UnresolvedEnvironmentVariableNames");
      expect(evaluated).toBe(0);
      expect(log).toEqual([]);
    }),
);

it.effect(
  "creates or overwrites every env name on every deploy without reading any, then pushes, with a key limited to deploy and env:write",
  () =>
    Effect.gen(function* () {
      const { fake, deployment: target, deployKey: writer } = hostedBackend();
      fake.setEnv(target.name, "ORIGIN", "old");
      fake.setEnv(target.name, "UNRELATED", "kept");
      fake.on("listEnvironmentVariables", () =>
        Effect.fail(ConvexFake.httpError(403)),
      );
      const log: Array<string> = [];
      recordWrites(fake, log);
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: { value: secret },
        run: recordPush(log),
      });
      const declared = Confect.Backend("Notes", {
        deployment: target,
        deployKey: writer,
        cwd: workingDirectory,
        env: {
          ORIGIN: "https://example.com",
          TOKEN: Redacted.make(secret),
          CONFIGURED: Config.Redacted("value"),
        },
      }).pipe(Effect.map((backend) => Rec.keys(backend.environment)));
      const plan = yield* fixture.plan(declared);
      expect(new Set(Rec.keys(plan.resources))).toEqual(
        new Set([
          "Notes/Code",
          "Notes/Environment/ORIGIN",
          "Notes/Environment/TOKEN",
          "Notes/Environment/CONFIGURED",
        ]),
      );
      const written = new Set([
        "write ORIGIN",
        "write TOKEN",
        "write CONFIGURED",
      ]);
      for (const round of [0, 1]) {
        const names = yield* fixture.deploy(declared);
        expect(names).toEqual(["ORIGIN", "TOKEN", "CONFIGURED"]);
        const entries = log.slice(round * 5, round * 5 + 5);
        expect(new Set(entries.slice(0, 3))).toEqual(written);
        expect(entries.slice(3)).toEqual(["prepare", "deploy"]);
      }
      expect(readEnvironmentValues(fake, target.name)).toEqual({
        ORIGIN: "https://example.com",
        TOKEN: secret,
        CONFIGURED: secret,
        UNRELATED: "kept",
      });
      expect(fake.calls).not.toContain("listEnvironmentVariables");
      const drift = yield* fixture.drift;
      expect(
        Array.filter(
          Rec.values(drift.resources),
          (plannedResource) => plannedResource.action !== "skipped",
        ),
      ).toEqual([]);
    }),
);

it.effect(
  "pushes only after every env write succeeds, so one failed write stops the push",
  () =>
    Effect.gen(function* () {
      const { fake, deployment: target, deployKey: writer } = hostedBackend();
      const log: Array<string> = [];
      let refuse = true;
      fake.on(
        "updateEnvironmentVariables",
        (proceed, _deploymentUrl, _deployKey, changes) =>
          Effect.suspend(() => {
            if (refuse && Rec.has(changes, "SECOND")) {
              return Effect.fail(ConvexFake.httpError(400));
            }
            return proceed.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  log.push(
                    ...Array.map(
                      Rec.keys(changes),
                      (variableName) => `write ${variableName}`,
                    ),
                  );
                }),
              ),
            );
          }),
      );
      const fixture = stackFixture({ fetch: fake.fetch, run: recordPush(log) });
      const declared = Confect.Backend("Notes", {
        deployment: target,
        deployKey: writer,
        cwd: workingDirectory,
        env: { FIRST: "1", SECOND: "2", THIRD: "3" },
      }).pipe(Effect.asVoid);
      const plan = yield* fixture.plan(declared);
      for (const variable of ["FIRST", "SECOND", "THIRD"]) {
        expect(
          plan.resources[`Notes/Environment/${variable}`].downstream,
        ).toEqual(["Notes/Code"]);
      }
      const failed = yield* renderStackFailure(fixture.deploy(declared));
      expect(failed).toContain("BadRequest");
      expect(new Set(log)).toEqual(new Set(["write FIRST", "write THIRD"]));
      refuse = false;
      yield* fixture.deploy(declared);
      expect(new Set(log.slice(2, 5))).toEqual(
        new Set(["write FIRST", "write SECOND", "write THIRD"]),
      );
      expect(log.slice(5)).toEqual(["prepare", "deploy"]);
    }),
);

it.effect(
  "retains a name removed from env by default and unsets it after the push under RemovalPolicy.destroy, leaving the other names",
  () =>
    Effect.gen(function* () {
      const { fake, deployment: target, deployKey: writer } = hostedBackend();
      fake.setEnv(target.name, "UNRELATED", "kept");
      const log: Array<string> = [];
      recordWrites(fake, log);
      const fixture = stackFixture({ fetch: fake.fetch, run: recordPush(log) });
      const backend = (backendEnv: NonNullable<Confect.BackendProps["env"]>) =>
        Confect.Backend("Notes", {
          deployment: target,
          deployKey: writer,
          cwd: workingDirectory,
          env: backendEnv,
        }).pipe(Effect.asVoid);
      yield* fixture.deploy(backend({ KEPT: "a", RETAINED: "b" }));
      yield* fixture.deploy(backend({ KEPT: "a" }));
      expect(readEnvironmentValues(fake, target.name)).toEqual({
        UNRELATED: "kept",
        KEPT: "a",
        RETAINED: "b",
      });
      yield* fixture.deploy(
        backend({ KEPT: "a", UNSET: "c" }).pipe(RemovalPolicy.destroy()),
      );
      log.length = 0;
      yield* fixture.deploy(backend({ KEPT: "a" }));
      expect(log).toEqual(["write KEPT", "prepare", "deploy", "unset UNSET"]);
      expect(readEnvironmentValues(fake, target.name)).toEqual({
        UNRELATED: "kept",
        KEPT: "a",
        RETAINED: "b",
      });
    }),
);

it.effect(
  "writes env to a deployment that Convex deleted and the stack recreated, then pushes there",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const origins: Array<string> = [];
      fake.on("getCanonicalUrls", (proceed, origin) =>
        Effect.sync(() => origins.push(origin)).pipe(Effect.andThen(proceed)),
      );
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: recordPush(log),
      });
      const declared = Effect.gen(function* () {
        const declaredProject = yield* Convex.Project("Project", {
          teamId: TeamId.TeamId.make(5),
          name: "Notes",
        });
        const declaredDeployment = yield* Convex.Deployment("Deployment", {
          projectId: declaredProject.projectId,
          type: "prod",
          reference: "notes",
        });
        const declaredDeployKey = yield* Convex.DeployKey("Key", {
          deployment: declaredDeployment,
          name: "ci",
          allowedActions: ["deployment:deploy", "deployment:env:write"],
        });
        const backend = yield* Confect.Backend("Backend", {
          deployment: {
            name: declaredDeployment.name,
            url: declaredDeployment.url,
          },
          deployKey: declaredDeployKey.deployKey,
          cwd: workingDirectory,
          env: { ORIGIN: "https://example.com" },
        });
        return backend.url;
      });
      yield* fixture.deploy(declared);
      const [original] = fake.deployments();
      fake.deleteDeployment(original.name);
      const pushedTo = yield* fixture.deploy(declared);
      const [recreated] = fake.deployments();
      expect(recreated.name).not.toBe(original.name);
      expect(pushedTo).toBe(`https://${recreated.name}.convex.cloud`);
      expect(readEnvironmentValues(fake, recreated.name)).toEqual({
        ORIGIN: "https://example.com",
      });
      expect(origins).toEqual([
        `https://${original.name}.convex.cloud`,
        pushedTo,
      ]);
      expect(log).toEqual(["prepare", "deploy", "prepare", "deploy"]);
    }),
);

it.effect(
  "returns the canonical URLs, which follow a custom-domain override, while url stays the Convex cloud origin",
  () =>
    Effect.gen(function* () {
      const target = CodeStack.hostedTarget();
      const fixture = stackFixture({
        fetch: target.fake.fetch,
        run: () => Effect.succeed(0),
      });
      const declared = Confect.Backend("Notes", {
        deployment: target.deployment,
        deployKey: target.deployKey,
        cwd: workingDirectory,
      }).pipe(
        Effect.map((backend) => [
          backend.url,
          backend.convexCloudUrl,
          backend.convexSiteUrl,
        ]),
      );
      const defaults = yield* fixture.deploy(declared);
      expect(defaults).toEqual([
        target.deployment.url,
        target.deployment.url,
        `https://${target.deployment.name}.convex.site`,
      ]);
      target.fake.on("getCanonicalUrls", (proceed) =>
        proceed.pipe(
          Effect.as({
            convexCloudUrl: "https://api.example.com",
            convexSiteUrl: "https://hooks.example.com",
          }),
        ),
      );
      const overridden = yield* fixture.deploy(declared);
      expect(overridden).toEqual([
        target.deployment.url,
        "https://api.example.com",
        "https://hooks.example.com",
      ]);
    }),
);

it.effect(
  "never reads write-only values, skips drift, retains by default, and unsets on explicit destroy",
  () =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      const live = new Map([["__redacted__", "old"]]);
      const fixture = stackFixture({ fetch: mockEnvironment(live, log) });
      const stack = Convex.EnvironmentVariable("Write", {
        deployment,
        deployKey,
        name: "__redacted__",
        value: Redacted.make(secret),
      }).pipe(Effect.asVoid);
      yield* fixture.plan(stack);
      expect(log).toEqual([]);
      yield* fixture.deploy(stack);
      yield* fixture.deploy(stack);
      expect(live.get("__redacted__")).toBe(secret);
      const drift = yield* fixture.drift;
      expect(drift.resources.Write.action).toBe("skipped");
      yield* fixture.deploy(Effect.void);
      expect(log).toEqual(["write", "write"]);
      yield* fixture.deploy(stack.pipe(RemovalPolicy.destroy()));
      yield* fixture.deploy(Effect.void);
      expect(log).toEqual(["write", "write", "write", "write"]);
      expect(live.has("__redacted__")).toBe(false);
    }),
);

it.effect(
  "stops after a failed prepare phase, with no private diagnostics",
  () =>
    Effect.gen(function* () {
      const commands: globalThis.Array<string | Redacted.Redacted<string>> = [];
      const fixture = stackFixture({
        run: (command) =>
          Effect.sync(() => {
            commands.push(...command.args);
            return 51;
          }),
      });
      const exit = yield* Effect.exit(
        fixture.deploy(
          Confect.Backend("Code", {
            deployment,
            deployKey,
            cwd: workingDirectory,
          }).pipe(Effect.asVoid),
        ),
      );
      expect(commands).toContain("codegen");
      expect(commands).not.toContain("deploy");
      expect(commands).not.toContain(rawKey);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const diagnostic = Cause.pretty(exit.cause);
        expect(diagnostic).toContain("prepare");
        expect(diagnostic).toContain("51");
        expect(diagnostic).not.toContain(rawKey);
      }
    }),
);

it.effect(
  "keeps each backend's push in its own namespace, runs its workspace's Confect codegen first, and declares no variables for an empty or omitted env",
  () =>
    Effect.gen(function* () {
      const first = yield* CodeStack.workspace;
      const second = yield* CodeStack.workspace;
      const target = CodeStack.hostedTarget();
      const runs: Array<ReadonlyArray<unknown>> = [];
      const fixture = stackFixture({
        fetch: target.fake.fetch,
        config: target.fake.config,
        run: (command) =>
          Effect.sync(() => {
            runs.push([command.options.cwd, ...command.args.slice(0, 2)]);
            return 0;
          }),
      });
      const backends = Effect.gen(function* () {
        const firstBackend = yield* Confect.Backend("First", {
          deployment: target.deployment,
          deployKey: target.deployKey,
          cwd: first.cwd,
        });
        const secondBackend = yield* Confect.Backend("Second", {
          deployment: target.deployment,
          deployKey: target.deployKey,
          cwd: second.cwd,
          env: {},
        });
        expect([firstBackend.environment, secondBackend.environment]).toEqual([
          {},
          {},
        ]);
        return [
          firstBackend.name,
          firstBackend.url,
          secondBackend.name,
          secondBackend.url,
        ];
      });
      const plan = yield* fixture.plan(backends);
      expect(new Set(Rec.keys(plan.resources))).toEqual(
        new Set(["First/Code", "Second/Code"]),
      );
      const outputs = yield* fixture.deploy(backends);
      expect(outputs).toEqual([
        target.deployment.name,
        target.deployment.url,
        target.deployment.name,
        target.deployment.url,
      ]);
      for (const workspace of [first, second]) {
        expect(
          Array.filter(
            runs,
            ([commandDirectory]) => commandDirectory === workspace.cwd,
          ),
        ).toEqual([
          [workspace.cwd, workspace.scripts.confect, "codegen"],
          [workspace.cwd, workspace.scripts.convex, "deploy"],
        ]);
      }
      expect(runs).toHaveLength(4);
      expect(target.fake.calls).not.toContain("updateEnvironmentVariables");
    }),
);
