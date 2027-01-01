import { env } from "node:process";
import { Assert, Test } from "effect/testing";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ConvexConfigProvider from "@confect/server/ConvexConfigProvider";

const setEnv = (key: string, value: string | undefined) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = env[key];
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        if (original === undefined) {
          delete env[key];
        } else {
          env[key] = original;
        }
      }),
  );

export default Test.root("ConvexConfigProvider")(function* () {
  yield* Test.suite({
    label: "ConvexConfigProvider",
    layer: ConvexConfigProvider.layer,
  })(function* () {
    yield* Test.test("resolves an environment variable by exact key")(
      function* () {
        yield* setEnv("CONFECT_TEST_PRESENT", "value");
        const value = yield* Config.String("CONFECT_TEST_PRESENT");
        Assert.strictEquals(value, "value");
      },
    );

    yield* Test.test("joins path segments with underscores")(function* () {
      yield* setEnv("CONFECT_TEST_NESTED", "value");
      const value = yield* Config.String("NESTED").pipe(
        Config.nested("CONFECT_TEST"),
      );
      Assert.strictEquals(value, "value");
    });

    yield* Test.test(
      "treats an empty string as missing, recoverable with a default",
    )(function* () {
      yield* setEnv("CONFECT_TEST_EMPTY", "");
      const option = yield* Config.option(Config.String("CONFECT_TEST_EMPTY"));
      Assert.strictEquals(Option.isNone(option), true);

      const value = yield* Config.String("CONFECT_TEST_EMPTY").pipe(
        Config.withDefault("fallback"),
      );
      Assert.strictEquals(value, "fallback");
    });

    yield* Test.test("treats an unset variable as missing")(function* () {
      yield* setEnv("CONFECT_TEST_UNSET", undefined);
      const option = yield* Config.option(Config.String("CONFECT_TEST_UNSET"));
      Assert.strictEquals(Option.isNone(option), true);
    });
  });
});
