import { Bindings } from "@confect/alchemy";
import * as Functions from "@confect/alchemy/Functions";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import type { Provider } from "alchemy/Provider";
import type { Random } from "alchemy/Random";
import { RuntimeContext, unpackEnvValue } from "alchemy/RuntimeContext";
import type { Self } from "alchemy/Self";
import { Stack } from "alchemy/Stack";
import { InMemoryService, State } from "alchemy/State";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import type { BackendProps } from "../src/Backend";
import { Providers } from "../src/Providers";
import * as RuntimeMarker from "./RuntimeMarker";

class Signer extends Context.Service<Signer, { readonly key: string }>()(
  "@confect/alchemy/test/Functions.test/Signer",
) {}

class Cache extends Context.Service<Cache, { readonly name: string }>()(
  "@confect/alchemy/test/Functions.test/Cache",
) {}

const signer = Bindings.make(
  "Signer",
  Layer.effect(
    Signer,
    Effect.succeed({ key: "key" }) as Effect.Effect<
      { readonly key: string },
      never,
      Provider<Random> | RuntimeContext | Self
    >,
  ),
);
const cache = Bindings.make("Cache", Layer.succeed(Cache, { name: "cache" }));

const unpacked = (value: unknown) => {
  const revealed = Redacted.isRedacted(value)
    ? Redacted.value(value)
    : undefined;
  return unpackEnvValue(Predicate.isString(revealed) ? revealed : undefined);
};

describe("make", () => {
  it("records the names of the bindings it declares", () => {
    const AppFunctions = Functions.make(signer, cache);
    expect(AppFunctions.bindingNames).toEqual(["Signer", "Cache"]);
    expectTypeOf(AppFunctions).toEqualTypeOf<
      Functions.Functions<"Signer" | "Cache", Provider<Random>>
    >();
    expectTypeOf(Functions.make()).toEqualTypeOf<
      Functions.Functions<never, never>
    >();
  });

  it("rejects bindings whose constructors fail with anything but a configuration error", () => {
    const failing = Bindings.make(
      "Failing",
      Layer.effect(Cache, Effect.fail("unreachable" as const)),
    );
    // @ts-expect-error Alchemy accepts only `ConfigError` from a constructor at deploy.
    const rejected = Functions.make(failing);
    expect(rejected.bindingNames).toEqual(["Failing"]);
  });
});

// A binding in Alchemy's shape: at deploy it records a value under a key, and
// reads its configuration from the deploying machine.
const outbox = Bindings.make(
  "Outbox",
  Layer.effect(
    Cache,
    Effect.gen(function* () {
      const runtimeContext = yield* RuntimeContext;
      yield* runtimeContext.set(
        "OUTBOX_QUEUE_URL",
        Output.literal("https://queue.example"),
      );
      const region = yield* Config.String("OUTBOX_REGION");
      const endpoint = yield* Config.String("OUTBOX_ENDPOINT");
      return { name: `${region} ${endpoint}` };
    }),
  ),
);

describe("the functions resource", () => {
  const OutboxFunctions = Functions.make(outbox);
  const target = {
    selfHostedUrl: "http://127.0.0.1:3210",
    adminKey: Redacted.make("convex-self-hosted|private"),
  };

  // Stands in for the stack that declares the functions, and returns what the
  // declaration left in it: the properties of each resource by its path.
  const declaring = (
    props: Functions.Props,
    config: Readonly<Record<string, string>> = {
      OUTBOX_REGION: "eu-west-1",
      OUTBOX_ENDPOINT: "https://outbox.example",
    },
  ) =>
    Effect.gen(function* () {
      const stack = {
        name: "notes",
        stage: "production",
        resources: {},
        bindings: {},
        actions: {},
      } satisfies Stack["Service"];
      const exit = yield* Effect.exit(
        OutboxFunctions("Functions", props).pipe(
          Effect.provideService(Stack, stack),
          Effect.provideService(Providers, {
            kind: "ProviderCollection",
            providers: {},
            get: () => undefined,
          }),
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown(config),
          ),
        ),
      );
      const declared: Record<string, { readonly Props: unknown }> =
        stack.resources;
      return {
        defect: Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
        code: declared["Functions/Code"]?.Props,
        environment:
          declared["Functions/Code"] === undefined
            ? {}
            : yield* Output.evaluate(
                declared["Functions/Code"].Props as Output.Output<
                  {
                    readonly env: Readonly<
                      Record<string, string | Redacted.Redacted<string>>
                    >;
                  },
                  never
                >,
                {},
              ).pipe(
                Effect.map((resolved) => resolved.env),
                Effect.orDie,
                Effect.provideService(State, InMemoryService()),
              ),
      };
    });

  it.effect(
    "sets on the deployment what the bindings record, what their constructors read from Config, and the stack's own env",
    () =>
      Effect.gen(function* () {
        const { defect, environment } = yield* declaring({
          ...target,
          env: { SERVICE_TOKEN: Redacted.make("token"), MODE: "live" },
        });
        expect(defect).toBeUndefined();
        expect(Array.sort(Record.keys(environment), Order.String)).toEqual([
          "ALCHEMY_STACK_NAME",
          "ALCHEMY_STAGE",
          "CONFECT_ALCHEMY_DECLARED_BINDINGS",
          "CONFECT_ALCHEMY_HOST_LOGICAL_ID",
          "MODE",
          "OUTBOX_ENDPOINT",
          "OUTBOX_QUEUE_URL",
          "OUTBOX_REGION",
          "SERVICE_TOKEN",
        ]);
        expect(environment).toMatchObject({
          ALCHEMY_STACK_NAME: "notes",
          ALCHEMY_STAGE: "production",
          CONFECT_ALCHEMY_DECLARED_BINDINGS: '["Outbox"]',
          CONFECT_ALCHEMY_HOST_LOGICAL_ID: "Functions",
          MODE: "live",
          OUTBOX_QUEUE_URL: "https://queue.example",
          SERVICE_TOKEN: Redacted.make("token"),
        });
        expect(unpacked(environment["OUTBOX_REGION"])).toEqual(
          Redacted.make("eu-west-1"),
        );
        expect(unpacked(environment["OUTBOX_ENDPOINT"])).toEqual(
          Redacted.make("https://outbox.example"),
        );
      }),
  );

  it.effect(
    "lets env replace a value a constructor read from Config, and refuses an env name the bindings record themselves",
    () =>
      Effect.gen(function* () {
        const replaced = yield* declaring({
          ...target,
          env: { OUTBOX_REGION: "us-east-1" },
        });
        expect(replaced.defect).toBeUndefined();
        expect(replaced.environment["OUTBOX_REGION"]).toBe("us-east-1");
        for (const variableName of [
          "OUTBOX_QUEUE_URL",
          "ALCHEMY_STAGE",
          "CONFECT_ALCHEMY_DECLARED_BINDINGS",
        ]) {
          const refused = yield* declaring({
            ...target,
            env: { [variableName]: "mine" },
          });
          expect(
            Functions.BoundEnvironmentVariableError.is(refused.defect),
          ).toBe(true);
          expect(refused.defect).toMatchObject({
            _tag: "BoundEnvironmentVariableError",
            variableName,
            message: expect.stringContaining(variableName),
          });
          expect(refused.code).toBeUndefined();
          expect(refused.environment).toEqual({});
        }
      }),
  );

  it.effect(
    "has the push type-check after codegen, by Convex's strict check or by the given command, and never without a check",
    () =>
      Effect.gen(function* () {
        const strict = yield* declaring({ ...target, cwd: "apps/backend" });
        expect(strict.code).toMatchObject({
          cwd: "apps/backend",
          prepare: { command: "confect", args: ["codegen"] },
          typeCheck: "enable",
        });
        const custom = yield* declaring({
          ...target,
          typeCheckCommand: "pnpm exec tsgo --noEmit -p convex",
        });
        expect(custom.code).toMatchObject({
          prepare: { command: "confect", args: ["codegen"] },
          typeCheck: { command: "pnpm exec tsgo --noEmit -p convex" },
        });
        expect(custom.code).not.toHaveProperty("typeCheckCommand");
        expectTypeOf<Functions.Props>().not.toHaveProperty("typeCheck");
        expectTypeOf({
          ...target,
          typeCheckCommand: "pnpm exec tsgo",
        }).toExtend<Functions.Props>();
        expectTypeOf<BackendProps>().toHaveProperty("typeCheck");
      }),
  );

  it.effect(
    "dies with the configuration error of a binding's constructor, declaring nothing",
    () =>
      Effect.gen(function* () {
        const missing = yield* declaring(target, {});
        expect(missing.defect).toMatchObject({ _tag: "ConfigError" });
        expect(missing.code).toBeUndefined();
        expect(missing.environment).toEqual({});
      }),
  );

  it.effect(
    "recognizes its errors by their runtime markers across module copies",
    () =>
      Effect.gen(function* () {
        const copy = yield* RuntimeMarker.reimport(
          () => import("../src/Functions"),
        );
        yield* RuntimeMarker.verify({
          original: Functions.BoundEnvironmentVariableError,
          copy: copy.BoundEnvironmentVariableError,
          typeId: "~@confect/alchemy/Functions/BoundEnvironmentVariableError",
          fields: { variableName: "ALCHEMY_STAGE" },
          wire: {
            _tag: "BoundEnvironmentVariableError",
            variableName: "ALCHEMY_STAGE",
          },
        });
        expect(
          Functions.TypeCheckFailedError.is(
            copy.TypeCheckFailedError.make({ cwd: "." }),
          ),
        ).toBe(true);
      }),
  );
});
