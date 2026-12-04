import type { Backend } from "@confect/alchemy/Confect";
import type { BackendProps } from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import * as BackendModule from "../src/Backend";
import { Providers } from "../src/Providers";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

it("accepts the documented plan-time inputs without accepting arbitrary effects as nested props", () => {
  expectTypeOf<BackendProps["deployment"]["name"]>().toEqualTypeOf<
    string | Config.Config<string> | Output.Output<string, unknown>
  >();
  expectTypeOf<Effect.Effect<string>>().not.toExtend<
    BackendProps["deployment"]["name"]
  >();
  expectTypeOf<BackendProps["deployKey"]>().toEqualTypeOf<
    | Redacted.Redacted<string>
    | Config.Config<Redacted.Redacted<string>>
    | Output.Output<Redacted.Redacted<string>, unknown>
  >();
  expectTypeOf<Effect.Success<ReturnType<typeof Backend>>>().toEqualTypeOf<{
    code: Convex.Code;
    environment: Record<string, Convex.EnvironmentVariable>;
    name: Output.Output<string, never>;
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
