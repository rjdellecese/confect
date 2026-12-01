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
import { getFunctionName, makeFunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  assert,
  describe,
  expect,
  expectTypeOf,
  it,
  test,
} from "@effect/vitest";
import { vi } from "vitest";

import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as PaginationOptions from "@confect/core/PaginationOptions";
import * as PaginationResult from "@confect/core/PaginationResult";
import * as Ref from "@confect/core/Ref";
import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";

describe("isRef", () => {
  const confect = Ref.make(
    "notes",
    FunctionSpec.publicQuery({ name: "list", returns: () => Schema.String }),
  );
  const convex = Ref.fromFunctionReference(
    makeFunctionReference<"query">("notes:list"),
  );
  const convexFromSpec = Ref.make(
    "notes",
    FunctionSpec.convexPublicQuery<
      RegisteredQuery<"public", Record<never, never>, string>
    >()("list"),
  );

  test("recognizes both provenances and narrows unknown values", () => {
    expect(Ref.isRef(confect)).toBe(true);
    expect(Ref.isRef(convex)).toBe(true);
    expect(Ref.isRef(convexFromSpec)).toBe(true);
    expect(confect[Ref.TypeId]).toBe(Ref.TypeId);
    expect(convex[Ref.TypeId]).toBe(Ref.TypeId);
    expect(convexFromSpec[Ref.TypeId]).toBe(Ref.TypeId);
    const value: unknown = confect;
    assert(Ref.isRef(value));
    expectTypeOf(value).toEqualTypeOf<Ref.Any>();
    expect(value.convexFunctionName).toBe("notes:list");
  });

  test("rejects non-references and namespaces with reference-like keys", () => {
    for (const value of [
      null,
      undefined,
      "notes:list",
      {},
      { convexFunctionName: "notes:list" },
      { _tag: "Confect", convexFunctionName: "notes:list" },
      { _tag: "Convex", convexFunctionName: "notes:list" },
      { _tag: "Unknown", convexFunctionName: "notes:list" },
      { _tag: "Convex", convexFunctionName: 1 },
      { _tag: "Confect" },
      { convexFunctionName: confect, _tag: convex },
    ]) {
      expect(Ref.isRef(value)).toBe(false);
    }
  });
});

describe("make", () => {
  it("preserves the spec's runtime, function type, and visibility", () => {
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

  test("preserves inline client inference for omitted query arguments", () => {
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

  test("constructs references without forcing lazy schemas", () => {
    const args = vi.fn<() => { count: typeof Schema.FiniteFromString }>(() => ({
      count: Schema.FiniteFromString,
    }));
    const returns = vi.fn<() => typeof Schema.FiniteFromString>(
      () => Schema.FiniteFromString,
    );
    const error = vi.fn<() => typeof Schema.String>(() => Schema.String);
    const spec = FunctionSpec.publicQuery({
      name: "count",
      args,
      returns,
      error,
    });
    const ref = Ref.make("queries", spec);
    const refWithAttachments = Ref.make("queries", spec, []);

    expectTypeOf(ref).toEqualTypeOf<Ref.FromFunctionSpec<typeof spec>>();
    expect(Ref.getConvexFunctionName(ref)).toBe("queries:count");
    expect(Ref.getConvexFunctionName(refWithAttachments)).toBe("queries:count");
    expect(Ref.hasErrorSchema(ref)).toBe(true);
    expect("error" in ref).toBe(true);
    expect(args).not.toHaveBeenCalled();
    expect(returns).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(ref.args).toBe(spec.functionProvenance.args);
    expect(ref.returns).toBe(spec.functionProvenance.returns);
    expect(error).not.toHaveBeenCalled();
    expect(ref.error).toBe(spec.functionProvenance.error);
    expect(args).toHaveBeenCalledTimes(1);
    expect(returns).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("runWithCodec", () => {
  class NotFound extends Schema.TaggedError<
    NotFound,
    { readonly brand: unique symbol }
  >()("NotFound", {
    id: Schema.String,
  }) {}

  class TransportFailure extends Schema.TaggedError<
    TransportFailure,
    { readonly brand: unique symbol }
  >()("TransportFailure", {
    cause: Schema.Unknown,
  }) {}

  const ref = Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "count",
      args: () => ({ count: Schema.FiniteFromString }),
      returns: () => Schema.FiniteFromString,
      error: () => NotFound,
    }),
  );

  it.effect(
    "defers encoding and invocation and repeats the codec workflow",
    () =>
      Effect.gen(function* () {
        const readCount = vi.fn<() => number>(() => 1);
        const invoke = vi.fn<() => Promise<string>>(() => Promise.resolve("2"));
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
        expect(readCount).not.toHaveBeenCalled();
        expect(invoke).not.toHaveBeenCalled();
        const result1 = yield* effect;
        expect(result1).toBe(2);
        readCount.mockReturnValue(3);
        const result2 = yield* effect;
        expect(result2).toBe(2);
        expect(invoke).toHaveBeenNthCalledWith(
          1,
          Ref.getFunctionReference(ref),
          { count: "1" },
        );
        expect(invoke).toHaveBeenNthCalledWith(
          2,
          Ref.getFunctionReference(ref),
          { count: "3" },
        );
      }),
  );

  it.effect("preserves typed Convex failures", () =>
    Effect.gen(function* () {
      const effect = Ref.runWithCodec(ref, { count: 1 }, () =>
        Promise.reject(new ConvexError({ _tag: "NotFound", id: "abc" })),
      );
      const error = yield* Effect.flip(effect);
      expect(error).toEqual(NotFound.make({ id: "abc" }));
    }),
  );

  it.effect("infers and preserves the caller's unknown-error mapping", () =>
    Effect.gen(function* () {
      const rejection = new Error("offline");
      const effect = Ref.runWithCodec(
        ref,
        { count: 1 },
        () => Promise.reject(rejection),
        (cause) => TransportFailure.make({ cause }),
      );
      expectTypeOf(effect).toEqualTypeOf<
        Effect.Effect<number, NotFound | TransportFailure | Schema.SchemaError>
      >();
      const error = yield* Effect.flip(effect);
      expect(error).toEqual(TransportFailure.make({ cause: rejection }));
    }),
  );
});

describe("FunctionReference", () => {
  test("public query", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.publicQuery>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"query", "public">
    >();
  });

  test("internal query", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.internalQuery>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"query", "internal">
    >();
  });

  test("public mutation", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.publicMutation>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"mutation", "public">
    >();
  });

  test("internal mutation", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.internalMutation>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"mutation", "internal">
    >();
  });

  test("public action", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.publicAction>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"action", "public">
    >();
  });

  test("internal action", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.internalAction>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"action", "internal">
    >();
  });

  test("public node action", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.publicNodeAction>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"action", "public">
    >();
  });

  test("internal node action", () => {
    type Ref_ = Ref.FromFunctionSpec<
      ReturnType<typeof FunctionSpec.internalNodeAction>
    >;
    expectTypeOf<Ref.FunctionReference<Ref_>>().toEqualTypeOf<
      FunctionReference<"action", "internal">
    >();
  });

  test("preserves args and returns", () => {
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

  test("empty args", () => {
    const _spec = FunctionSpec.internalMutation({
      name: "reset",
      returns: () => Schema.Void,
    });
    type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
    expectTypeOf<Ref.Args<Ref_>>().toEqualTypeOf<Record<never, never>>();
    expectTypeOf<Ref.Returns<Ref_>>().toEqualTypeOf<void>();
  });

  test("AnyConfect", () => {
    expectTypeOf<Ref.Args<Ref.AnyConfect>>().toBeAny();
    expectTypeOf<Ref.Returns<Ref.AnyConfect>>().toBeAny();
    expectTypeOf<Ref.Error<Ref.AnyConfect>>().toBeAny();
    expectTypeOf<Ref.ArgsSchema<Ref.AnyConfect>>().toExtend<
      Schema.Codec<any, any>
    >();
  });

  test("AnyPaginatedQuery", () => {
    expectTypeOf<Ref.AnyPaginatedQuery>().not.toBeNever();
    expectTypeOf<Ref.AnyPaginatedQuery>().toExtend<Ref.AnyQuery>();
    expectTypeOf<Ref.AnyPublicPaginatedQuery>().toExtend<Ref.AnyPaginatedQuery>();
    expectTypeOf<Ref.FunctionReference<Ref.AnyPaginatedQuery>>().toEqualTypeOf<
      FunctionReference<"query", FunctionVisibility>
    >();
  });

  test("AnyConfect public refs", () => {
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

  test("Ref preserves its value types", () => {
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

  test("AnyQuery", () => {
    expectTypeOf<Ref.FunctionReference<Ref.AnyQuery>>().toEqualTypeOf<
      FunctionReference<"query", FunctionVisibility>
    >();
  });

  test("AnyMutation", () => {
    expectTypeOf<Ref.FunctionReference<Ref.AnyMutation>>().toEqualTypeOf<
      FunctionReference<"mutation", FunctionVisibility>
    >();
  });

  test("AnyAction", () => {
    expectTypeOf<Ref.FunctionReference<Ref.AnyAction>>().toEqualTypeOf<
      FunctionReference<"action", FunctionVisibility>
    >();
  });
});

describe("OptionalArgs", () => {
  test("optional tuple when args are empty", () => {
    const _spec = FunctionSpec.publicQuery({
      name: "list",
      returns: () => Schema.Void,
    });
    type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
    expectTypeOf<Ref.OptionalArgs<Ref_>>().toEqualTypeOf<
      [args?: Record<never, never>]
    >();
  });

  test("required tuple when args have keys", () => {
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

describe("getFunctionReference", () => {
  const ref = Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "list",
      returns: () => Schema.Void,
    }),
  );

  test("returns a reference for the ref's Convex function name", () => {
    const reference = Ref.getFunctionReference(ref);
    expect(getFunctionName(reference)).toBe("notes:list");
    expect(Ref.getFunctionReference(ref)).toBe(reference);
  });

  test("distinct function names produce distinct references", () => {
    const other = Ref.make(
      "notes",
      FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.Void,
      }),
    );

    expect(Ref.getFunctionReference(ref)).not.toBe(
      Ref.getFunctionReference(other),
    );
  });
});

describe("Error type extraction", () => {
  test("no error schema means Error is never", () => {
    const _spec = FunctionSpec.publicMutation({
      name: "create",
      args: () => ({ name: Schema.String }),
      returns: () => Schema.Void,
    });
    type Ref_ = Ref.FromFunctionSpec<typeof _spec>;
    expectTypeOf<Ref.Error<Ref_>>().toEqualTypeOf<never>();
  });

  test("error schema extracts the error type", () => {
    class NotFound extends Schema.TaggedError<
      NotFound,
      { readonly brand: unique symbol }
    >()("NotFound", {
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

  test("union error schema extracts the union type", () => {
    class NotFound extends Schema.TaggedError<
      NotFound,
      { readonly brand: unique symbol }
    >()("NotFound", {
      id: Schema.String,
    }) {}
    class Forbidden extends Schema.TaggedError<
      Forbidden,
      { readonly brand: unique symbol }
    >()("Forbidden", {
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

describe("isConvexError", () => {
  test("returns true for ConvexError instances", () => {
    const error = new ConvexError({ code: "NOT_FOUND" });
    expect(Ref.isConvexError(error)).toBe(true);
  });

  test("returns false for plain errors", () => {
    expect(Ref.isConvexError(new Error("oops"))).toBe(false);
  });

  test("returns false for non-errors", () => {
    expect(Ref.isConvexError("string")).toBe(false);
    expect(Ref.isConvexError(null)).toBe(false);
    expect(Ref.isConvexError(undefined)).toBe(false);
  });
});

describe("decodeError", () => {
  it.effect("decodes error data using the error schema", () =>
    Effect.gen(function* () {
      class NotFound extends Schema.TaggedError<
        NotFound,
        { readonly brand: unique symbol }
      >()("NotFound", {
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
      expect(decoded).toBeInstanceOf(NotFound);
      expect(decoded.id).toBe("abc");

      const failure = yield* Effect.flip(
        Ref.decodeError(ref, { _tag: "NotFound" }),
      );
      expect(Schema.isSchemaError(failure)).toBe(true);
    }),
  );

  it.effect("returns None when the ref has no error schema", () =>
    Effect.gen(function* () {
      const spec = FunctionSpec.publicMutation({
        name: "create",
        returns: () => Schema.Void,
      });
      const ref = Ref.make("test/mod", spec);

      const result = yield* Ref.decodeError(ref, { anything: "goes" });
      expect(Option.isNone(result)).toBe(true);
    }),
  );
});

describe("decodeErrorOption", () => {
  class NotFound extends Schema.TaggedError<
    NotFound,
    { readonly brand: unique symbol }
  >()("NotFound", {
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

  test("decodes error data matching the error schema", () => {
    const decoded = Ref.decodeErrorOption(refWithError, {
      _tag: "NotFound",
      id: "abc",
    });

    expect(Option.isSome(decoded)).toBe(true);
    expect(Option.getOrThrow(decoded)).toBeInstanceOf(NotFound);
  });

  test("returns None—rather than throwing—for data that does not match", () => {
    // Convex raises its own `ConvexError`s (this is the shape of a pagination
    // `InvalidCursor`), which never match a user-declared error schema.
    // Throwing here would replace the real error with an opaque `ParseError`,
    // so callers could never surface the original.
    const decoded = Ref.decodeErrorOption(refWithError, {
      isConvexSystemError: true,
      paginationError: "InvalidCursor",
    });

    expect(Option.isNone(decoded)).toBe(true);
  });

  test("returns None when the ref has no error schema", () => {
    const ref = Ref.make(
      "test/mod",
      FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.Void,
      }),
    );

    expect(
      Option.isNone(Ref.decodeErrorOption(ref, { anything: "goes" })),
    ).toBe(true);
  });
});

describe("decodeErrorOrElse", () => {
  class NotFound extends Schema.TaggedError<
    NotFound,
    { readonly brand: unique symbol }
  >()("NotFound", {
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

  test("decodes a ConvexError into the typed error when the schema matches", () => {
    const handler = Ref.decodeErrorOrElse(refWithSchema, () => "FALLBACK");
    const decoded = handler(new ConvexError({ _tag: "NotFound", id: "abc" }));
    expect(decoded).toBeInstanceOf(NotFound);
    expect(decoded).toHaveProperty("id", "abc");
  });

  test("calls the fallback for a non-ConvexError input", () => {
    const handler = Ref.decodeErrorOrElse(
      refWithSchema,
      (e) => `wrapped:${String(e)}`,
    );
    const original = new Error("network down");
    expect(handler(original)).toBe(`wrapped:${String(original)}`);
  });

  test("calls the fallback with the original ConvexError when the ref has no error schema", () => {
    const fallback = vi.fn<(error: unknown) => string>(() => "fallback");
    const handler = Ref.decodeErrorOrElse(refWithoutSchema, fallback);
    const convexError = new ConvexError({ _tag: "Anything", id: "abc" });

    expect(handler(convexError)).toBe("fallback");
    expect(fallback).toHaveBeenCalledExactlyOnceWith(convexError);
  });
});

describe("hasErrorSchema", () => {
  test("returns true for Confect ref with an error schema", () => {
    class NotFound extends Schema.TaggedError<
      NotFound,
      { readonly brand: unique symbol }
    >()("NotFound", {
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

    expect(Ref.hasErrorSchema(ref)).toBe(true);
  });

  test("returns false for Confect ref without an error schema", () => {
    const ref = Ref.make(
      "test/mod",
      FunctionSpec.publicMutation({
        name: "create",
        returns: () => Schema.Void,
      }),
    );

    expect(Ref.hasErrorSchema(ref)).toBe(false);
  });

  test("returns false for Convex-provenance ref", () => {
    const convexSpec =
      FunctionSpec.convexPublicMutation<
        RegisteredMutation<"public", Record<string, never>, null>
      >()("enqueue");
    const ref = Ref.make("workpool", convexSpec);

    expect(Ref.hasErrorSchema(ref)).toBe(false);
  });
});

const checkPaginatedQuery = <Query extends Ref.AnyPublicPaginatedQuery>(
  ref: Query,
) => ref;
describe("paginated queries", () => {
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

  describe("AnyPublicPaginatedQuery", () => {
    test("projects decoded pagination arguments and items", () => {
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
      expectTypeOf<Ref.PaginatedArgs<typeof optional>>().toEqualTypeOf<{
        readonly count: number;
        readonly label?: string;
      }>();
      expectTypeOf<Ref.PaginatedItem<typeof optional>>().toEqualTypeOf<{
        readonly value: number;
      }>();
      expectTypeOf<
        Ref.PaginatedArgs<typeof convexPaginatedRef>
      >().toEqualTypeOf<Record<string, never>>();
      expectTypeOf<
        Ref.PaginatedItem<typeof convexPaginatedRef>
      >().toEqualTypeOf<{ value: number }>();
    });

    test("constructs visibility through the shared Ref parameter", () => {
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
    });

    test("retains pagination constraints instead of erasing them with any", () => {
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

    test("accepts internal pagination without widening public visibility", () => {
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
      expectTypeOf(internal).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
      expectTypeOf(nativeInternal).not.toExtend<Ref.AnyPublicPaginatedQuery>();
      expectTypeOf(
        convexPaginatedRef,
      ).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
    });

    test("rejects ordinary queries and malformed pagination args or results", () => {
      const ordinary = Ref.make(
        "notes",
        FunctionSpec.publicQuery({
          name: "count",
          returns: () => Schema.Finite,
        }),
      );
      expectTypeOf(ordinary).not.toExtend<Ref.AnyPaginatedQuery>();
      expectTypeOf(ordinary).not.toExtend<Ref.AnyPublicPaginatedQuery>();
      expectTypeOf(ordinary).not.toExtend<Ref.AnyConfectPublicPaginatedQuery>();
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
        NativeQuery<{ paginationOpts?: ConvexPaginationOptions }, ValidReturns>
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
        NativeQuery<ValidArgs, { page: Array<number>; continueCursor: string }>
      >().not.toExtend<Ref.AnyPaginatedQuery>();
      expectTypeOf<
        NativeQuery<
          ValidArgs,
          { page: Array<number>; isDone: boolean; continueCursor: number }
        >
      >().not.toExtend<Ref.AnyPaginatedQuery>();
    });

    test("preserves decoded generic arguments and items through the canonical constraint", () => {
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

    test("is satisfied by a constructor-built paginated query ref", () => {
      expectTypeOf(paginatedRef).toExtend<Ref.AnyPublicPaginatedQuery>();
    });

    test("is satisfied by a paginated query ref with an error schema", () => {
      class PaginationFailed extends Schema.TaggedError<
        PaginationFailed,
        { readonly brand: unique symbol }
      >()("PaginationFailed", {}) {}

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

    test("is satisfied by a Convex-provenance paginated query ref", () => {
      expectTypeOf(convexPaginatedRef).toExtend<Ref.AnyPublicPaginatedQuery>();
    });
  });

  describe("decodePaginationPageSync", () => {
    test("decodes a page via the ref's item schema", () => {
      const decoded = Ref.decodePaginationPageSync(paginatedRef, [
        { value: "1" },
        { value: "2" },
      ]);

      expect(decoded).toEqual([{ value: 1 }, { value: 2 }]);
    });

    test("throws a constructor-pointing error for a hand-rolled paginated ref", () => {
      expect(() =>
        Ref.decodePaginationPageSync(handRolledRef, [{ value: "1" }]),
      ).toThrow(/was not built with .*publicPaginatedQuery/);
    });

    test("passes the page through unchanged for a Convex-provenance ref", () => {
      const page = [{ value: 1 }];

      expect(Ref.decodePaginationPageSync(convexPaginatedRef, page)).toBe(page);
    });
  });

  describe("encodePaginatedQueryArgsSync", () => {
    test("encodes args via the user-args schema", () => {
      expect(
        Ref.encodePaginatedQueryArgsSync(paginatedRef, { count: 42 }),
      ).toEqual({ count: "42" });
    });

    test("drops a stray paginationOpts key instead of sending it", () => {
      const args = {
        count: 42,
        paginationOpts: { numItems: 50, cursor: null },
      };
      const encoded = Ref.encodePaginatedQueryArgsSync(paginatedRef, args);

      expect(encoded).toEqual({ count: "42" });
    });

    test("throws a constructor-pointing error for a hand-rolled paginated ref", () => {
      expect(() =>
        Ref.encodePaginatedQueryArgsSync(handRolledRef, { count: 42 }),
      ).toThrow(/was not built with .*publicPaginatedQuery/);
    });

    test("passes args through unchanged for a Convex-provenance ref", () => {
      const args = {};

      expect(Ref.encodePaginatedQueryArgsSync(convexPaginatedRef, args)).toBe(
        args,
      );
    });
  });
});

describe("ConvexRef", () => {
  test("carries no codec schemas or middleware surface", () => {
    expectTypeOf<
      Extract<
        keyof Ref.ConvexRef<any, any, any, any>,
        "args" | "returns" | "error" | "kind" | "middlewareSpecs"
      >
    >().toBeNever();
  });
});

describe("error schema laziness at decode time", () => {
  test("forces error schema thunks only when an error is decoded", () => {
    const specErrorBuilt = MutableRef.make(false);
    const middlewareErrorBuilt = MutableRef.make(false);

    class NotFound extends Schema.TaggedError<
      NotFound,
      { readonly brand: unique symbol }
    >()("NotFound", {}) {}
    class Blocked extends Schema.TaggedError<
      Blocked,
      { readonly brand: unique symbol }
    >()("Blocked", {}) {}

    class Gate extends MiddlewareSpec.MiddlewareSpec<Gate>()("LazyDecodeGate", {
      functionTypes: { query: true, mutation: true, action: true },
      error: () => {
        MutableRef.set(middlewareErrorBuilt, true);
        return Blocked;
      },
    }) {}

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

    expect(MutableRef.get(specErrorBuilt)).toBe(false);
    expect(MutableRef.get(middlewareErrorBuilt)).toBe(false);

    const decoded = Ref.decodeErrorOption(ref, { _tag: "Blocked" });

    expect(Option.isSome(decoded)).toBe(true);
    expect(MutableRef.get(specErrorBuilt)).toBe(true);
    expect(MutableRef.get(middlewareErrorBuilt)).toBe(true);
  });
});

describe("make with middleware options", () => {
  const query = FunctionSpec.publicQuery({
    name: "get",
    returns: () => Schema.String,
  });

  it("derives middleware specs from ordered attachments without forcing schemas", () => {
    const optionsBuilt = MutableRef.make(false);
    const errorBuilt = MutableRef.make(false);
    class Blocked extends Schema.TaggedError<
      Blocked,
      { readonly brand: unique symbol }
    >()("Blocked", {}) {}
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

    expect(ref.middlewareSpecs).toEqual([Policy, Policy]);
    expect(ref.middlewareSpecs).toEqual(
      Array.map(ref.middlewareAttachments, ({ spec }) => spec),
    );
    expect(Ref.hasErrorSchema(ref)).toBe(true);
    expect(MutableRef.get(optionsBuilt)).toBe(false);
    expect(MutableRef.get(errorBuilt)).toBe(false);
  });

  it("retains client-safe resolver values without serializing them", () => {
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
    expect(ref.middlewareAttachments[0]?.options).toBe(options);
    expectTypeOf<Ref.Error<typeof ref>>().toBeNever();
  });
});
