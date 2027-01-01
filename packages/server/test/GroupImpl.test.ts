import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { FunctionSpec, GroupSpec } from "@confect/core";
import { Dependency, FunctionImpl, GroupImpl } from "@confect/server";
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

const GreeterLive = Punctuation.pipe(
  Effect.service,
  Effect.map(({ mark }) => ({
    greet: (name: string) => `Hello, ${name}${mark}`,
  })),
  Layer.effect(Greeter),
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
      Greeter.pipe(
        Effect.service,
        Effect.map((greeter) => greeter.greet(name)),
      ),
    ),
  ),
);

const args = () => ({ name: Schema.String });
const returns = () => Schema.String;
const handler = ({ name }: { readonly name: string }) => Effect.succeed(name);

export default Test.root("GroupImpl")(function* () {
  yield* Test.suite("builder")(function* () {
    yield* Test.fn(
      "finalizes a group whose remaining services the root dependencies provide",
    )(() => {
      const RootGroupImpl =
        GroupImpl.builder<Layer.Layer<Greeter | Punctuation>>();
      expectTypeOf(RootGroupImpl.finalize(group)).toEqualTypeOf<
        Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
      >();
      Assert.strictEquals(Layer.isLayer(RootGroupImpl.finalize(group)), true);
    });

    yield* Test.fn(
      "finalizes a group whose dependency layer requires a root service",
    )(() => {
      const RootGroupImpl = GroupImpl.builder<Layer.Layer<Punctuation>>();
      expectTypeOf(
        group.pipe(
          Layer.provide(Dependency.layer(GreeterLive)),
          RootGroupImpl.finalize,
        ),
      ).toEqualTypeOf<Layer.Layer<GroupImpl.GroupImpl<"Finalized">>>();
    });

    yield* Test.fn("finalizes a group that provides a root service itself")(
      () => {
        const RootGroupImpl =
          GroupImpl.builder<Layer.Layer<Greeter | Punctuation>>();
        expectTypeOf(
          group.pipe(
            Layer.provide(Dependency.layer(GreeterLive)),
            Layer.provide(Dependency.layer(PunctuationLive)),
            RootGroupImpl.finalize,
          ),
        ).toEqualTypeOf<Layer.Layer<GroupImpl.GroupImpl<"Finalized">>>();
      },
    );

    yield* Test.fn(
      "rejects a group that needs a service the root dependencies do not provide",
    )(() => {
      const RootGroupImpl = GroupImpl.builder<Layer.Layer<Clock>>();
      expectTypeOf(group).not.toExtend<
        Parameters<typeof RootGroupImpl.finalize<typeof spec>>[0]
      >();
    });

    yield* Test.fn("rejects a group with an outstanding implementation")(() => {
      const RootGroupImpl = GroupImpl.builder<Layer.Layer<Greeter>>();
      const unimplemented = GroupImpl.make(spec);
      expectTypeOf(unimplemented).not.toExtend<
        Parameters<typeof RootGroupImpl.finalize<typeof spec>>[0]
      >();
    });

    yield* Test.suite("with root dependencies for one function type")(
      function* () {
        const queries = GroupSpec.make().addFunction(
          FunctionSpec.publicQuery({ name: "query", args, returns }),
        );
        const mixed = queries.addFunction(
          FunctionSpec.publicMutation({ name: "mutation", args, returns }),
        );
        const nodeActions = GroupSpec.makeNode().addFunction(
          FunctionSpec.publicNodeAction({ name: "nodeAction", args, returns }),
        );
        const queryGroup = GroupImpl.make(queries).pipe(
          Layer.provide(FunctionImpl.make(queries, "query", handler)),
          Layer.provide(Dependency.layer(GreeterLive)),
        );
        const mixedGroup = GroupImpl.make(mixed).pipe(
          Layer.provide(FunctionImpl.make(mixed, "query", handler)),
          Layer.provide(FunctionImpl.make(mixed, "mutation", handler)),
          Layer.provide(Dependency.layer(GreeterLive)),
        );
        const nodeGroup = GroupImpl.make(nodeActions).pipe(
          Layer.provide(FunctionImpl.make(nodeActions, "nodeAction", handler)),
          Layer.provide(Dependency.layer(GreeterLive)),
        );

        yield* Test.fn(
          "finalizes a group whose dependency layer requires a service every function in it gets",
        )(() => {
          const RootGroupImpl = GroupImpl.builder<
            Layer.Layer<never>,
            {
              readonly query: Layer.Layer<Punctuation>;
              readonly mutation: Layer.Layer<Punctuation | Clock>;
              readonly nodeAction: Layer.Layer<Punctuation>;
            }
          >();
          expectTypeOf(RootGroupImpl.finalize(queryGroup)).toEqualTypeOf<
            Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
          >();
          expectTypeOf(RootGroupImpl.finalize(mixedGroup)).toEqualTypeOf<
            Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
          >();
          expectTypeOf(RootGroupImpl.finalize(nodeGroup)).toEqualTypeOf<
            Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
          >();
        });

        yield* Test.fn(
          "rejects a group whose dependency layer requires a service only some of its functions get",
        )(() => {
          const RootGroupImpl = GroupImpl.builder<
            Layer.Layer<never>,
            { readonly query: Layer.Layer<Punctuation> }
          >();
          expectTypeOf(RootGroupImpl.finalize(queryGroup)).toEqualTypeOf<
            Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
          >();
          // @ts-expect-error The mutation does not get Punctuation, and the dependency layer is built for it too.
          // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
          RootGroupImpl.finalize(mixedGroup);
          // @ts-expect-error A Node action does not get the root dependencies for queries.
          // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
          RootGroupImpl.finalize(nodeGroup);
        });

        yield* Test.fn("rejects a service of another runtime's actions")(() => {
          const RootGroupImpl = GroupImpl.builder<
            Layer.Layer<never>,
            { readonly action: Layer.Layer<Punctuation> }
          >();
          const actions = GroupSpec.make().addFunction(
            FunctionSpec.publicAction({ name: "action", args, returns }),
          );
          const actionGroup = GroupImpl.make(actions).pipe(
            Layer.provide(FunctionImpl.make(actions, "action", handler)),
            Layer.provide(Dependency.layer(GreeterLive)),
          );
          expectTypeOf(RootGroupImpl.finalize(actionGroup)).toEqualTypeOf<
            Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
          >();
          // @ts-expect-error The root dependencies for Convex-runtime actions do not reach Node actions.
          // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
          RootGroupImpl.finalize(nodeGroup);
        });
      },
    );

    yield* Test.fn(
      "rejects root dependencies that can fail or still require a service",
    )(() => {
      // @ts-expect-error Root dependencies must handle their own construction errors.
      const failing = GroupImpl.builder<Layer.Layer<Greeter, "failed">>();
      // @ts-expect-error Root dependencies must provide everything they require.
      // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
      const requiring = GroupImpl.builder<typeof GreeterLive>();
      Assert.strictEquals(typeof failing.finalize, "function");
      Assert.strictEquals(typeof requiring.finalize, "function");
    });

    yield* Test.fn(
      "accepts no more than plain finalize when the root dependencies provide nothing",
    )(() => {
      const RootGroupImpl = GroupImpl.builder<Layer.Layer<never>>();
      expectTypeOf(RootGroupImpl.finalize<typeof spec>).toEqualTypeOf<
        (
          group: Layer.Layer<GroupImpl.GroupImpl<"Unfinalized", typeof spec>>,
        ) => Layer.Layer<GroupImpl.GroupImpl<"Finalized">>
      >();
    });
  });
});
