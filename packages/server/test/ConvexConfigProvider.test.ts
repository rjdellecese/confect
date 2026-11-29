import { afterEach, expect, layer } from "@effect/vitest";
import { vi } from "vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ConvexConfigProvider from "@confect/server/ConvexConfigProvider";

afterEach(() => vi.unstubAllEnvs());

layer(ConvexConfigProvider.layer)("ConvexConfigProvider", (it) => {
  it.effect("resolves an environment variable by exact key", () =>
    Effect.gen(function* () {
      vi.stubEnv("CONFECT_TEST_PRESENT", "value");
      const value = yield* Config.String("CONFECT_TEST_PRESENT");
      expect(value).toBe("value");
    }),
  );

  it.effect("joins path segments with underscores", () =>
    Effect.gen(function* () {
      vi.stubEnv("CONFECT_TEST_NESTED", "value");
      const value = yield* Config.String("NESTED").pipe(
        Config.nested("CONFECT_TEST"),
      );
      expect(value).toBe("value");
    }),
  );

  it.effect(
    "treats an empty string as missing, recoverable with a default",
    () =>
      Effect.gen(function* () {
        vi.stubEnv("CONFECT_TEST_EMPTY", "");
        const option = yield* Config.option(
          Config.String("CONFECT_TEST_EMPTY"),
        );
        expect(Option.isNone(option)).toBe(true);

        const value = yield* Config.String("CONFECT_TEST_EMPTY").pipe(
          Config.withDefault("fallback"),
        );
        expect(value).toBe("fallback");
      }),
  );

  it.effect("treats an unset variable as missing", () =>
    Effect.gen(function* () {
      vi.stubEnv("CONFECT_TEST_UNSET", undefined);
      const option = yield* Config.option(Config.String("CONFECT_TEST_UNSET"));
      expect(Option.isNone(option)).toBe(true);
    }),
  );
});
