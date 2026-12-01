import * as Record from "effect/Record";
import * as Array from "effect/Array";
import type * as MiddlewareAttachment from "@confect/core/MiddlewareAttachment";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Schema from "effect/Schema";
import type * as FunctionProvenance from "@confect/core/FunctionProvenance";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Ref from "@confect/core/Ref";

declare const ServicefulString: Schema.Codec<string, string, "RequiredService">;

describe("isFunctionSpec", () => {
  it("checks whether a value is a function spec", () => {
    const functionSpec: unknown = FunctionSpec.publicQuery({
      name: "myFunction",
      returns: () => Schema.String,
    });

    expect(FunctionSpec.isFunctionSpec(functionSpec)).toBe(true);
    expect(FunctionSpec.isFunctionSpec({ name: "myFunction" })).toBe(false);
  });
});

it("projects the execution, visibility, and provenance of a spec", () => {
  const send = FunctionSpec.internalNodeAction({
    name: "send",
    returns: () => Schema.Void,
  });
  type Spec = typeof send;
  expectTypeOf<
    FunctionSpec.FunctionVisibility<Spec>
  >().toEqualTypeOf<"internal">();
  expectTypeOf<
    FunctionSpec.FunctionProvenance<Spec>["_tag"]
  >().toEqualTypeOf<"Confect">();
  expectTypeOf<FunctionSpec.RuntimeAndFunctionType<Spec>>().toEqualTypeOf<{
    readonly runtime: "Node";
    readonly functionType: "action";
  }>();
  expectTypeOf<FunctionSpec.FunctionType<Spec>>().toEqualTypeOf<"action">();
});

it("excludes only the function with the specified name", () => {
  const get = FunctionSpec.publicQuery({
    name: "get",
    returns: () => Schema.String,
  });
  const set = FunctionSpec.publicMutation({
    name: "set",
    returns: () => Schema.Null,
  });
  expectTypeOf<
    FunctionSpec.ExcludeName<typeof get | typeof set, "get">
  >().toEqualTypeOf<typeof set>();
});

describe("make", () => {
  it("defaults omitted args to an empty field map", () => {
    const spec = FunctionSpec.publicQuery({
      name: "withoutArgs",
      returns: () => Schema.String,
      error: () => Schema.Finite,
    });

    expectTypeOf<FunctionSpec.Args<typeof spec>>().toEqualTypeOf<
      Record<never, never>
    >();
    expectTypeOf<FunctionSpec.EncodedArgs<typeof spec>>().toEqualTypeOf<
      Record<never, never>
    >();
    expectTypeOf<FunctionSpec.ReturnsSchema<typeof spec>>().toEqualTypeOf<
      typeof Schema.String
    >();
    expectTypeOf<FunctionSpec.ErrorSchema<typeof spec>>().toEqualTypeOf<
      typeof Schema.Finite
    >();
    expectTypeOf<FunctionSpec.Error<typeof spec>>().toEqualTypeOf<number>();
    expectTypeOf<
      Ref.OptionalArgs<Ref.FromFunctionSpec<typeof spec>>
    >().toEqualTypeOf<[args?: Record<never, never>]>();
    expect(spec.functionProvenance.args.fields).toStrictEqual({});
  });

  it("keeps erased Confect specs safely generic", () => {
    expectTypeOf<FunctionSpec.Args<FunctionSpec.AnyConfect>>().toBeAny();
    expectTypeOf<FunctionSpec.Returns<FunctionSpec.AnyConfect>>().toBeAny();
    expectTypeOf<FunctionSpec.Error<FunctionSpec.AnyConfect>>().toBeAny();
    expectTypeOf<FunctionSpec.ArgsSchema<FunctionSpec.AnyConfect>>().toExtend<
      Schema.Codec<any, any>
    >();
    expectTypeOf<
      FunctionSpec.ReturnsSchema<FunctionSpec.AnyConfect>
    >().toExtend<Schema.Codec<any, any>>();
    expectTypeOf<FunctionSpec.ErrorSchema<FunctionSpec.AnyConfect>>().toExtend<
      Schema.Codec<any, any>
    >();
  });

  it("extracts no error schema when none is declared", () => {
    const spec = FunctionSpec.publicQuery({
      name: "withoutError",
      returns: () => Schema.String,
    });

    expectTypeOf<FunctionSpec.ErrorSchema<typeof spec>>().toBeNever();
    expectTypeOf<FunctionSpec.Error<typeof spec>>().toBeNever();
  });

  it("only accepts context-free struct fields as args", () => {
    FunctionSpec.publicQuery({
      name: "nonStruct",
      // @ts-expect-error—function args must be a struct field map
      args: () => Schema.String,
      returns: () => Schema.String,
    });
    FunctionSpec.publicQuery({
      name: "serviceful",
      // @ts-expect-error—function args must be synchronously encodable and decodable
      args: () => ({ value: ServicefulString }),
      returns: () => Schema.String,
    });

    expectTypeOf<
      typeof Schema.String
    >().not.toExtend<FunctionProvenance.ArgsFields>();
    expectTypeOf<{
      value: typeof ServicefulString;
    }>().not.toExtend<FunctionProvenance.ArgsFields>();
  });

  it.each(["123", "if", "schema"])(
    "rejects the invalid function name %s",
    (name) => {
      expect(() =>
        FunctionSpec.publicQuery({ name, returns: () => Schema.String }),
      ).toThrow(
        `Expected a valid Confect function identifier, but received: "${name}".`,
      );
    },
  );
});

// LAZINESS INVARIANT—DO NOT REGRESS.
//
// `args` fields and `returns`/`error` schemas are passed as thunks and exposed
// as lazy memoised schema getters so that importing the assembled
// `_generated/spec.ts` (which transitively references every function in the
// project) does not build any schemas at module load. The cold-start win
// depends on two rules:
//
//   1. Constructing a `FunctionSpec` must NOT evaluate any schema thunk.
//   2. Code that only needs to know WHETHER an `error` schema exists must use a
//      key-presence check (`"error" in functionProvenance`) rather than reading
//      `.error`, which would force-build the schema. See `Ref.hasErrorSchema`.
//
// If you are changing `FunctionProvenance`, `FunctionSpec`, or `Ref` and these
// tests fail, do not "fix" them by eagerly reading the schemas—preserve the
// laziness instead.
describe("laziness invariant", () => {
  it("defers all schema callbacks until their getters are read", () => {
    const args = vi.fn<() => { tracked: typeof Schema.Boolean }>(() => ({
      tracked: Schema.Boolean,
    }));
    const returns = vi.fn<() => typeof Schema.Null>(() => Schema.Null);
    const error = vi.fn<() => typeof Schema.String>(() => Schema.String);
    const spec = FunctionSpec.publicQuery({
      name: "tracked",
      args,
      returns,
      error,
    });

    expect(args).not.toHaveBeenCalled();
    expect(returns).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    const first = spec.functionProvenance.args;
    expect(spec.functionProvenance.args).toBe(first);
    expect(args).toHaveBeenCalledTimes(1);
    expect(returns).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("a spec without an error schema reports no error without defining the key", () => {
    const spec = FunctionSpec.publicQuery({
      name: "noError",
      returns: () => Schema.Null,
    });
    const ref = Ref.make("ns", spec);

    expect(Ref.hasErrorSchema(ref)).toBe(false);
    expect("error" in spec.functionProvenance).toBe(false);
  });
});

describe("paginated queries", () => {
  const item = Schema.Struct({ value: Schema.FiniteFromString });

  describe("laziness invariant", () => {
    it("exposes the kind and error presence without forcing any schema", () => {
      const args = vi.fn<() => { tracked: typeof Schema.Boolean }>(() => ({
        tracked: Schema.Boolean,
      }));
      const getItem = vi.fn<() => typeof item>(() => item);
      const error = vi.fn<() => typeof Schema.String>(() => Schema.String);
      const spec = FunctionSpec.publicPaginatedQuery({
        name: "tracked",
        args,
        item: getItem,
        error,
      });

      expect(spec.functionProvenance.kind._tag).toBe("Paginated");
      expect(Ref.hasErrorSchema(Ref.make("ns", spec))).toBe(true);
      expect(args).not.toHaveBeenCalled();
      expect(getItem).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      const first = spec.functionProvenance.args;
      expect(spec.functionProvenance.args).toBe(first);
      expect(args).toHaveBeenCalledTimes(1);
      expect(getItem).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it("a standard spec's kind is Standard", () => {
      const spec = FunctionSpec.publicQuery({
        name: "list",
        returns: () => Schema.Null,
      });

      expect(spec.functionProvenance.kind._tag).toBe("Standard");
    });
  });

  describe("composed schemas", () => {
    it("composes `paginationOpts` into the args schema", () => {
      const spec = FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        args: () => ({ author: Schema.String }),
        item: () => item,
      });

      const args = spec.functionProvenance.args;
      expect(Record.keys(args.fields)).toEqual(["author", "paginationOpts"]);
    });

    it("defaults to paginationOpts-only args when `args` is omitted", () => {
      const spec = FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        item: () => item,
      });

      const args = spec.functionProvenance.args;
      expect(Record.keys(args.fields)).toEqual(["paginationOpts"]);
    });

    it("composes the returns schema as a PaginationResult of the item", () => {
      const spec = FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        item: () => item,
      });

      const returns = spec.functionProvenance.returns;
      expect(Record.keys(returns.fields)).toEqual([
        "page",
        "isDone",
        "continueCursor",
        "splitCursor",
        "pageStatus",
      ]);
    });

    it("throws when the user args schema declares paginationOpts", () => {
      const spec = FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        // @ts-expect-error—paginationOpts must not be declared in user args
        args: () => ({
          paginationOpts: Schema.Struct({ numItems: Schema.Finite }),
        }),
        item: () => item,
      });

      expect(() => spec.functionProvenance.args).toThrow(
        new Error(
          "A paginated query's args schema must not declare `paginationOpts`—it is added automatically from the `PaginationOptions` schema",
        ),
      );
    });
  });

  describe("types", () => {
    it("derives Args/Returns/Error from the composed schemas", () => {
      const _spec = FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        args: () => ({ author: Schema.String }),
        item: () => item,
        error: () => Schema.String,
      });
      type Spec = typeof _spec;

      expectTypeOf<
        FunctionSpec.Args<Spec>["paginationOpts"]["numItems"]
      >().toEqualTypeOf<number>();
      expectTypeOf<FunctionSpec.Args<Spec>["author"]>().toEqualTypeOf<string>();
      expectTypeOf<
        FunctionSpec.ArgsSchema<Spec>["fields"]["author"]
      >().toEqualTypeOf<typeof Schema.String>();
      expectTypeOf<FunctionSpec.Returns<Spec>["page"][number]>().toEqualTypeOf<{
        readonly value: number;
      }>();
      expectTypeOf<FunctionSpec.Error<Spec>>().toEqualTypeOf<string>();
      expectTypeOf<
        FunctionSpec.EncodedReturns<Spec>["page"][number]
      >().toEqualTypeOf<{ readonly value: string }>();
    });
  });
});

describe("middleware options", () => {
  class AccessDenied extends Schema.TaggedError<
    AccessDenied,
    { readonly brand: unique symbol }
  >()("AccessDenied", {}) {}

  class RequireRole extends MiddlewareSpec.MiddlewareSpec<RequireRole>()(
    "RequireRole",
    {
      options: () =>
        Schema.Struct({
          roles: Schema.Array(Schema.Literals(["Internal", "Buyer"])),
        }),
      error: () => AccessDenied,
      functionTypes: { query: true, mutation: true, action: true },
    },
  ) {}

  class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()("Observe", {
    functionTypes: { query: true, mutation: true, action: true },
  }) {}

  const query = FunctionSpec.publicQuery({
    name: "get",
    returns: () => Schema.String,
  });

  it("requires exactly the declared attachment options", () => {
    const attached = query
      .middleware(RequireRole, { roles: ["Internal"] })
      .middleware(Observe);
    expectTypeOf<FunctionSpec.MiddlewareSpecs<typeof attached>>().toEqualTypeOf<
      typeof RequireRole | typeof Observe
    >();
    // @ts-expect-error - RequireRole requires an options object
    query.middleware(RequireRole);
    // @ts-expect-error - Unknown is not a declared role
    query.middleware(RequireRole, { roles: ["Unknown"] });
    // @ts-expect-error - the roles field is required
    query.middleware(RequireRole, {});
    // @ts-expect-error - Observe does not accept options
    query.middleware(Observe, {});
  });

  it("keeps attachment values independent without mutating the spec or builder", () => {
    const internal = query.middleware(RequireRole, { roles: ["Internal"] });
    const buyer = query.middleware(RequireRole, { roles: ["Buyer"] });
    expect(internal.middlewareAttachments[0]?.options).toEqual({
      roles: ["Internal"],
    });
    expect(buyer.middlewareAttachments[0]?.options).toEqual({
      roles: ["Buyer"],
    });
    expect(query.middlewareAttachments).toEqual([]);
    expect(internal.middlewareSpecs).toEqual([RequireRole]);
    expectTypeOf<MiddlewareSpec.Options<typeof RequireRole>>().toEqualTypeOf<{
      readonly roles: ReadonlyArray<"Internal" | "Buyer">;
    }>();
  });

  it("preserves optionless members in mixed attachment types", () => {
    const mixed = query
      .middleware(Observe)
      .middleware(RequireRole, { roles: ["Internal"] });

    expectTypeOf<(typeof mixed.middlewareAttachments)[number]>().toEqualTypeOf<
      | MiddlewareAttachment.MiddlewareAttachment<typeof Observe>
      | MiddlewareAttachment.MiddlewareAttachment<typeof RequireRole>
    >();
    expectTypeOf<
      (typeof mixed.middlewareAttachments)[number]["options"]
    >().toEqualTypeOf<MiddlewareSpec.Options<typeof RequireRole> | undefined>();
    expect(
      Array.map(mixed.middlewareAttachments, ({ options }) => options),
    ).toEqual([undefined, { roles: ["Internal"] }]);
  });

  it("derives middleware specs without storing a parallel array", () => {
    const covered = query
      .middleware(RequireRole, { roles: ["Internal"] })
      .middleware(Observe);

    expect(covered.middlewareSpecs).toEqual([RequireRole, Observe]);
    expect(covered.middlewareSpecs).toEqual(
      Array.map(covered.middlewareAttachments, ({ spec }) => spec),
    );
    expect(Record.has(covered, "middlewareSpecs")).toBe(false);
    expect(Record.has(query, "middlewareSpecs")).toBe(false);
    expect(query.middlewareSpecs).toEqual([]);
    expect(query.middlewareAttachments).toEqual([]);
  });
});
