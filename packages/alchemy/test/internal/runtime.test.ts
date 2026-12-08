import * as Runtime from "../../src/internal/runtime";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { packEnvValue, RuntimeContext } from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import { StackContext } from "alchemy/StackContext";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

afterEach(() => {
  vi.unstubAllEnvs();
  globalThis.__ALCHEMY_RUNTIME__ = undefined;
});

const built = Layer.build(Runtime.layer);

describe("layer", () => {
  it.effect(
    "provides the stack and stage the functions were deployed from",
    () =>
      Effect.gen(function* () {
        vi.stubEnv("ALCHEMY_STACK_NAME", "shop");
        vi.stubEnv("ALCHEMY_STAGE", "staging");
        const context = yield* built;
        expect(Context.get(context, Stage)).toBe("staging");
        expect(Context.get(context, StackContext)).toMatchObject({
          name: "shop",
          stage: "staging",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("reads a bound value the way Alchemy packed it at deploy", () =>
    Effect.gen(function* () {
      vi.stubEnv("QUEUE_URL", packEnvValue("https://queue.example"));
      vi.stubEnv("RETRIES", packEnvValue(3));
      vi.stubEnv("TOKEN", packEnvValue(Redacted.make("secret")));
      const context = yield* built;
      const runtimeContext = Context.get(context, RuntimeContext);
      expect(runtimeContext.Type).toBe("Convex.Functions");
      const queueUrl = yield* runtimeContext.get<string>("QUEUE_URL");
      const retries = yield* runtimeContext.get<number>("RETRIES");
      const token =
        yield* runtimeContext.get<Redacted.Redacted<string>>("TOKEN");
      const missing = yield* runtimeContext.get("MISSING");
      expect(queueUrl).toBe("https://queue.example");
      expect(retries).toBe(3);
      expect(token === undefined ? undefined : Redacted.value(token)).toBe(
        "secret",
      );
      expect(missing).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "serves Config from deployment variables, unwrapping redacted values",
    () =>
      Effect.gen(function* () {
        vi.stubEnv("GREETING", "Howdy");
        vi.stubEnv("API_KEY", packEnvValue(Redacted.make("secret")));
        vi.stubEnv("EMPTY", "");
        const read = Config.all({
          greeting: Config.String("GREETING"),
          apiKey: Config.String("API_KEY"),
          empty: Config.option(Config.String("EMPTY")),
        });
        const values = yield* read.pipe(
          Layer.effect(Values),
          Layer.provide(Runtime.layer),
          Layer.build,
        );
        expect(Context.get(values, Values)).toEqual({
          greeting: "Howdy",
          apiKey: "secret",
          empty: Option.none(),
        });
      }).pipe(Effect.scoped),
  );

  it.effect("names the host resource when the deployment recorded it", () =>
    Effect.gen(function* () {
      vi.stubEnv(Runtime.hostLogicalIdVariable, packEnvValue("Functions"));
      const context = yield* built;
      expect(Context.getOption(context, Self)).toEqual(
        Option.some({ Type: "Convex.Functions", LogicalId: "Functions" }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("provides no host resource when none was recorded", () =>
    Effect.gen(function* () {
      const context = yield* built;
      expect(Option.isNone(Context.getOption(context, Self))).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks the process as an Alchemy runtime only once it is built",
    () =>
      Effect.gen(function* () {
        expect(globalThis.__ALCHEMY_RUNTIME__).toBeUndefined();
        yield* built;
        expect(globalThis.__ALCHEMY_RUNTIME__).toBe(true);
      }).pipe(Effect.scoped),
  );
});

class Values extends Context.Service<
  Values,
  {
    readonly greeting: string;
    readonly apiKey: string;
    readonly empty: Option.Option<string>;
  }
>()("@confect/alchemy/test/internal/runtime.test/Values") {}
