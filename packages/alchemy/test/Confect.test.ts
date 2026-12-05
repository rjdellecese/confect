import { Confect } from "@confect/alchemy";
import type { Backend } from "@confect/alchemy/Confect";
import type { BackendProps } from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as BackendModule from "../src/Backend";
import { Providers } from "../src/Providers";
import * as RuntimeMarker from "./RuntimeMarker";
import * as CodeStack from "./fixtures/CodeStack";
import * as Offline from "./fixtures/Offline";
import { renderStackFailure, stackFixture } from "./fixtures/StackFixture";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";

type CloudBackendProps = Extract<BackendProps, { readonly deployKey: unknown }>;
type SelfHostedBackendProps = Extract<
  BackendProps,
  { readonly adminKey: unknown }
>;

const deployment = {
  name: "gentle-heron-7",
  url: "https://gentle-heron-7.eu-west-1.convex.cloud",
};
const rawKey = `prod:${deployment.name}|private-key-for-tests`;
const secret = "private-value-for-tests";

it("accepts the documented plan-time inputs without accepting arbitrary effects as nested props", () => {
  expectTypeOf<CloudBackendProps["deployment"]["name"]>().toEqualTypeOf<
    string | Config.Config<string> | Output.Output<string, unknown>
  >();
  expectTypeOf<Effect.Effect<string>>().not.toExtend<
    CloudBackendProps["deployment"]["name"]
  >();
  expectTypeOf<CloudBackendProps["deployKey"]>().toEqualTypeOf<
    | Redacted.Redacted<string>
    | Config.Config<Redacted.Redacted<string>>
    | Output.Output<Redacted.Redacted<string>, unknown>
  >();
  expectTypeOf<SelfHostedBackendProps["selfHostedUrl"]>().toEqualTypeOf<
    string | Config.Config<string> | Output.Output<string, unknown>
  >();
  expectTypeOf<SelfHostedBackendProps["adminKey"]>().toEqualTypeOf<
    | Redacted.Redacted<string>
    | Config.Config<Redacted.Redacted<string>>
    | Output.Output<Redacted.Redacted<string>, unknown>
  >();
  expectTypeOf({
    deployment,
    deployKey: Redacted.make(rawKey),
    adminKey: Redacted.make(rawKey),
  }).not.toExtend<BackendProps>();
  expectTypeOf({
    selfHostedUrl: "http://127.0.0.1:3210",
    deployKey: Redacted.make(rawKey),
  }).not.toExtend<BackendProps>();
  expectTypeOf<Effect.Success<ReturnType<typeof Backend>>>().toEqualTypeOf<{
    code: Convex.Code;
    environment: Record<string, Convex.EnvironmentVariable>;
    name: Output.Output<string | undefined, never>;
    url: Output.Output<string, never>;
    convexCloudUrl: Output.Output<string, never>;
    convexSiteUrl: Output.Output<string, never>;
  }>();
  expect([
    Convex.Project.Type,
    Convex.Deployment.Type,
    Convex.DeployKey.Type,
    Convex.Code.Type,
    Convex.EnvironmentVariable.Type,
  ]).toEqual([
    "Convex.Project",
    "Convex.Deployment",
    "Convex.DeployKey",
    "Convex.Code",
    "Convex.EnvironmentVariable",
  ]);
});

it("accepts plan-time environment values without accepting arbitrary effects", () => {
  type EnvironmentValue = NonNullable<BackendProps["env"]>[string];
  expectTypeOf<Effect.Effect<string>>().not.toExtend<EnvironmentValue>();
  expectTypeOf<Config.Config<string>>().toExtend<EnvironmentValue>();
  expectTypeOf<
    Config.Config<Redacted.Redacted<string>>
  >().toExtend<EnvironmentValue>();
  expectTypeOf<Output.Output<string, unknown>>().toExtend<EnvironmentValue>();
  expectTypeOf<
    Output.Output<Redacted.Redacted<string>, unknown>
  >().toExtend<EnvironmentValue>();
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/Backend"),
      );
      yield* RuntimeMarker.verify({
        original: BackendModule.ReservedEnvironmentVariableName,
        copy: copy.ReservedEnvironmentVariableName,
        typeId: "~@confect/alchemy/Backend/ReservedEnvironmentVariableName",
        fields: { variableName: "__proto__" },
        wire: {
          _tag: "ReservedEnvironmentVariableName",
          variableName: "__proto__",
        },
      });
      yield* RuntimeMarker.verify({
        original: BackendModule.UnresolvedEnvironmentVariableNames,
        copy: copy.UnresolvedEnvironmentVariableNames,
        typeId: "~@confect/alchemy/Backend/UnresolvedEnvironmentVariableNames",
        fields: {},
        wire: { _tag: "UnresolvedEnvironmentVariableNames" },
      });
    }),
);

const declaring = <A, E>(declaration: Effect.Effect<A, E, Providers>) =>
  declaration.pipe(
    Effect.catchDefect(Effect.succeed),
    Effect.provideService(Stack, {
      name: "test",
      stage: "test",
      resources: {},
      bindings: {},
      actions: {},
    }),
    Effect.provideService(Providers, {
      kind: "ProviderCollection",
      providers: {},
      get: () => undefined,
    }),
  );

it.effect(
  "refuses env names that contain __ or / and an env map that Alchemy would resolve later",
  () =>
    Effect.gen(function* () {
      const backendProps = {
        deployment: {
          name: "happy-animal-123",
          url: "https://happy-animal-123.convex.cloud",
        },
        deployKey: Redacted.make("prod:happy-animal-123|key"),
      };
      for (const variableName of [
        "__proto__",
        "__redacted__",
        "__date__",
        "__bytes__",
        "_A__B",
        "A/B",
      ]) {
        const refused = yield* declaring(
          BackendModule.Backend("Notes", {
            ...backendProps,
            env: { READY: "next", [variableName]: "value" },
          }),
        );
        expect(refused).toMatchObject({
          _tag: "ReservedEnvironmentVariableName",
          variableName,
        });
      }
      const unresolved = yield* declaring(
        BackendModule.Backend("Notes", {
          ...backendProps,
          env: Output.fromEffect(Effect.succeed({ READY: "value" })) as never,
        }),
      );
      expect(
        BackendModule.UnresolvedEnvironmentVariableNames.is(unresolved),
      ).toBe(true);
    }),
);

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
      const offline = Offline.make();
      const fixture = stackFixture({ httpClient: offline.layer });
      const reserved = yield* renderStackFailure(
        fixture.plan(
          Confect.Backend("Notes", {
            deployment,
            deployKey: Redacted.make(rawKey),
            cwd: import.meta.dirname,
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
            selfHostedUrl: "http://127.0.0.1:3210",
            adminKey: Redacted.make(rawKey),
            cwd: import.meta.dirname,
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
      expect(offline.requests).toEqual([]);
    }),
);

it.effect(
  "refuses a backend whose deployment name and URL disagree before touching its environment or running a command",
  () =>
    Effect.gen(function* () {
      let runs = 0;
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: () => Effect.sync(() => ++runs),
      });
      const refused = yield* renderStackFailure(
        fixture.deploy(
          Confect.Backend("Backend", {
            deployment: { name: "other-target-12", url: deployment.url },
            deployKey: Redacted.make(rawKey),
            cwd: import.meta.dirname,
            env: { ORIGIN: "managed" },
          }).pipe(Effect.asVoid),
        ),
      );
      expect(refused).toContain("InvalidTarget");
      expect(refused).not.toContain(rawKey);
      expect(offline.requests).toEqual([]);
      expect(runs).toBe(0);
    }),
);

it.live("stops after a failed prepare phase, with no private diagnostics", () =>
  Effect.gen(function* () {
    const services = yield* Layer.build(NodeServices.layer);
    const spawner = Context.get(services, ChildProcessSpawner);
    const fileSystem = Context.get(services, FileSystem);
    const workspace = yield* CodeStack.workspace;
    yield* fileSystem.writeFileString(
      workspace.scripts.confect,
      "process.exit(51);\n",
    );
    for (const target of [
      { deployment, deployKey: Redacted.make(rawKey) },
      {
        selfHostedUrl: "http://127.0.0.1:3210",
        adminKey: Redacted.make(rawKey),
      },
    ]) {
      const commandArguments: Array<string | Redacted.Redacted<string>> = [];
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: (command) =>
          Effect.sync(() => commandArguments.push(...command.args)).pipe(
            Effect.andThen(spawner.exitCode(command)),
          ),
      });
      const diagnostic = yield* renderStackFailure(
        fixture.deploy(
          Confect.Backend("Code", { ...target, cwd: workspace.cwd }).pipe(
            Effect.asVoid,
          ),
        ),
      );
      expect(commandArguments).toEqual([workspace.scripts.confect, "codegen"]);
      expect(
        Array.some(
          commandArguments,
          (argument) =>
            typeof argument === "string" && String.includes(rawKey)(argument),
        ),
      ).toBe(false);
      expect(diagnostic).toContain(
        "The prepare command exited with status 51.",
      );
      expect(diagnostic).not.toContain(rawKey);
      expect(offline.requests).toEqual([]);
    }
  }),
);
