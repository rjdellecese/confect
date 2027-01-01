import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import {
  Dependency,
  FunctionImpl,
  GroupImpl,
  MiddlewareImpl,
} from "@confect/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type databaseSchema from "./mock-backend/fixtures/confect/_generated/schema";
import {
  FunctionImpl as BoundFunctionImpl,
  MiddlewareImpl as BoundMiddlewareImpl,
} from "./mock-backend/fixtures/confect/_generated/server";
import {
  DatabaseReader,
  DatabaseWriter,
} from "./mock-backend/fixtures/confect/_generated/services";

class Greeter extends Context.Service<
  Greeter,
  { readonly greet: (name: string) => string }
>()("@confect/server/test/Dependency.test/Greeter") {}

class Punctuation extends Context.Service<
  Punctuation,
  { readonly mark: string }
>()("@confect/server/test/Dependency.test/Punctuation") {}

class Viewer extends Context.Service<Viewer, string>()(
  "@confect/server/test/Dependency.test/Viewer",
) {}

class ProvideViewer extends MiddlewareSpec.MiddlewareSpec<
  ProvideViewer,
  { provides: Viewer }
>()("ProvideViewer", {
  functionTypes: { query: true, mutation: true, action: true },
}) {}

const GreeterLive = Punctuation.pipe(
  Effect.service,
  Effect.map(({ mark }) => ({
    greet: (name: string) => `Hello, ${name}${mark}`,
  })),
  Layer.effect(Greeter),
);
const PunctuationLive = Layer.succeed(Punctuation, { mark: "!" });

const wrap = <E>(
  handler: Effect.Effect<MiddlewareSpec.SuccessValue, E, Viewer>,
) => Effect.provideService(handler, Viewer, "ada");

const args = () => ({ name: Schema.String });
const returns = () => Schema.String;

const greet = FunctionSpec.publicQuery({ name: "greet", args, returns });
const spec = GroupSpec.make().middleware(ProvideViewer).addFunction(greet);

const greetImpl = BoundFunctionImpl.make(spec, "greet", ({ name }) =>
  Effect.gen(function* () {
    yield* DatabaseReader;
    yield* Viewer;
    const greeter = yield* Greeter;
    return greeter.greet(name);
  }),
);
const viewerImpl = MiddlewareImpl.provides(
  ProvideViewer,
  Viewer,
  Effect.succeed("ada"),
);

export default Test.root("Dependency")(function* () {
  yield* Test.suite("FunctionImpl.make")(function* () {
    yield* Test.fn(
      "requires nothing for a handler that uses only Confect and middleware services",
    )(() => {
      const layer = BoundFunctionImpl.make(spec, "greet", ({ name }) =>
        Effect.gen(function* () {
          yield* DatabaseReader;
          const viewer = yield* Viewer;
          return `${viewer} ${name}`;
        }),
      );
      expectTypeOf(layer).toEqualTypeOf<
        Layer.Layer<FunctionImpl.FunctionImpl<"greet">>
      >();
    });

    yield* Test.fn(
      "requires a dependency for each other service the handler uses",
    )(() => {
      expectTypeOf(greetImpl).toEqualTypeOf<
        Layer.Layer<
          FunctionImpl.FunctionImpl<"greet">,
          never,
          Dependency.Dependency<Greeter>
        >
      >();
    });

    yield* Test.fn(
      "requires no dependency for a service of the root dependencies for the function's own type",
    )(() => {
      const group = GroupSpec.make()
        .addFunction(FunctionSpec.publicQuery({ name: "query", args, returns }))
        .addFunction(
          FunctionSpec.publicAction({ name: "action", args, returns }),
        );
      const nodeGroup = GroupSpec.makeNode().addFunction(
        FunctionSpec.publicNodeAction({ name: "nodeAction", args, returns }),
      );
      const RootFunctionImpl = FunctionImpl.builder<
        typeof databaseSchema,
        { readonly action: Layer.Layer<Greeter> }
      >();
      const handler = ({ name }: { readonly name: string }) =>
        Greeter.pipe(
          Effect.service,
          Effect.map((greeter) => greeter.greet(name)),
        );

      expectTypeOf(
        RootFunctionImpl.make(group, "action", handler),
      ).toEqualTypeOf<Layer.Layer<FunctionImpl.FunctionImpl<"action">>>();
      expectTypeOf(
        RootFunctionImpl.make(group, "query", handler),
      ).toEqualTypeOf<
        Layer.Layer<
          FunctionImpl.FunctionImpl<"query">,
          never,
          Dependency.Dependency<Greeter>
        >
      >();
      expectTypeOf(
        RootFunctionImpl.make(nodeGroup, "nodeAction", handler),
      ).toEqualTypeOf<
        Layer.Layer<
          FunctionImpl.FunctionImpl<"nodeAction">,
          never,
          Dependency.Dependency<Greeter>
        >
      >();
    });

    yield* Test.fn(
      "rejects a Confect service the function type does not provide",
    )(() => {
      const rejected = BoundFunctionImpl.make(spec, "greet", ({ name }) =>
        // @ts-expect-error A query cannot use the database writer, and no dependency layer can provide it.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        DatabaseWriter.pipe(Effect.service, Effect.as(name)),
      );
      Assert.strictEquals(Layer.isLayer(rejected), true);
    });
  });

  yield* Test.suite("MiddlewareImpl")(function* () {
    yield* Test.fn(
      "requires a dependency for each other service an implementation uses",
    )(() => {
      const made = BoundMiddlewareImpl.make(ProvideViewer, (handler) =>
        Effect.gen(function* () {
          const greeter = yield* Greeter;
          return yield* Effect.provideService(
            handler,
            Viewer,
            greeter.greet(""),
          );
        }),
      );
      expectTypeOf(made).toEqualTypeOf<
        Layer.Layer<
          MiddlewareImpl.MiddlewareImpl<"ProvideViewer">,
          never,
          Dependency.Dependency<Greeter>
        >
      >();

      const provided = BoundMiddlewareImpl.provides(
        ProvideViewer,
        Viewer,
        Greeter.pipe(
          Effect.service,
          Effect.map((greeter) => greeter.greet("")),
        ),
      );
      expectTypeOf(provided).toEqualTypeOf<typeof made>();

      const byType = BoundMiddlewareImpl.makeByFunctionType(ProvideViewer, {
        query: (handler) =>
          Greeter.pipe(Effect.service, Effect.andThen(wrap(handler))),
        mutation: (handler) =>
          Punctuation.pipe(Effect.service, Effect.andThen(wrap(handler))),
        action: (handler) => wrap(handler),
      });
      expectTypeOf(byType).toEqualTypeOf<
        Layer.Layer<
          MiddlewareImpl.MiddlewareImpl<"ProvideViewer">,
          never,
          Dependency.Dependency<Greeter> | Dependency.Dependency<Punctuation>
        >
      >();
    });
    yield* Test.fn(
      "checks each function type's implementation against its own services",
    )(() => {
      const byType = BoundMiddlewareImpl.makeByFunctionType(ProvideViewer, {
        query: (handler) => wrap(handler),
        mutation: (handler) =>
          DatabaseWriter.pipe(Effect.service, Effect.andThen(wrap(handler))),
        action: (handler) => wrap(handler),
      });
      expectTypeOf(byType).toEqualTypeOf<
        Layer.Layer<MiddlewareImpl.MiddlewareImpl<"ProvideViewer">>
      >();
      BoundMiddlewareImpl.makeByFunctionType(ProvideViewer, {
        // @ts-expect-error A query implementation cannot use the database writer.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        query: (handler) =>
          DatabaseWriter.pipe(Effect.service, Effect.andThen(wrap(handler))),
        mutation: (handler) => wrap(handler),
        action: (handler) => wrap(handler),
      });
    });

    yield* Test.fn(
      "rejects an implementation that leaves its provided service to a dependency",
    )(() => {
      const rejected = BoundMiddlewareImpl.make(
        ProvideViewer,
        // @ts-expect-error The middleware must provide Viewer itself.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        (handler) => handler,
      );
      Assert.strictEquals(Layer.isLayer(rejected), true);
    });
  });

  yield* Test.suite("layer")(function* () {
    yield* Test.fn("turns a layer's services and requirements into markers")(
      () => {
        expectTypeOf(GreeterLive.pipe(Dependency.layer)).toEqualTypeOf<
          Layer.Layer<
            Dependency.Dependency<Greeter>,
            never,
            Dependency.Dependency<Punctuation>
          >
        >();
        expectTypeOf(
          GreeterLive.pipe(
            Layer.provideMerge(PunctuationLive),
            Dependency.layer,
          ),
        ).toEqualTypeOf<
          Layer.Layer<
            Dependency.Dependency<Greeter> | Dependency.Dependency<Punctuation>
          >
        >();
      },
    );

    yield* Test.fn("rejects a layer that can fail")(() => {
      const failing = Layer.effect(Greeter, Effect.fail("unavailable"));
      // @ts-expect-error A dependency layer must handle its own construction errors.
      const rejected = Dependency.layer(failing);
      Assert.strictEquals(Layer.isLayer(rejected), true);
    });

    yield* Test.fn(
      "lets a group finalize only once every dependency is provided",
    )(() => {
      const group = GroupImpl.make(spec).pipe(
        Layer.provide(greetImpl),
        Layer.provide(viewerImpl),
      );
      const unregistered = group.pipe(
        Layer.provide(GreeterLive),
        Layer.provide(PunctuationLive),
      );
      const partial = group.pipe(Layer.provide(Dependency.layer(GreeterLive)));
      // @ts-expect-error No dependency layer provides Greeter.
      // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
      GroupImpl.finalize(group);
      // @ts-expect-error The service's own layer does not register it as a dependency.
      // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
      GroupImpl.finalize(unregistered);
      // @ts-expect-error Greeter's layer still requires Punctuation.
      // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
      GroupImpl.finalize(partial);
      expectTypeOf(
        group.pipe(
          Layer.provide(Dependency.layer(GreeterLive)),
          Layer.provide(Dependency.layer(PunctuationLive)),
          GroupImpl.finalize,
        ),
      ).toEqualTypeOf<Layer.Layer<GroupImpl.GroupImpl<"Finalized">>>();
    });

    yield* Test.fn(
      "leaves a per-invocation Confect service required by a constructor unprovided",
    )(() => {
      const NeedsReader = DatabaseReader.pipe(
        Effect.service,
        Effect.as({
          greet: (name: string) => name,
        }),
        Layer.effect(Greeter),
      );
      const group = GroupImpl.make(spec).pipe(
        Layer.provide(greetImpl),
        Layer.provide(viewerImpl),
        Layer.provide(Dependency.layer(NeedsReader)),
      );
      expectTypeOf(group).toEqualTypeOf<
        Layer.Layer<
          GroupImpl.GroupImpl<"Unfinalized", typeof spec>,
          never,
          Dependency.Dependency<DatabaseReader>
        >
      >();
      // @ts-expect-error A dependency layer is built outside the handler, where DatabaseReader is not available.
      // oxlint-disable-next-line effecttsgo/missing-layer-context -- The rule repeats the type error that @ts-expect-error asserts.
      GroupImpl.finalize(group);
    });
  });

  yield* Test.suite("layers")(function* () {
    yield* Test.fn(
      "returns the registered layers in the order Confect builds them, without building them",
    )(() => {
      let built = 0;
      const Counted = Layer.effect(
        Greeter,
        Effect.sync(() => {
          built += 1;
          return { greet: (name: string) => name };
        }),
      );
      const group = GroupImpl.make(spec).pipe(
        Layer.provide(greetImpl),
        Layer.provide(viewerImpl),
        Layer.provide(Dependency.layer(Counted)),
        Layer.provide(Dependency.layer(PunctuationLive)),
        GroupImpl.finalize,
      );
      Assert.equals(Dependency.layers(group), [PunctuationLive, Counted]);
      Assert.strictEquals(built, 0);
    });

    yield* Test.fn("returns nothing for a group without dependencies")(() => {
      const plain = GroupSpec.make().addFunction(greet);
      const group = GroupImpl.make(plain).pipe(
        Layer.provide(
          FunctionImpl.make(plain, "greet", ({ name }) => Effect.succeed(name)),
        ),
        GroupImpl.finalize,
      );
      Assert.equals(Dependency.layers(group), []);
    });
  });
});
