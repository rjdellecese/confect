import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import type * as MiddlewareAttachment from "@confect/core/MiddlewareAttachment";
import * as Schema from "effect/Schema";
import type * as FunctionProvenance from "@confect/core/FunctionProvenance";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Ref from "@confect/core/Ref";

declare const ServicefulString: Schema.Codec<string, string, "RequiredService">;
export default Test.root("FunctionSpec")(function* () {
  yield* Test.suite("isFunctionSpec")(function* () {
    yield* Test.fn("checks whether a value is a function spec")(() => {
      const functionSpec: unknown = FunctionSpec.publicQuery({
        name: "myFunction",
        returns: () => Schema.String,
      });

      Assert.strictEquals(FunctionSpec.isFunctionSpec(functionSpec), true);
      Assert.strictEquals(
        FunctionSpec.isFunctionSpec({ name: "myFunction" }),
        false,
      );
    });
  });

  yield* Test.fn(
    "projects the execution, visibility, and provenance of a spec",
  )(() => {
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

  yield* Test.fn("excludes only the function with the specified name")(() => {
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

  yield* Test.suite("make")(function* () {
    yield* Test.fn("defaults omitted args to an empty field map")(() => {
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
      assert.deepStrictEqual(spec.functionProvenance.args.fields, {});
    });

    yield* Test.fn("keeps erased Confect specs safely generic")(() => {
      expectTypeOf<FunctionSpec.Args<FunctionSpec.AnyConfect>>().toBeAny();
      expectTypeOf<FunctionSpec.Returns<FunctionSpec.AnyConfect>>().toBeAny();
      expectTypeOf<FunctionSpec.Error<FunctionSpec.AnyConfect>>().toBeAny();
      expectTypeOf<FunctionSpec.ArgsSchema<FunctionSpec.AnyConfect>>().toExtend<
        Schema.Codec<any, any>
      >();
      expectTypeOf<
        FunctionSpec.ReturnsSchema<FunctionSpec.AnyConfect>
      >().toExtend<Schema.Codec<any, any>>();
      expectTypeOf<
        FunctionSpec.ErrorSchema<FunctionSpec.AnyConfect>
      >().toExtend<Schema.Codec<any, any>>();
    });

    yield* Test.fn("extracts no error schema when none is declared")(() => {
      const spec = FunctionSpec.publicQuery({
        name: "withoutError",
        returns: () => Schema.String,
      });

      expectTypeOf<FunctionSpec.ErrorSchema<typeof spec>>().toBeNever();
      expectTypeOf<FunctionSpec.Error<typeof spec>>().toBeNever();
    });

    yield* Test.fn("only accepts context-free struct fields as args")(() => {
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

    for (const name of ["123", "if", "schema"]) {
      yield* Test.fn(`rejects the invalid function name ${name}`)(() => {
        assert.throws(
          () =>
            FunctionSpec.publicQuery({ name, returns: () => Schema.String }),
          `Expected a valid Confect function identifier, but received: "${name}".`,
        );
      });
    }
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
  yield* Test.suite("laziness invariant")(function* () {
    yield* Test.fn("defers all schema callbacks until their getters are read")(
      () => {
        const args = Spy.make<() => { tracked: typeof Schema.Boolean }>(() => ({
          tracked: Schema.Boolean,
        }));
        const returns = Spy.make<() => typeof Schema.Null>(() => Schema.Null);
        const error = Spy.make<() => typeof Schema.String>(() => Schema.String);
        const spec = FunctionSpec.publicQuery({
          name: "tracked",
          args,
          returns,
          error,
        });

        Assert.strictEquals(Spy.calls(args).length, 0);
        Assert.strictEquals(Spy.calls(returns).length, 0);
        Assert.strictEquals(Spy.calls(error).length, 0);
        const first = spec.functionProvenance.args;
        Assert.strictEquals(spec.functionProvenance.args, first);
        Assert.strictEquals(Spy.calls(args).length, 1);
        Assert.strictEquals(Spy.calls(returns).length, 0);
        Assert.strictEquals(Spy.calls(error).length, 0);
      },
    );

    yield* Test.fn(
      "a spec without an error schema reports no error without defining the key",
    )(() => {
      const spec = FunctionSpec.publicQuery({
        name: "noError",
        returns: () => Schema.Null,
      });
      const ref = Ref.make("ns", spec);

      Assert.strictEquals(Ref.hasErrorSchema(ref), false);
      Assert.strictEquals("error" in spec.functionProvenance, false);
    });
  });

  yield* Test.suite("paginated queries")(function* () {
    const item = Schema.Struct({ value: Schema.FiniteFromString });

    yield* Test.suite("laziness invariant")(function* () {
      yield* Test.fn(
        "exposes the kind and error presence without forcing any schema",
      )(() => {
        const args = Spy.make<() => { tracked: typeof Schema.Boolean }>(() => ({
          tracked: Schema.Boolean,
        }));
        const getItem = Spy.make<() => typeof item>(() => item);
        const error = Spy.make<() => typeof Schema.String>(() => Schema.String);
        const spec = FunctionSpec.publicPaginatedQuery({
          name: "tracked",
          args,
          item: getItem,
          error,
        });

        Assert.strictEquals(spec.functionProvenance.kind._tag, "Paginated");
        Assert.strictEquals(Ref.hasErrorSchema(Ref.make("ns", spec)), true);
        Assert.strictEquals(Spy.calls(args).length, 0);
        Assert.strictEquals(Spy.calls(getItem).length, 0);
        Assert.strictEquals(Spy.calls(error).length, 0);
        const first = spec.functionProvenance.args;
        Assert.strictEquals(spec.functionProvenance.args, first);
        Assert.strictEquals(Spy.calls(args).length, 1);
        Assert.strictEquals(Spy.calls(getItem).length, 0);
        Assert.strictEquals(Spy.calls(error).length, 0);
      });

      yield* Test.fn("a standard spec's kind is Standard")(() => {
        const spec = FunctionSpec.publicQuery({
          name: "list",
          returns: () => Schema.Null,
        });

        Assert.strictEquals(spec.functionProvenance.kind._tag, "Standard");
      });
    });

    yield* Test.suite("composed schemas")(function* () {
      yield* Test.fn("composes `paginationOpts` into the args schema")(() => {
        const spec = FunctionSpec.publicPaginatedQuery({
          name: "listPaginated",
          args: () => ({ author: Schema.String }),
          item: () => item,
        });

        const args = spec.functionProvenance.args;
        Assert.equals(Record.keys(args.fields), ["author", "paginationOpts"]);
      });

      yield* Test.fn(
        "defaults to paginationOpts-only args when `args` is omitted",
      )(() => {
        const spec = FunctionSpec.publicPaginatedQuery({
          name: "listPaginated",
          item: () => item,
        });

        const args = spec.functionProvenance.args;
        Assert.equals(Record.keys(args.fields), ["paginationOpts"]);
      });

      yield* Test.fn(
        "composes the returns schema as a PaginationResult of the item",
      )(() => {
        const spec = FunctionSpec.publicPaginatedQuery({
          name: "listPaginated",
          item: () => item,
        });

        const returns = spec.functionProvenance.returns;
        Assert.equals(Record.keys(returns.fields), [
          "page",
          "isDone",
          "continueCursor",
          "splitCursor",
          "pageStatus",
        ]);
      });

      yield* Test.fn(
        "throws when the user args schema declares paginationOpts",
      )(() => {
        const spec = FunctionSpec.publicPaginatedQuery({
          name: "listPaginated",
          // @ts-expect-error—paginationOpts must not be declared in user args
          args: () => ({
            paginationOpts: Schema.Struct({ numItems: Schema.Finite }),
          }),
          item: () => item,
        });

        assert.throws(
          () => spec.functionProvenance.args,
          new Error(
            "A paginated query's args schema must not declare `paginationOpts`—it is added automatically from the `PaginationOptions` schema",
          ),
        );
      });
    });

    yield* Test.suite("types")(function* () {
      yield* Test.fn("derives Args/Returns/Error from the composed schemas")(
        () => {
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
          expectTypeOf<
            FunctionSpec.Args<Spec>["author"]
          >().toEqualTypeOf<string>();
          expectTypeOf<
            FunctionSpec.ArgsSchema<Spec>["fields"]["author"]
          >().toEqualTypeOf<typeof Schema.String>();
          expectTypeOf<
            FunctionSpec.Returns<Spec>["page"][number]
          >().toEqualTypeOf<{
            readonly value: number;
          }>();
          expectTypeOf<FunctionSpec.Error<Spec>>().toEqualTypeOf<string>();
          expectTypeOf<
            FunctionSpec.EncodedReturns<Spec>["page"][number]
          >().toEqualTypeOf<{ readonly value: string }>();
        },
      );
    });
  });

  yield* Test.suite("middleware options")(function* () {
    class AccessDenied extends Schema.TaggedError<AccessDenied>()(
      "AccessDenied",
      {},
    ) {}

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

    yield* Test.fn("requires exactly the declared attachment options")(() => {
      const attached = query
        .middleware(RequireRole, { roles: ["Internal"] })
        .middleware(Observe);
      expectTypeOf<
        FunctionSpec.MiddlewareSpecs<typeof attached>
      >().toEqualTypeOf<typeof RequireRole | typeof Observe>();
      // @ts-expect-error - RequireRole requires an options object
      query.middleware(RequireRole);
      // @ts-expect-error - Unknown is not a declared role
      query.middleware(RequireRole, { roles: ["Unknown"] });
      // @ts-expect-error - the roles field is required
      query.middleware(RequireRole, {});
      // @ts-expect-error - Observe does not accept options
      query.middleware(Observe, {});
    });

    yield* Test.fn(
      "keeps attachment values independent without mutating the spec or builder",
    )(() => {
      const internal = query.middleware(RequireRole, { roles: ["Internal"] });
      const buyer = query.middleware(RequireRole, { roles: ["Buyer"] });
      Assert.equals(internal.middlewareAttachments[0]?.options, {
        roles: ["Internal"],
      });
      Assert.equals(buyer.middlewareAttachments[0]?.options, {
        roles: ["Buyer"],
      });
      Assert.equals(query.middlewareAttachments, []);
      Assert.equals(internal.middlewareSpecs, [RequireRole]);
      expectTypeOf<MiddlewareSpec.Options<typeof RequireRole>>().toEqualTypeOf<{
        readonly roles: ReadonlyArray<"Internal" | "Buyer">;
      }>();
    });

    yield* Test.fn("preserves optionless members in mixed attachment types")(
      () => {
        const mixed = query
          .middleware(Observe)
          .middleware(RequireRole, { roles: ["Internal"] });

        expectTypeOf<
          (typeof mixed.middlewareAttachments)[number]
        >().toEqualTypeOf<
          | MiddlewareAttachment.MiddlewareAttachment<typeof Observe>
          | MiddlewareAttachment.MiddlewareAttachment<typeof RequireRole>
        >();
        expectTypeOf<
          (typeof mixed.middlewareAttachments)[number]["options"]
        >().toEqualTypeOf<
          MiddlewareSpec.Options<typeof RequireRole> | undefined
        >();
        Assert.equals(
          Array.map(mixed.middlewareAttachments, ({ options }) => options),
          [undefined, { roles: ["Internal"] }],
        );
      },
    );

    yield* Test.fn("derives middleware specs without storing a parallel array")(
      () => {
        const covered = query
          .middleware(RequireRole, { roles: ["Internal"] })
          .middleware(Observe);

        Assert.equals(covered.middlewareSpecs, [RequireRole, Observe]);
        Assert.equals(
          covered.middlewareSpecs,
          Array.map(covered.middlewareAttachments, ({ spec }) => spec),
        );
        Assert.strictEquals(Record.has(covered, "middlewareSpecs"), false);
        Assert.strictEquals(Record.has(query, "middlewareSpecs"), false);
        Assert.equals(query.middlewareSpecs, []);
        Assert.equals(query.middlewareAttachments, []);
      },
    );
  });
});
