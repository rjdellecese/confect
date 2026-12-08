import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import {
  packEnvValue,
  RuntimeContext,
  unpackEnvValue,
} from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import { Stack } from "alchemy/Stack";
import { InMemoryService, State } from "alchemy/State";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Host from "../../src/internal/host";
import * as Runtime from "../../src/internal/runtime";

afterEach(() => {
  globalThis.__ALCHEMY_RUNTIME__ = undefined;
});

const resolve = (recordedVariables: Host.Variables["bound"]) =>
  Effect.forEach(
    Record.toEntries(recordedVariables),
    ([name, variable]) =>
      Effect.map(
        Output.evaluate(
          variable as Output.Output<string | Redacted.Redacted<string>, never>,
          {},
        ),
        (value) => [name, value] as const,
      ),
    { concurrency: 1 },
  ).pipe(
    Effect.map(Record.fromEntries),
    Effect.provideService(State, InMemoryService()),
  );

// Stands in for the stack that declares the functions: its name and stage,
// and the configuration of the machine that deploys it.
const recorded = (
  declarations: Layer.Layer<never, Config.ConfigError, RuntimeContext | Self>,
  config: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const variables = yield* Host.record("Functions", declarations);
    return {
      bound: yield* resolve(variables.bound),
      configured: yield* resolve(variables.configured),
    };
  }).pipe(
    Effect.provideService(Stack, {
      name: "notes",
      stage: "production",
      resources: {},
      bindings: {},
      actions: {},
    }),
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown(config),
    ),
  );

describe("record", () => {
  it.effect(
    "records the stack's name and stage under the names the runtime layer reads",
    () =>
      Effect.gen(function* () {
        const variables = yield* recorded(Layer.empty);
        expect(variables).toEqual({
          bound: { ALCHEMY_STACK_NAME: "notes", ALCHEMY_STAGE: "production" },
          configured: {},
        });
        expect(Runtime.stackNameVariable).toBe("ALCHEMY_STACK_NAME");
        expect(Runtime.stageVariable).toBe("ALCHEMY_STAGE");
      }),
  );

  it.effect(
    "records what a binding sets, packed as Alchemy packs it and redacted when the value is",
    () =>
      Effect.gen(function* () {
        const bind = Effect.gen(function* () {
          const runtimeContext = yield* RuntimeContext;
          const key = yield* runtimeContext.set(
            "OUTBOX_QUEUE_URL",
            Output.literal("https://queue.example"),
          );
          expect(key).toBe("OUTBOX_QUEUE_URL");
          yield* runtimeContext.set("OUTBOX_RETRIES", Output.literal(3));
          yield* runtimeContext.set("OUTBOX_NAMES", Output.literal(["a", "b"]));
          yield* runtimeContext.set(
            "OUTBOX_TOKEN",
            Output.literal(Redacted.make("secret-token")),
          );
        });
        const variables = yield* bind.pipe(Layer.effectDiscard, recorded);
        expect(variables.bound).toMatchObject({
          OUTBOX_QUEUE_URL: "https://queue.example",
          OUTBOX_RETRIES: "3",
          OUTBOX_NAMES: '["a","b"]',
        });
        const token = variables.bound["OUTBOX_TOKEN"];
        expect(Redacted.isRedacted(token)).toBe(true);
        expect(Redacted.isRedacted(token) ? Redacted.value(token) : token).toBe(
          packEnvValue(Redacted.make("secret-token")),
        );
        expect(
          unpackEnvValue(
            Redacted.isRedacted(token) ? Redacted.value(token) : undefined,
          ),
        ).toEqual(Redacted.make("secret-token"));
        expect(variables.configured).toEqual({});
      }),
  );

  it.effect(
    "hosts the bindings as the functions resource, finds nothing recorded yet, and does not mark the process as a runtime",
    () =>
      Effect.gen(function* () {
        const seen: Array<unknown> = [];
        const inspect = Effect.gen(function* () {
          const runtimeContext = yield* RuntimeContext;
          const self = yield* Self;
          const stage = yield* runtimeContext.get("ALCHEMY_STAGE");
          seen.push(
            runtimeContext.Type,
            runtimeContext.id,
            self.Type,
            self.LogicalId,
            stage,
            globalThis.__ALCHEMY_RUNTIME__,
          );
        });
        yield* inspect.pipe(Layer.effectDiscard, recorded);
        expect(seen).toEqual([
          "Convex.Functions",
          "Functions",
          "Convex.Functions",
          "Functions",
          undefined,
          undefined,
        ]);
        expect(Runtime.hostType).toBe("Convex.Functions");
      }),
  );

  it.effect(
    "records every value a constructor reads from Config, redacted, under the name a deployed function reads",
    () =>
      Effect.gen(function* () {
        const read: Array<unknown> = [];
        const variables = yield* recorded(
          Layer.effectDiscard(
            Effect.gen(function* () {
              const serviceUrl = yield* Config.String("SERVICE_URL");
              const retries = yield* Config.Number("RETRIES");
              const endpoint = yield* Config.String("regional.endpoint");
              const missing = yield* Config.String("MISSING").pipe(
                Config.withDefault("fallback"),
              );
              read.push(serviceUrl, retries, endpoint, missing);
            }),
          ),
          {
            SERVICE_URL: "https://service.example",
            RETRIES: "3",
            "regional.endpoint": "https://eu.example",
            UNREAD: "unread",
          },
        );
        expect(read).toEqual([
          "https://service.example",
          3,
          "https://eu.example",
          "fallback",
        ]);
        expect(
          Array.sort(Record.keys(variables.configured), Order.String),
        ).toEqual(["RETRIES", "SERVICE_URL", "regional_endpoint"]);
        for (const [name, value] of [
          ["SERVICE_URL", "https://service.example"],
          ["RETRIES", "3"],
          ["regional_endpoint", "https://eu.example"],
        ] as const) {
          const variable = variables.configured[name];
          expect(Redacted.isRedacted(variable)).toBe(true);
          expect(
            unpackEnvValue(
              Redacted.isRedacted(variable)
                ? Redacted.value(variable)
                : undefined,
            ),
          ).toEqual(Redacted.make(value));
        }
        expect(Array.sort(Record.keys(variables.bound), Order.String)).toEqual([
          "ALCHEMY_STACK_NAME",
          "ALCHEMY_STAGE",
        ]);
      }),
  );

  it.effect("fails with the configuration error of a constructor", () =>
    Effect.gen(function* () {
      const error = yield* Config.String("REQUIRED").pipe(
        Layer.effectDiscard,
        recorded,
        Effect.flip,
      );
      expect(error._tag).toBe("ConfigError");
    }),
  );
});
