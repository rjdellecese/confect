import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
import * as Array from "effect/Array";
import type {
  FunctionReference,
  FunctionVisibility,
  PaginationOptions as ConvexPaginationOptions,
  PaginationResult as ConvexPaginationResult,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as PaginationOptions from "@confect/core/PaginationOptions";
import * as PaginationResult from "@confect/core/PaginationResult";
import * as Ref from "@confect/core/Ref";
import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";

export const exportedRef = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "rename",
    args: () => ({ id: Schema.String }),
    returns: () => Schema.Null,
  }),
);

const checkPaginatedQuery = <Query extends Ref.AnyPublicPaginatedQuery>(
  ref: Query,
) => ref;
export default Test.root("Ref")(function* () {
  yield* Test.fn("an exported ref's type can be named in emitted declarations")(
    () => {
      expectTypeOf(exportedRef).toExtend<Ref.AnyConfectPublicMutation>();
    },
  );

  yield* Test.suite("make")(function* () {
    yield* Test.fn(
      "preserves the spec's runtime, function type, and visibility",
    )(() => {
      const send = Ref.make(
        "jobs",
        FunctionSpec.internalNodeAction({
          name: "send",
          returns: () => Schema.Void,
        }),
      );
      expectTypeOf<
        Ref.RuntimeAndFunctionType<typeof send>
      >().toEqualTypeOf<RuntimeAndFunctionType.NodeAction>();
      expectTypeOf<Ref.Runtime<typeof send>>().toEqualTypeOf<"Node">();
      expectTypeOf<Ref.FunctionType<typeof send>>().toEqualTypeOf<"action">();
      expectTypeOf<
        Ref.FunctionVisibility<typeof send>
      >().toEqualTypeOf<"internal">();
    });

    yield* Test.fn(
      "preserves inline client inference for omitted query arguments",
    )(() => {
      const client = {
        query: <Query extends Ref.AnyPublicQuery>(
          _ref: Query,
          ..._args: Ref.OptionalArgs<Query>
        ): Effect.Effect<
          Ref.Returns<Query>,
          Ref.Error<Query> | Schema.SchemaError
        > => Effect.never,
        mutation: <Mutation extends Ref.AnyPublicMutation>(
          _ref: Mutation,
          ..._args: Ref.OptionalArgs<Mutation>
        ): Effect.Effect<
          Ref.Returns<Mutation>,
          Ref.Error<Mutation> | Schema.SchemaError
        > => Effect.never,
        action: <Action extends Ref.AnyPublicAction>(
          _ref: Action,
          ..._args: Ref.OptionalArgs<Action>
        ): Effect.Effect<
          Ref.Returns<Action>,
          Ref.Error<Action> | Schema.SchemaError
        > => Effect.never,
      };
      const result = client.query(
        Ref.make(
          "clients",
          FunctionSpec.publicQuery({
            name: "echoQuery",
            returns: () => Schema.FiniteFromString,
          }),
        ),
      );
      expectTypeOf(result).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
      const mutation = client.mutation(
        Ref.make(
          "clients",
          FunctionSpec.publicMutation({
            name: "echoMutation",
            returns: () => Schema.FiniteFromString,
          }),
        ),
      );
      const action = client.action(
        Ref.make(
          "clients",
          FunctionSpec.publicAction({
            name: "echoAction",
            returns: () => Schema.FiniteFromString,
          }),
        ),
      );
      expectTypeOf(mutation).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
      expectTypeOf(action).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
      const requiredArgs = Ref.make(
        "clients",
        FunctionSpec.publicQuery({
          name: "requiredArgs",
          args: () => ({ value: Schema.FiniteFromString }),
          returns: () => Schema.FiniteFromString,
        }),
      );
      expectTypeOf<Ref.Error<typeof requiredArgs>>().toEqualTypeOf<never>();
      expectTypeOf<Ref.OptionalArgs<typeof requiredArgs>>().toEqualTypeOf<
        [args: { readonly value: number }]
      >();
      // @ts-expect-error - count queries with required arguments cannot omit the argument object
      expectTypeOf(client.query(requiredArgs)).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
      // @ts-expect-error - callers supply the decoded number, not the encoded string
      expectTypeOf(client.query(requiredArgs, { value: "1" })).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
      expectTypeOf(client.query(requiredArgs, { value: 1 })).toEqualTypeOf<
        Effect.Effect<number, Schema.SchemaError>
      >();
    });

    yield* Test.fn("constructs references without forcing lazy schemas")(() => {
      const args = Spy.make<() => { count: typeof Schema.FiniteFromString }>(
        () => ({
          count: Schema.FiniteFromString,
        }),
      );
      const returns = Spy.make<() => typeof Schema.FiniteFromString>(
        () => Schema.FiniteFromString,
      );
      const error = Spy.make<() => typeof Schema.String>(() => Schema.String);
      const spec = FunctionSpec.publicQuery({
        name: "count",
        args,
        returns,
        error,
      });
      const ref = Ref.make("queries", spec);
      const refWithAttachments = Ref.make("queries", spec, []);

      expectTypeOf(ref).toEqualTypeOf<Ref.FromFunctionSpec<typeof spec>>();
      Assert.strictEquals(Ref.getConvexFunctionName(ref), "queries:count");
      Assert.strictEquals(
        Ref.getConvexFunctionName(refWithAttachments),
        "queries:count",
      );
      Assert.strictEquals(Ref.hasErrorSchema(ref), true);
      Assert.strictEquals("error" in ref, true);
      Assert.strictEquals(Spy.calls(args).length, 0);
      Assert.strictEquals(Spy.calls(returns).length, 0);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals(ref.args, spec.functionProvenance.args);
      Assert.strictEquals(ref.returns, spec.functionProvenance.returns);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals(ref.error, spec.functionProvenance.error);
      Assert.strictEquals(Spy.calls(args).length, 1);
      Assert.strictEquals(Spy.calls(returns).length, 1);
      Assert.strictEquals(Spy.calls(error).length, 1);
    });
  });

  yield* Test.suite("runWithCodec")(function* () {
    class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
      id: Schema.String,
    }) {}

    class TransportFailure extends Schema.TaggedError<TransportFailure>()(
      "TransportFailure",
      {
        cause: Schema.Unknown,
      },
    ) {}

    const ref = Ref.make(
      "notes",
      FunctionSpec.publicQuery({
        name: "count",
        args: () => ({ count: Schema.FiniteFromString }),
        returns: () => Schema.FiniteFromString,
        error: () => NotFound,
      }),
    );

    yield* Test.test(
      "defers encoding and invocation and repeats the codec workflow",
    )(function* () {
      let count = 1;
      const readCount = Spy.make(() => count);
      const invoke = Spy.make<() => Promise<string>>(() =>
        Promise.resolve("2"),
      );
      const effect = Ref.runWithCodec(
        ref,
        {
          get count() {
            return readCount();
          },
        },
        invoke,
      );

      expectTypeOf(effect).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(readCount).length, 0);
      Assert.strictEquals(Spy.calls(invoke).length, 0);
      const result1 = yield* effect;
      Assert.strictEquals(result1, 2);
      count = 3;
      const result2 = yield* effect;
      Assert.strictEquals(result2, 2);
      assert.deepStrictEqual(Spy.args(invoke)[0], [
        Ref.getFunctionReference(ref),
        { count: "1" },
      ]);
      assert.deepStrictEqual(Spy.args(invoke)[1], [
        Ref.getFunctionReference(ref),
        { count: "3" },
      ]);
    });

    yield* Test.test("preserves typed Convex failures")(function* () {
      const effect = Ref.runWithCodec(ref, { count: 1 }, () =>
        Promise.reject(new ConvexError({ _tag: "NotFound", id: "abc" })),
      );
      const error = yield* Effect.flip(effect);
      Assert.equals(error, NotFound.make({ id: "abc" }));
    });

    yield* Test.test("infers and preserves the caller's unknown-error mapping")(
      function* () {
        const rejection = new Error("offline");
        const effect = Ref.runWithCodec(
          ref,
          { count: 1 },
          () => Promise.reject(rejection),
          (cause) => TransportFailure.make({ cause }),
        );
        expectTypeOf(effect).toEqualTypeOf<
          Effect.Effect<
            number,
            NotFound | TransportFailure | Schema.SchemaError
          >
        >();
        const error = yield* Effect.flip(effect);
        Assert.equals(error, TransportFailure.make({ cause: rejection }));
      },
    );
  });

  yield* Test.suite("FunctionReference")(function* () {
    yield* Test.fn("public query")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.publicQuery>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"query", "public">
      >();
    });

    yield* Test.fn("internal query")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.internalQuery>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"query", "internal">
      >();
    });

    yield* Test.fn("public mutation")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.publicMutation>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"mutation", "public">
      >();
    });

    yield* Test.fn("internal mutation")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.internalMutation>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"mutation", "internal">
      >();
    });

    yield* Test.fn("public action")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.publicAction>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"action", "public">
      >();
    });

    yield* Test.fn("internal action")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.internalAction>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"action", "internal">
      >();
    });

    yield* Test.fn("public node action")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.publicNodeAction>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"action", "public">
      >();
    });

    yield* Test.fn("internal node action")(() => {
      type Ref_ = Ref.FromFunctionSpec<
        ReturnType<typeof FunctionSpec.internalNodeAction>
      >;
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"action", "internal">
      >();
    });

    yield* Test.fn("preserves args and returns")(() => {
      const _spec = FunctionSpec.publicQuery({
        name: "get",
        args: () => ({ id: Schema.String }),
        returns: () => Schema.Array(Schema.Finite),
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.Args<Ref_>>().toEqualTypeOf<{ readonly id: string }>();
      expectTypeOf<Ref.ArgsFields<Ref_>>().toEqualTypeOf<{
        readonly id: typeof Schema.String;
      }>();
      expectTypeOf<Ref.ArgsSchema<Ref_>["fields"]>().toEqualTypeOf<
        Ref.ArgsFields<Ref_>
      >();
      expectTypeOf<Ref.Returns<Ref_>>().toEqualTypeOf<ReadonlyArray<number>>();
      expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
        FunctionReference<"query", "public">
      >();
    });

    yield* Test.fn("empty args")(() => {
      const _spec = FunctionSpec.internalMutation({
        name: "reset",
        returns: () => Schema.Void,
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.Args<Ref_>>().toEqualTypeOf<Record<never, never>>();
      expectTypeOf<Ref.Returns<Ref_>>().toEqualTypeOf<void>();
    });

    yield* Test.fn("AnyConfect")(() => {
      expectTypeOf<Ref.Args<Ref.AnyConfect>>().toBeAny();
      expectTypeOf<Ref.Returns<Ref.AnyConfect>>().toBeAny();
      expectTypeOf<Ref.Error<Ref.AnyConfect>>().toBeAny();
      expectTypeOf<Ref.ArgsSchema<Ref.AnyConfect>>().toExtend<
        Schema.Codec<any, any>
      >();
    });

    yield* Test.fn("AnyPaginatedQuery")(() => {
      expectTypeOf<Ref.AnyPaginatedQuery>().not.toBeNever();
      expectTypeOf<Ref.AnyPaginatedQuery>().toExtend<Ref.AnyQuery>();
      expectTypeOf<Ref.AnyPublicPaginatedQuery>().toExtend<Ref.AnyPaginatedQuery>();
      expectTypeOf<
        Ref.FunctionReference<Ref.AnyPaginatedQuery>
      >().toEqualTypeOf<FunctionReference<"query", FunctionVisibility>>();
    });

    yield* Test.fn("AnyConfect public refs")(() => {
      expectTypeOf<Ref.AnyConfectPublicQuery>().not.toBeNever();
      expectTypeOf<Ref.AnyConfectPublicQuery>().toExtend<Ref.AnyConfect>();
      expectTypeOf<
        Ref.FunctionReference<Ref.AnyConfectPublicQuery>
      >().toEqualTypeOf<FunctionReference<"query", "public">>();

      expectTypeOf<Ref.AnyConfectPublicPaginatedQuery>().not.toBeNever();
      expectTypeOf<Ref.AnyConfectPublicPaginatedQuery>().toExtend<Ref.AnyConfectPublicQuery>();
      expectTypeOf<Ref.AnyConfectPublicPaginatedQuery>().toExtend<Ref.AnyPublicPaginatedQuery>();

      expectTypeOf<Ref.AnyConfectPublicMutation>().not.toBeNever();
      expectTypeOf<
        Ref.FunctionReference<Ref.AnyConfectPublicMutation>
      >().toEqualTypeOf<FunctionReference<"mutation", "public">>();

      expectTypeOf<Ref.AnyConfectPublicAction>().not.toBeNever();
      expectTypeOf<
        Ref.FunctionReference<Ref.AnyConfectPublicAction>
      >().toEqualTypeOf<FunctionReference<"action", "public">>();
    });

    yield* Test.fn("Ref preserves its value types")(() => {
      type Ref_ = Ref.Ref<
        RuntimeAndFunctionType.ConvexQuery,
        "public",
        { readonly id: string },
        number,
        "NotFound"
      >;

      expectTypeOf<Ref.Args<Ref_>>().toEqualTypeOf<{ readonly id: string }>();
      expectTypeOf<Ref.Returns<Ref_>>().toEqualTypeOf<number>();
      expectTypeOf<Ref.Error<Ref_>>().toEqualTypeOf<"NotFound">();

      expectTypeOf<
        Ref.Ref<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          // @ts-expect-error—ref args must be struct-shaped
          string,
          number
        >
      >().toBeObject();
    });

    yield* Test.fn("AnyQuery")(() => {
      expectTypeOf<Ref.FunctionReference<Ref.AnyQuery>>().toEqualTypeOf<
        FunctionReference<"query", FunctionVisibility>
      >();
    });

    yield* Test.fn("AnyMutation")(() => {
      expectTypeOf<Ref.FunctionReference<Ref.AnyMutation>>().toEqualTypeOf<
        FunctionReference<"mutation", FunctionVisibility>
      >();
    });

    yield* Test.fn("AnyAction")(() => {
      expectTypeOf<Ref.FunctionReference<Ref.AnyAction>>().toEqualTypeOf<
        FunctionReference<"action", FunctionVisibility>
      >();
    });
  });

  yield* Test.suite("OptionalArgs")(function* () {
    yield* Test.fn("optional tuple when args are empty")(() => {
      const _spec = FunctionSpec.publicQuery({
        name: "list",
        returns: () => Schema.Void,
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.OptionalArgs<Ref_>>().toEqualTypeOf<
        [args?: Record<never, never>]
      >();
    });

    yield* Test.fn("required tuple when args have keys")(() => {
      const _spec = FunctionSpec.publicQuery({
        name: "get",
        args: () => ({ id: Schema.String }),
        returns: () => Schema.Void,
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.OptionalArgs<Ref_>>().toEqualTypeOf<
        [args: { readonly id: string }]
      >();
    });
  });

  yield* Test.suite("getFunctionReference")(function* () {
    const ref = Ref.make(
      "notes",
      FunctionSpec.publicQuery({
        name: "list",
        returns: () => Schema.Void,
      }),
    );

    yield* Test.fn("returns a reference for the ref's Convex function name")(
      () => {
        const reference = Ref.getFunctionReference(ref);
        Assert.strictEquals(getFunctionName(reference), "notes:list");
        Assert.strictEquals(Ref.getFunctionReference(ref), reference);
      },
    );

    yield* Test.fn("distinct function names produce distinct references")(
      () => {
        const other = Ref.make(
          "notes",
          FunctionSpec.publicQuery({
            name: "get",
            returns: () => Schema.Void,
          }),
        );

        Assert.notStrictEquals(
          Ref.getFunctionReference(ref),
          Ref.getFunctionReference(other),
        );
      },
    );
  });

  yield* Test.suite("Error type extraction")(function* () {
    yield* Test.fn("no error schema means Error is never")(() => {
      const _spec = FunctionSpec.publicMutation({
        name: "create",
        args: () => ({ name: Schema.String }),
        returns: () => Schema.Void,
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.Error<Ref_>>().toEqualTypeOf<never>();
    });

    yield* Test.fn("error schema extracts the error type")(() => {
      class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
        id: Schema.String,
      }) {}

      const _spec = FunctionSpec.publicMutation({
        name: "update",
        args: () => ({ id: Schema.String }),
        returns: () => Schema.Void,
        error: () => NotFound,
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.Error<Ref_>>().toEqualTypeOf<NotFound>();
    });

    yield* Test.fn("union error schema extracts the union type")(() => {
      class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
        id: Schema.String,
      }) {}
      class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
        reason: Schema.String,
      }) {}

      const _spec = FunctionSpec.publicMutation({
        name: "remove",
        args: () => ({ id: Schema.String }),
        returns: () => Schema.Void,
        error: () => Schema.Union([NotFound, Forbidden]),
      });
      type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
      expectTypeOf<Ref.Error<Ref_>>().toEqualTypeOf<NotFound | Forbidden>();
    });
  });

  yield* Test.suite("isConvexError")(function* () {
    yield* Test.fn("returns true for ConvexError instances")(() => {
      const error = new ConvexError({ code: "NOT_FOUND" });
      Assert.strictEquals(Ref.isConvexError(error), true);
    });

    yield* Test.fn("returns false for plain errors")(() => {
      Assert.strictEquals(Ref.isConvexError(new Error("oops")), false);
    });

    yield* Test.fn("returns false for non-errors")(() => {
      Assert.strictEquals(Ref.isConvexError("string"), false);
      Assert.strictEquals(Ref.isConvexError(null), false);
      Assert.strictEquals(Ref.isConvexError(undefined), false);
    });
  });

  yield* Test.suite("decodeError")(function* () {
    yield* Test.test("decodes error data using the error schema")(function* () {
      class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
        id: Schema.String,
      }) {}

      const spec = FunctionSpec.publicMutation({
        name: "update",
        returns: () => Schema.Void,
        error: () => NotFound,
      });
      const ref = Ref.make("test/mod", spec);

      const result = yield* Ref.decodeError(ref, {
        _tag: "NotFound",
        id: "abc",
      });
      const decoded = Option.getOrThrow(result);
      Assert.instanceOf(decoded, NotFound);
      Assert.strictEquals(decoded.id, "abc");

      const failure = yield* Effect.flip(
        Ref.decodeError(ref, { _tag: "NotFound" }),
      );
      Assert.strictEquals(Schema.isSchemaError(failure), true);
    });

    yield* Test.test("returns None when the ref has no error schema")(
      function* () {
        const spec = FunctionSpec.publicMutation({
          name: "create",
          returns: () => Schema.Void,
        });
        const ref = Ref.make("test/mod", spec);

        const result = yield* Ref.decodeError(ref, { anything: "goes" });
        Assert.strictEquals(Option.isNone(result), true);
      },
    );
  });

  yield* Test.suite("decodeErrorOption")(function* () {
    class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
      id: Schema.String,
    }) {}

    const refWithError = Ref.make(
      "test/mod",
      FunctionSpec.publicQuery({
        name: "getOrFail",
        returns: () => Schema.Void,
        error: () => NotFound,
      }),
    );

    yield* Test.fn("decodes error data matching the error schema")(() => {
      const decoded = Ref.decodeErrorOption(refWithError, {
        _tag: "NotFound",
        id: "abc",
      });

      Assert.strictEquals(Option.isSome(decoded), true);
      Assert.instanceOf(Option.getOrThrow(decoded), NotFound);
    });

    yield* Test.fn(
      "returns None—rather than throwing—for data that does not match",
    )(() => {
      // Convex raises its own `ConvexError`s (this is the shape of a pagination
      // `InvalidCursor`), which never match a user-declared error schema.
      // Throwing here would replace the real error with an opaque `ParseError`,
      // so callers could never surface the original.
      const decoded = Ref.decodeErrorOption(refWithError, {
        isConvexSystemError: true,
        paginationError: "InvalidCursor",
      });

      Assert.strictEquals(Option.isNone(decoded), true);
    });

    yield* Test.fn("returns None when the ref has no error schema")(() => {
      const ref = Ref.make(
        "test/mod",
        FunctionSpec.publicQuery({
          name: "get",
          returns: () => Schema.Void,
        }),
      );

      Assert.strictEquals(
        Option.isNone(Ref.decodeErrorOption(ref, { anything: "goes" })),
        true,
      );
    });
  });

  yield* Test.suite("decodeErrorOrElse")(function* () {
    class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
      id: Schema.String,
    }) {}

    const refWithSchema = Ref.make(
      "test/mod",
      FunctionSpec.publicMutation({
        name: "update",
        returns: () => Schema.Void,
        error: () => NotFound,
      }),
    );

    const refWithoutSchema = Ref.make(
      "test/mod",
      FunctionSpec.publicMutation({
        name: "create",
        returns: () => Schema.Void,
      }),
    );

    yield* Test.fn(
      "decodes a ConvexError into the typed error when the schema matches",
    )(() => {
      const handler = Ref.decodeErrorOrElse(refWithSchema, () => "FALLBACK");
      const decoded = handler(new ConvexError({ _tag: "NotFound", id: "abc" }));
      Assert.instanceOf(decoded, NotFound);
      Assert.propertyEquals(decoded, "id", "abc");
    });

    yield* Test.fn("calls the fallback for a non-ConvexError input")(() => {
      const handler = Ref.decodeErrorOrElse(
        refWithSchema,
        (e) => `wrapped:${String(e)}`,
      );
      const original = new Error("network down");
      Assert.strictEquals(handler(original), `wrapped:${String(original)}`);
    });

    yield* Test.fn(
      "calls the fallback with the original ConvexError when the ref has no error schema",
    )(() => {
      const fallback = Spy.make<(error: unknown) => string>(() => "fallback");
      const handler = Ref.decodeErrorOrElse(refWithoutSchema, fallback);
      const convexError = new ConvexError({ _tag: "Anything", id: "abc" });

      Assert.strictEquals(handler(convexError), "fallback");
      assert.deepStrictEqual(Spy.args(fallback), [[convexError]]);
    });
  });

  yield* Test.suite("hasErrorSchema")(function* () {
    yield* Test.fn("returns true for Confect ref with an error schema")(() => {
      class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
        id: Schema.String,
      }) {}

      const ref = Ref.make(
        "test/mod",
        FunctionSpec.publicMutation({
          name: "update",
          returns: () => Schema.Void,
          error: () => NotFound,
        }),
      );

      Assert.strictEquals(Ref.hasErrorSchema(ref), true);
    });

    yield* Test.fn("returns false for Confect ref without an error schema")(
      () => {
        const ref = Ref.make(
          "test/mod",
          FunctionSpec.publicMutation({
            name: "create",
            returns: () => Schema.Void,
          }),
        );

        Assert.strictEquals(Ref.hasErrorSchema(ref), false);
      },
    );

    yield* Test.fn("returns false for Convex-provenance ref")(() => {
      const convexSpec =
        FunctionSpec.convexPublicMutation<
          RegisteredMutation<"public", Record<string, never>, null>
        >()("enqueue");
      const ref = Ref.make("workpool", convexSpec);

      Assert.strictEquals(Ref.hasErrorSchema(ref), false);
    });
  });

  yield* Test.suite("paginated queries")(function* () {
    const paginatedDoc = Schema.Struct({ value: Schema.FiniteFromString });

    const paginatedRef = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        args: () => ({ count: Schema.FiniteFromString }),
        item: () => paginatedDoc,
      }),
    );

    const convexPaginatedRef = Ref.make(
      "notes",
      FunctionSpec.convexPublicQuery<
        RegisteredQuery<
          "public",
          { paginationOpts: ConvexPaginationOptions },
          ConvexPaginationResult<{ value: number }>
        >
      >()("listPaginated"),
    );

    // A plain publicQuery that merely LOOKS paginated: it satisfies the
    // structural AnyPublicPaginatedQuery type, but carries no paginated
    // provenance, so the runtime helpers reject it.
    const handRolledRef = Ref.make(
      "notes",
      FunctionSpec.publicQuery({
        name: "listPaginated",
        args: () => ({
          count: Schema.FiniteFromString,
          paginationOpts: PaginationOptions.PaginationOptions,
        }),
        returns: () => PaginationResult.PaginationResult(paginatedDoc),
      }),
    );

    yield* Test.suite("AnyPublicPaginatedQuery")(function* () {
      yield* Test.fn("projects decoded pagination arguments and items")(() => {
        const optional = Ref.make(
          "notes",
          FunctionSpec.publicPaginatedQuery({
            name: "optionalPage",
            args: () => ({
              count: Schema.FiniteFromString,
              label: Schema.optionalKey(Schema.String),
            }),
            item: () => paginatedDoc,
          }),
        );
        expectTypeOf<Ref.PaginatedQueryArgs<typeof optional>>().toEqualTypeOf<{
          readonly count: number;
          readonly label?: string;
        }>();
        expectTypeOf<Ref.PaginatedQueryItem<typeof optional>>().toEqualTypeOf<{
          readonly value: number;
        }>();
        expectTypeOf<
          Ref.PaginatedQueryArgs<typeof convexPaginatedRef>
        >().toEqualTypeOf<Record<string, never>>();
        expectTypeOf<
          Ref.PaginatedQueryItem<typeof convexPaginatedRef>
        >().toEqualTypeOf<{ value: number }>();
      });

      yield* Test.fn("constructs visibility through the shared Ref parameter")(
        () => {
          expectTypeOf<
            Ref.FunctionVisibility<Ref.AnyPaginatedQuery>
          >().toEqualTypeOf<FunctionVisibility>();
          expectTypeOf<
            Ref.FunctionVisibility<Ref.AnyPublicPaginatedQuery>
          >().toEqualTypeOf<"public">();
          expectTypeOf<
            Ref.FunctionVisibility<Ref.AnyConfectPublicPaginatedQuery>
          >().toEqualTypeOf<"public">();
          expectTypeOf<Ref.AnyPublicPaginatedQuery>().toExtend<Ref.AnyPublicQuery>();
          expectTypeOf<Ref.AnyPublicPaginatedQuery>().not.toExtend<Ref.AnyInternal>();
          expectTypeOf<Ref.AnyConfectPublicPaginatedQuery>().toExtend<Ref.AnyConfect>();
          expectTypeOf<Ref.AnyConfectPublicPaginatedQuery>().not.toExtend<Ref.AnyInternal>();
          expectTypeOf<
            Ref.AnyConfectPublicPaginatedQuery["_tag"]
          >().toEqualTypeOf<"Confect">();
        },
      );

      yield* Test.fn(
        "retains pagination constraints instead of erasing them with any",
      )(() => {
        expectTypeOf<Ref.Args<Ref.AnyPaginatedQuery>>().not.toBeAny();
        expectTypeOf<Ref.Returns<Ref.AnyPaginatedQuery>>().not.toBeAny();
        expectTypeOf<Ref.Args<Ref.AnyPublicPaginatedQuery>>().not.toBeAny();
        expectTypeOf<Ref.Returns<Ref.AnyPublicPaginatedQuery>>().not.toBeAny();
        expectTypeOf<
          Ref.Args<Ref.AnyConfectPublicPaginatedQuery>
        >().not.toBeAny();
        expectTypeOf<
          Ref.Returns<Ref.AnyConfectPublicPaginatedQuery>
        >().not.toBeAny();
        expectTypeOf<
          Ref.Args<Ref.AnyPublicPaginatedQuery>["paginationOpts"]["id"]
        >().toEqualTypeOf<number | undefined>();
      });

      yield* Test.fn(
        "accepts internal pagination without widening public visibility",
      )(() => {
        const internal = Ref.make(
          "notes",
          FunctionSpec.internalPaginatedQuery({
            name: "internalPage",
            args: () => ({ count: Schema.FiniteFromString }),
            item: () => paginatedDoc,
          }),
        );
        const nativeInternal = Ref.make(
          "notes",
          FunctionSpec.convexInternalQuery<
            RegisteredQuery<
              "internal",
              { paginationOpts: ConvexPaginationOptions },
              ConvexPaginationResult<number>
            >
          >()("nativeInternalPage"),
        );
        expectTypeOf(internal).toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf(nativeInternal).toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf(internal).not.toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf(
          internal,
        ).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
        expectTypeOf(
          nativeInternal,
        ).not.toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf(
          convexPaginatedRef,
        ).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
      });

      yield* Test.fn(
        "rejects ordinary queries and malformed pagination args or results",
      )(() => {
        const ordinary = Ref.make(
          "notes",
          FunctionSpec.publicQuery({
            name: "count",
            returns: () => Schema.Finite,
          }),
        );
        expectTypeOf(ordinary).not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf(ordinary).not.toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf(
          ordinary,
        ).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
        type ValidArgs = { paginationOpts: ConvexPaginationOptions };
        type ValidReturns = ConvexPaginationResult<number>;
        type NativeQuery<
          Args extends Record<string, unknown>,
          Returns,
        > = Ref.ConvexRef<
          RuntimeAndFunctionType.AnyQuery,
          "public",
          Args,
          Returns
        >;
        expectTypeOf<
          NativeQuery<Record<never, never>, ValidReturns>
        >().not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            { paginationOpts?: ConvexPaginationOptions },
            ValidReturns
          >
        >().not.toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            { paginationOpts: { numItems: string; cursor: null } },
            ValidReturns
          >
        >().not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            { paginationOpts: { numItems: number; cursor: number } },
            ValidReturns
          >
        >().not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf<
          NativeQuery<ValidArgs, number>
        >().not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            ValidArgs,
            { page: number; isDone: boolean; continueCursor: string }
          >
        >().not.toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            ValidArgs,
            { page: Array<number>; continueCursor: string }
          >
        >().not.toExtend<Ref.AnyPaginatedQuery>();
        expectTypeOf<
          NativeQuery<
            ValidArgs,
            { page: Array<number>; isDone: boolean; continueCursor: number }
          >
        >().not.toExtend<Ref.AnyPaginatedQuery>();
      });

      yield* Test.fn(
        "preserves decoded generic arguments and items through the canonical constraint",
      )(() => {
        const inferred = checkPaginatedQuery(paginatedRef);
        expectTypeOf(inferred).toEqualTypeOf<typeof paginatedRef>();
        expectTypeOf<
          Ref.Args<typeof inferred>["count"]
        >().toEqualTypeOf<number>();
        expectTypeOf<
          Ref.Returns<typeof inferred>["page"][number]
        >().toEqualTypeOf<{ readonly value: number }>();
        expectTypeOf(checkPaginatedQuery(convexPaginatedRef)).toEqualTypeOf<
          typeof convexPaginatedRef
        >();
        expectTypeOf(
          handRolledRef,
        ).toExtend<Ref.AnyConfectPublicPaginatedQuery>();
      });

      yield* Test.fn("is satisfied by a constructor-built paginated query ref")(
        () => {
          expectTypeOf(paginatedRef).toExtend<Ref.AnyPublicPaginatedQuery>();
        },
      );

      yield* Test.fn(
        "is satisfied by a paginated query ref with an error schema",
      )(() => {
        class PaginationFailed extends Schema.TaggedError<PaginationFailed>()(
          "PaginationFailed",
          {},
        ) {}

        const refWithError = Ref.make(
          "notes",
          FunctionSpec.publicPaginatedQuery({
            name: "listPaginatedOrFail",
            item: () => paginatedDoc,
            error: () => PaginationFailed,
          }),
        );

        expectTypeOf(refWithError).toExtend<Ref.AnyPublicPaginatedQuery>();
        expectTypeOf<
          Ref.Error<typeof refWithError>
        >().toEqualTypeOf<PaginationFailed>();
      });

      yield* Test.fn("is satisfied by a Convex-provenance paginated query ref")(
        () => {
          expectTypeOf(
            convexPaginatedRef,
          ).toExtend<Ref.AnyPublicPaginatedQuery>();
        },
      );
    });

    yield* Test.suite("decodePaginationPageSync")(function* () {
      yield* Test.fn("decodes a page via the ref's item schema")(() => {
        const decoded = Ref.decodePaginationPageSync(paginatedRef, [
          { value: "1" },
          { value: "2" },
        ]);

        Assert.equals(decoded, [{ value: 1 }, { value: 2 }]);
      });

      yield* Test.fn(
        "throws a constructor-pointing error for a hand-rolled paginated ref",
      )(() => {
        assert.throws(
          () => Ref.decodePaginationPageSync(handRolledRef, [{ value: "1" }]),
          /was not built with .*publicPaginatedQuery/,
        );
      });

      yield* Test.fn(
        "passes the page through unchanged for a Convex-provenance ref",
      )(() => {
        const page = [{ value: 1 }];

        Assert.strictEquals(
          Ref.decodePaginationPageSync(convexPaginatedRef, page),
          page,
        );
      });
    });

    yield* Test.suite("encodePaginatedQueryArgsSync")(function* () {
      yield* Test.fn("encodes args via the user-args schema")(() => {
        Assert.equals(
          Ref.encodePaginatedQueryArgsSync(paginatedRef, { count: 42 }),
          { count: "42" },
        );
      });

      yield* Test.fn("drops a stray paginationOpts key instead of sending it")(
        () => {
          const args = {
            count: 42,
            paginationOpts: { numItems: 50, cursor: null },
          };
          const encoded = Ref.encodePaginatedQueryArgsSync(paginatedRef, args);

          Assert.equals(encoded, { count: "42" });
        },
      );

      yield* Test.fn(
        "throws a constructor-pointing error for a hand-rolled paginated ref",
      )(() => {
        assert.throws(
          () => Ref.encodePaginatedQueryArgsSync(handRolledRef, { count: 42 }),
          /was not built with .*publicPaginatedQuery/,
        );
      });

      yield* Test.fn(
        "passes args through unchanged for a Convex-provenance ref",
      )(() => {
        const args = {};

        Assert.strictEquals(
          Ref.encodePaginatedQueryArgsSync(convexPaginatedRef, args),
          args,
        );
      });
    });
  });

  yield* Test.suite("ConvexRef")(function* () {
    yield* Test.fn("carries no codec schemas or middleware surface")(() => {
      expectTypeOf<
        Extract<
          keyof Ref.ConvexRef<any, any, any, any>,
          "args" | "returns" | "error" | "kind" | "middlewareSpecs"
        >
      >().toBeNever();
    });
  });

  yield* Test.suite("error schema laziness at decode time")(function* () {
    yield* Test.fn("forces error schema thunks only when an error is decoded")(
      () => {
        const specErrorBuilt = MutableRef.make(false);
        const middlewareErrorBuilt = MutableRef.make(false);

        class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {}) {}
        class Blocked extends Schema.TaggedError<Blocked>()("Blocked", {}) {}

        class Gate extends MiddlewareSpec.MiddlewareSpec<Gate>()(
          "LazyDecodeGate",
          {
            functionTypes: { query: true, mutation: true, action: true },
            error: () => {
              MutableRef.set(middlewareErrorBuilt, true);
              return Blocked;
            },
          },
        ) {}

        const ref = Ref.make(
          "test/mod",
          FunctionSpec.publicQuery({
            name: "get",
            returns: () => Schema.String,
            error: () => {
              MutableRef.set(specErrorBuilt, true);
              return NotFound;
            },
          }),
          [{ spec: Gate, options: undefined }],
        );

        Ref.encodeArgsSync(ref, {});
        Ref.decodeReturnsSync(ref, "value");

        Assert.strictEquals(MutableRef.get(specErrorBuilt), false);
        Assert.strictEquals(MutableRef.get(middlewareErrorBuilt), false);

        const decoded = Ref.decodeErrorOption(ref, { _tag: "Blocked" });

        Assert.strictEquals(Option.isSome(decoded), true);
        Assert.strictEquals(MutableRef.get(specErrorBuilt), true);
        Assert.strictEquals(MutableRef.get(middlewareErrorBuilt), true);
      },
    );
  });

  yield* Test.suite("make with middleware options")(function* () {
    const query = FunctionSpec.publicQuery({
      name: "get",
      returns: () => Schema.String,
    });

    yield* Test.fn(
      "derives middleware specs from ordered attachments without forcing schemas",
    )(() => {
      const optionsBuilt = MutableRef.make(false);
      const errorBuilt = MutableRef.make(false);
      class Blocked extends Schema.TaggedError<Blocked>()("Blocked", {}) {}
      class Policy extends MiddlewareSpec.MiddlewareSpec<Policy>()("Policy", {
        options: () => {
          MutableRef.set(optionsBuilt, true);
          return Schema.Struct({ enabled: Schema.Boolean });
        },
        error: () => {
          MutableRef.set(errorBuilt, true);
          return Blocked;
        },
        functionTypes: { query: true, mutation: false, action: false },
      }) {}
      const ref = Ref.make(
        "policies",
        query.middleware(Policy, { enabled: false }),
        [{ spec: Policy, options: { enabled: true } }],
      );

      Assert.equals(ref.middlewareSpecs, [Policy, Policy]);
      Assert.equals(
        ref.middlewareSpecs,
        Array.map(ref.middlewareAttachments, ({ spec }) => spec),
      );
      Assert.strictEquals(Ref.hasErrorSchema(ref), true);
      Assert.strictEquals(MutableRef.get(optionsBuilt), false);
      Assert.strictEquals(MutableRef.get(errorBuilt), false);
    });

    yield* Test.fn(
      "retains client-safe resolver values without serializing them",
    )(() => {
      class Resource extends MiddlewareSpec.MiddlewareSpec<Resource>()(
        "Resource",
        {
          options: () =>
            Schema.Struct({
              resolve: Schema.declare<(args: unknown) => string>(
                (value): value is (args: unknown) => string =>
                  typeof value === "function",
              ),
              tolerateMissing: Schema.Boolean,
            }),
          functionTypes: { query: true, mutation: false, action: false },
        },
      ) {}
      const options = {
        resolve: (_args: unknown) => "resource-id",
        tolerateMissing: true,
      };
      const ref = Ref.make("resources", query.middleware(Resource, options));
      Assert.strictEquals(ref.middlewareAttachments[0]?.options, options);
      expectTypeOf<Ref.Error<typeof ref>>().toBeNever();
    });
  });
});
