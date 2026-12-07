import { Bindings } from "@confect/alchemy";
import * as Functions from "@confect/alchemy/Functions";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { Provider } from "alchemy/Provider";
import type { Random } from "alchemy/Random";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import type { Self } from "alchemy/Self";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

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

describe("make", () => {
  it("records the names of the bindings it declares", () => {
    const AppFunctions = Functions.make(signer, cache);
    expect(AppFunctions.bindingNames).toEqual(["Signer", "Cache"]);
    expectTypeOf(AppFunctions).toEqualTypeOf<
      Functions.Functions<"Signer" | "Cache">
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
