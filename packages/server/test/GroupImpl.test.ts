import { FunctionSpec, GroupSpec } from "@confect/core";
import { Dependency, FunctionImpl, GroupImpl } from "@confect/server";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

class Greeter extends Context.Service<
  Greeter,
  { readonly greet: (name: string) => string }
>()("@confect/server/test/GroupImpl.test/Greeter") {}

class Punctuation extends Context.Service<
  Punctuation,
  { readonly mark: string }
>()("@confect/server/test/GroupImpl.test/Punctuation") {}

class Clock extends Context.Service<Clock, { readonly now: number }>()(
  "@confect/server/test/GroupImpl.test/Clock",
) {}

const GreeterLive = Layer.effect(
  Greeter,
  Effect.map(Effect.service(Punctuation), ({ mark }) => ({
    greet: (name: string) => `Hello, ${name}${mark}`,
  })),
);
const PunctuationLive = Layer.succeed(Punctuation, { mark: "!" });

const greet = FunctionSpec.publicQuery({
  name: "greet",
  args: () => ({ name: Schema.String }),
  returns: () => Schema.String,
});
const spec = GroupSpec.make().addFunction(greet);

const group = GroupImpl.make(spec).pipe(
  Layer.provide(
    FunctionImpl.make(spec, "greet", ({ name }) =>
      Effect.map(Effect.service(Greeter), (greeter) => greeter.greet(name)),
    ),
  ),
);

describe("forDependencies", () => {
  it("finalizes a group whose remaining services the root dependencies provide", () => {
    const RootGroupImpl =
      GroupImpl.forDependencies<Layer.Layer<Greeter | Punctuation>>();
    expectTypeOf(RootGroupImpl.finalize(group)).toEqualTypeOf<
      Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
    >();
    expect(Layer.isLayer(RootGroupImpl.finalize(group))).toBe(true);
  });

  it("finalizes a group whose dependency layer requires a root service", () => {
    const RootGroupImpl = GroupImpl.forDependencies<Layer.Layer<Punctuation>>();
    expectTypeOf(
      group.pipe(
        Layer.provide(Dependency.layer(GreeterLive)),
        RootGroupImpl.finalize,
      ),
    ).toEqualTypeOf<Layer.Layer<GroupImpl.GroupImpl<"Finalized">>>();
  });

  it("finalizes a group that provides a root service itself", () => {
    const RootGroupImpl =
      GroupImpl.forDependencies<Layer.Layer<Greeter | Punctuation>>();
    expectTypeOf(
      group.pipe(
        Layer.provide(Dependency.layer(GreeterLive)),
        Layer.provide(Dependency.layer(PunctuationLive)),
        RootGroupImpl.finalize,
      ),
    ).toEqualTypeOf<Layer.Layer<GroupImpl.GroupImpl<"Finalized">>>();
  });

  it("rejects a group that needs a service the root dependencies do not provide", () => {
    const RootGroupImpl = GroupImpl.forDependencies<Layer.Layer<Clock>>();
    // @ts-expect-error Neither a dependency layer nor the root dependencies provide Greeter.
    const rejected = RootGroupImpl.finalize(group);
    expect(Layer.isLayer(rejected)).toBe(true);
  });

  it("rejects a group with an outstanding implementation", () => {
    const RootGroupImpl = GroupImpl.forDependencies<Layer.Layer<Greeter>>();
    // @ts-expect-error The group's function has no implementation.
    const rejected = RootGroupImpl.finalize(GroupImpl.make(spec));
    expect(Layer.isLayer(rejected)).toBe(true);
  });

  it("rejects root dependencies that can fail or still require a service", () => {
    // @ts-expect-error Root dependencies must handle their own construction errors.
    GroupImpl.forDependencies<Layer.Layer<Greeter, "failed">>();
    // @ts-expect-error Root dependencies must provide everything they require.
    GroupImpl.forDependencies<typeof GreeterLive>();
  });

  it("accepts no more than plain finalize when the root dependencies provide nothing", () => {
    const RootGroupImpl = GroupImpl.forDependencies<Layer.Layer<never>>();
    expectTypeOf(RootGroupImpl.finalize).toEqualTypeOf<
      typeof GroupImpl.finalize
    >();
  });
});
