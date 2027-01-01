import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Array from "effect/Array";
import type * as FunctionProvenance from "@confect/core/FunctionProvenance";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Ref from "@confect/core/Ref";
import * as Context from "effect/Context";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

class CurrentUser extends Context.Service<
  CurrentUser,
  { readonly name: string }
>()("@confect/core/test/MiddlewareSpec.test/CurrentUser") {}

class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
  "NotSignedIn",
  {},
) {}

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

class RequireUser extends MiddlewareSpec.MiddlewareSpec<
  RequireUser,
  { provides: CurrentUser }
>()("RequireUser", {
  error: () => NotSignedIn,
  functionTypes: { query: true, mutation: true, action: true },
}) {}

class MutationOnly extends MiddlewareSpec.MiddlewareSpec<MutationOnly>()(
  "MutationOnly",
  { functionTypes: { query: false, mutation: true, action: false } },
) {}

const query = FunctionSpec.publicQuery({
  name: "getThing",
  returns: () => Schema.String,
});

const queryWithError = FunctionSpec.publicQuery({
  name: "getThingOrFail",
  returns: () => Schema.String,
  error: () => NotFound,
});

const mutation = FunctionSpec.publicMutation({
  name: "setThing",
  returns: () => Schema.Null,
});
export default Test.root("MiddlewareSpec")(function* () {
  yield* Test.suite("`middleware` lives on `Builder`, not `FunctionSpec`")(
    function* () {
      yield* Test.fn("keeps the erased constraint type method-free")(() => {
        expectTypeOf<
          "middleware" extends keyof FunctionSpec.AnyWithProps ? true : false
        >().toEqualTypeOf<false>();
        expectTypeOf<
          "middleware" extends keyof typeof mutation ? true : false
        >().toEqualTypeOf<true>();
      });

      yield* Test.fn(
        "keeps `Extract`-narrowed generics satisfying the erased bound",
      )(() => {
        // This mirrors what `Handler` does and is the reason the method is on
        // `Builder`: narrow a *generic* spec parameter with `Extract`, then hand
        // the result to a type that re-imposes the erased bound. Adding a
        // generic `middleware` method to `FunctionSpec` makes the narrowed
        // `Extract<F, …> & F` stop satisfying that bound, and this alias alone
        // fails to compile (as `Handler.ts` did, with six TS2344s).
        type NeedsErasedBound<F extends FunctionSpec.AnyConfect> =
          FunctionSpec.Returns<F>;

        type LikeHandler<F extends FunctionSpec.AnyWithProps> =
          F extends FunctionSpec.WithFunctionProvenance<
            F,
            FunctionProvenance.AnyConfect
          >
            ? NeedsErasedBound<F>
            : never;

        expectTypeOf<LikeHandler<typeof mutation>>().toEqualTypeOf<null>();
        expectTypeOf<LikeHandler<typeof query>>().toEqualTypeOf<string>();
      });

      yield* Test.fn("still narrows a spec union by name and by function type")(
        () => {
          type Union = typeof query | typeof mutation;

          expectTypeOf<
            FunctionSpec.WithName<Union, "setThing">
          >().toEqualTypeOf<typeof mutation>();
          expectTypeOf<
            FunctionSpec.WithFunctionType<Union, "query">
          >().toEqualTypeOf<typeof query>();
        },
      );
    },
  );

  yield* Test.suite("MiddlewareSpec")(function* () {
    yield* Test.fn("stores the key and the declared function types")(() => {
      Assert.strictEquals(RequireUser.key, "RequireUser");
      assert.deepStrictEqual(RequireUser.functionTypes, {
        query: true,
        mutation: true,
        action: true,
      });
    });

    yield* Test.fn("stores a narrower declaration's function types")(() => {
      assert.deepStrictEqual(MutationOnly.functionTypes, {
        query: false,
        mutation: true,
        action: false,
      });
    });

    yield* Test.fn(
      "installs the error schema lazily, observable via presence checks",
    )(() => {
      const errorBuilt = MutableRef.make(false);

      class Lazy extends MiddlewareSpec.MiddlewareSpec<Lazy>()("Lazy", {
        functionTypes: { query: true, mutation: true, action: true },
        error: () => {
          MutableRef.set(errorBuilt, true);
          return NotSignedIn;
        },
      }) {}

      Assert.strictEquals("error" in Lazy, true);
      Assert.strictEquals(MutableRef.get(errorBuilt), false);

      Assert.strictEquals(Lazy.error, NotSignedIn);
      Assert.strictEquals(MutableRef.get(errorBuilt), true);
    });

    yield* Test.fn(
      "omits the error key entirely when no error schema is declared",
    )(() => {
      Assert.strictEquals("error" in MutationOnly, false);
    });

    yield* Test.fn(
      "extracts Provides, Error, and FunctionTypes at the type level",
    )(() => {
      expectTypeOf<
        MiddlewareSpec.Provides<typeof RequireUser>
      >().toEqualTypeOf<CurrentUser>();
      expectTypeOf<
        MiddlewareSpec.Error<typeof RequireUser>
      >().toEqualTypeOf<NotSignedIn>();
      expectTypeOf<MiddlewareSpec.Provides<typeof MutationOnly>>().toBeNever();
      expectTypeOf<MiddlewareSpec.Error<typeof MutationOnly>>().toBeNever();
      expectTypeOf<
        MiddlewareSpec.FunctionTypes<typeof MutationOnly>
      >().toEqualTypeOf<"mutation">();
      expectTypeOf<
        MiddlewareSpec.FunctionTypes<typeof RequireUser>
      >().toEqualTypeOf<"query" | "mutation" | "action">();
    });

    yield* Test.fn("requires every function type flag to be specified")(() => {
      class Unspecified extends MiddlewareSpec.MiddlewareSpec<Unspecified>()(
        "Unspecified",
        {
          // @ts-expect-error - every flag must be specified
          functionTypes: { query: true, action: false },
        },
      ) {}

      Assert.strictEquals(Unspecified.key, "Unspecified");
    });

    yield* Test.fn("rejects an all-false declaration")(() => {
      assert.throws(() => {
        class NoTypes extends MiddlewareSpec.MiddlewareSpec<NoTypes>()(
          "NoTypes",
          {
            // @ts-expect-error - at least one flag must be true
            functionTypes: { query: false, mutation: false, action: false },
          },
        ) {}

        return NoTypes;
      }, /Middleware "NoTypes" must declare at least one function type/);
    });

    yield* Test.fn(
      "rejects a function type flag the type checker only knows as boolean",
    )(() => {
      const computed: boolean = Reflect.has({}, "computed");

      class Computed extends MiddlewareSpec.MiddlewareSpec<Computed>()(
        "Computed",
        {
          // @ts-expect-error - flags must be literal true or false
          functionTypes: { query: true, mutation: true, action: computed },
        },
      ) {}

      Assert.strictEquals(Computed.key, "Computed");
    });
  });

  yield* Test.suite("AddedFunction")(function* () {
    yield* Test.fn("is the function itself when there is no middleware")(() => {
      expectTypeOf<
        MiddlewareSpec.AddedFunction<typeof query, never>
      >().toEqualTypeOf<typeof query>();
    });

    yield* Test.fn("is the function itself when every middleware covers it")(
      () => {
        expectTypeOf<
          MiddlewareSpec.AddedFunction<
            typeof mutation,
            typeof RequireUser | typeof MutationOnly
          >
        >().toEqualTypeOf<typeof mutation>();
      },
    );

    yield* Test.fn(
      "names the reason and admits no function when a middleware does not cover it",
    )(() => {
      type Uncovered = MiddlewareSpec.AddedFunction<
        typeof query,
        typeof MutationOnly
      >;

      expectTypeOf<Uncovered>().toEqualTypeOf<
        typeof query &
          MiddlewareSpec.AttachmentError<'Middleware "MutationOnly" does not declare function type "query", the type of function "getThing"'>
      >();
      expectTypeOf<typeof query>().not.toExtend<Uncovered>();
    });

    yield* Test.fn(
      "infers the function alone when generic signatures are compared",
    )(() => {
      type Add = <Function extends FunctionSpec.AnyWithProps>(
        function_: MiddlewareSpec.AddedFunction<Function, typeof RequireUser>,
      ) => (function_: Function) => Function;
      type AddAgain = <Function extends FunctionSpec.AnyWithProps>(
        function_: MiddlewareSpec.AddedFunction<Function, typeof RequireUser>,
      ) => (function_: Function) => Function;

      expectTypeOf<Add>().toExtend<AddAgain>();
    });
  });

  yield* Test.suite("GroupSpec.middleware")(function* () {
    yield* Test.fn("appends middleware in attachment order")(() => {
      const group = GroupSpec.make()
        .middleware(RequireUser)
        .addFunction(mutation)
        .middleware(MutationOnly);

      assert.deepStrictEqual(
        Array.map(group.middlewareSpecs, (m) => m.key),
        ["RequireUser", "MutationOnly"],
      );
    });

    yield* Test.fn(
      "renders attachment diagnostics with the bare key, not the brand",
    )(() => {
      expectTypeOf<
        MiddlewareSpec.ValidateAttach<
          typeof RequireUser,
          never,
          typeof RequireUser
        >
      >().toEqualTypeOf<
        MiddlewareSpec.AttachmentError<'Middleware "RequireUser" is already attached to this group'>
      >();
    });

    yield* Test.fn("throws on duplicate attachment at runtime")(() => {
      assert.throws(
        () =>
          GroupSpec.make()
            .middleware(RequireUser)
            // @ts-expect-error—duplicate attachment is also a type error
            .middleware(RequireUser),
        new Error('Middleware "RequireUser" is already attached to this group'),
      );
    });

    yield* Test.fn("extracts the attached middleware union at the type level")(
      () => {
        const group = GroupSpec.make()
          .middleware(RequireUser)
          .addFunction(mutation)
          .middleware(MutationOnly);

        expectTypeOf<GroupSpec.MiddlewareSpecs<typeof group>>().toEqualTypeOf<
          typeof RequireUser | typeof MutationOnly
        >();
      },
    );

    yield* Test.fn(
      "rejects attaching middleware whose functionTypes don't cover a declared function",
    )(() => {
      const group = GroupSpec.make().addFunction(query);
      expectTypeOf<typeof MutationOnly>().not.toExtend<
        Parameters<typeof group.middleware<typeof MutationOnly>>[0]
      >();
      // @ts-expect-error—MutationOnly does not declare function type "query"
      group.middleware(MutationOnly);
    });

    yield* Test.fn(
      "rejects adding a function whose type an attached middleware doesn't declare",
    )(() => {
      const group = GroupSpec.make().middleware(MutationOnly);
      expectTypeOf<typeof query>().not.toExtend<
        Parameters<typeof group.addFunction<typeof query>>[0]
      >();
      // @ts-expect-error—MutationOnly does not declare function type "query"
      group.addFunction(query);
    });

    yield* Test.fn("accepts functions covered by every attached middleware")(
      () => {
        const group = GroupSpec.make()
          .middleware(MutationOnly)
          .addFunction(mutation)
          .middleware(RequireUser);
        expectTypeOf<GroupSpec.Functions<typeof group>>().toEqualTypeOf<
          typeof mutation
        >();
      },
    );
  });

  yield* Test.suite("requires")(function* () {
    class ProvideUser extends MiddlewareSpec.MiddlewareSpec<
      ProvideUser,
      { provides: CurrentUser }
    >()("ProvideUser", {
      functionTypes: { query: true, mutation: true, action: true },
    }) {}

    class NeedsUser extends MiddlewareSpec.MiddlewareSpec<
      NeedsUser,
      { requires: CurrentUser }
    >()("NeedsUser", {
      functionTypes: { query: true, mutation: true, action: true },
    }) {}

    yield* Test.fn("extracts Requires at the type level")(() => {
      expectTypeOf<
        MiddlewareSpec.Requires<typeof NeedsUser>
      >().toEqualTypeOf<CurrentUser>();
      expectTypeOf<MiddlewareSpec.Requires<typeof ProvideUser>>().toBeNever();
    });

    yield* Test.fn(
      "accepts a requiring middleware attached after its provider",
    )(() => {
      const group = GroupSpec.make()
        .middleware(ProvideUser)
        .middleware(NeedsUser)
        .addFunction(mutation);

      expectTypeOf<GroupSpec.MiddlewareSpecs<typeof group>>().toEqualTypeOf<
        typeof ProvideUser | typeof NeedsUser
      >();
    });

    yield* Test.fn(
      "rejects a requiring middleware attached before its provider",
    )(() => {
      const group = GroupSpec.make();
      expectTypeOf<typeof NeedsUser>().not.toExtend<
        Parameters<typeof group.middleware<typeof NeedsUser>>[0]
      >();
      group
        // @ts-expect-error—nothing attached earlier provides CurrentUser
        .middleware(NeedsUser)
        .middleware(ProvideUser);
    });

    yield* Test.fn(
      "validates whole-group satisfaction for function-level middleware",
    )(() => {
      const covered = mutation.middleware(NeedsUser);

      const satisfied = GroupSpec.make()
        .middleware(ProvideUser)
        .addFunction(covered);
      const unsatisfied = GroupSpec.make().addFunction(covered);

      expectTypeOf<
        MiddlewareSpec.ValidateImplRequires<
          GroupSpec.Functions<typeof satisfied>,
          GroupSpec.MiddlewareSpecs<typeof satisfied>
        >
      >().toEqualTypeOf<unknown>();
      expectTypeOf<
        MiddlewareSpec.ValidateImplRequires<
          GroupSpec.Functions<typeof unsatisfied>,
          GroupSpec.MiddlewareSpecs<typeof unsatisfied>
        >
      >().toEqualTypeOf<
        MiddlewareSpec.AttachmentError<`Function "setThing" has middleware requiring services that no middleware covering it provides`>
      >();
    });
  });

  yield* Test.suite("FunctionSpec.middleware")(function* () {
    yield* Test.fn("appends middleware to the function in attachment order")(
      () => {
        const covered = mutation
          .middleware(MutationOnly)
          .middleware(RequireUser);

        assert.deepStrictEqual(
          Array.map(covered.middlewareSpecs, (m) => m.key),
          ["MutationOnly", "RequireUser"],
        );
        expectTypeOf<
          FunctionSpec.MiddlewareSpecs<typeof covered>
        >().toEqualTypeOf<typeof MutationOnly | typeof RequireUser>();
      },
    );

    yield* Test.fn("throws on duplicate attachment at runtime")(() => {
      assert.throws(
        () =>
          mutation
            .middleware(MutationOnly)
            // @ts-expect-error—duplicate attachment is also a type error
            .middleware(MutationOnly),
        new Error(
          'Middleware "MutationOnly" is already attached to function "setThing"',
        ),
      );
    });

    yield* Test.fn(
      "rejects middleware whose functionTypes don't include the function's type",
    )(() => {
      assert.throws(
        () =>
          // @ts-expect-error—MutationOnly does not declare function type "query"
          query.middleware(MutationOnly),
        new Error(
          'Middleware "MutationOnly" does not declare function type "query" of function "getThing"',
        ),
      );
    });

    yield* Test.fn("rejects middleware on plain Convex functions")(() => {
      const convexQuery = FunctionSpec.convexPublicQuery<any>()("plainQuery");

      assert.throws(
        () =>
          // @ts-expect-error—plain Convex functions cannot have middleware
          convexQuery.middleware(RequireUser),
        new Error('Plain Convex function "plainQuery" cannot have middleware'),
      );
    });

    yield* Test.fn(
      "rejects attaching a group middleware already attached to a function",
    )(() => {
      const covered = mutation.middleware(MutationOnly);

      assert.throws(
        () =>
          GroupSpec.make()
            .addFunction(covered)
            // @ts-expect-error—MutationOnly is already attached to setThing
            .middleware(MutationOnly),
        new Error(
          'Middleware "MutationOnly" is attached to both function "setThing" and its group',
        ),
      );
    });

    yield* Test.fn(
      "rejects adding a function carrying a group-attached middleware",
    )(() => {
      const covered = mutation.middleware(MutationOnly);

      assert.throws(
        () =>
          GroupSpec.make()
            .middleware(MutationOnly)
            // @ts-expect-error—MutationOnly is already attached to the group
            .addFunction(covered),
        new Error(
          'Middleware "MutationOnly" is attached to both function "setThing" and its group',
        ),
      );
    });

    yield* Test.fn("allows distinct middleware at group and function level")(
      () => {
        const group = GroupSpec.make()
          .middleware(RequireUser)
          .addFunction(mutation.middleware(MutationOnly));

        expectTypeOf<GroupSpec.MiddlewareSpecs<typeof group>>().toEqualTypeOf<
          typeof RequireUser
        >();
      },
    );
  });

  yield* Test.suite("Ref error union")(function* () {
    yield* Test.fn(
      "decodes both the function's error and its middleware's error",
    )(() => {
      const ref = Ref.make("ns", queryWithError, [
        { spec: RequireUser, options: undefined },
      ]);

      const notFound = Ref.decodeErrorOption(ref, {
        _tag: "NotFound",
        id: "123",
      });
      Assert.strictEquals(Option.isSome(notFound), true);

      const notSignedIn = Ref.decodeErrorOption(ref, { _tag: "NotSignedIn" });
      Assert.strictEquals(Option.isSome(notSignedIn), true);

      const unknown = Ref.decodeErrorOption(ref, { _tag: "SomethingElse" });
      Assert.strictEquals(Option.isNone(unknown), true);
    });

    yield* Test.fn(
      "decodes a middleware error on a function with no error schema of its own",
    )(() => {
      const ref = Ref.make("ns", query, [
        { spec: RequireUser, options: undefined },
      ]);

      Assert.strictEquals(Ref.hasErrorSchema(ref), true);
      const notSignedIn = Ref.decodeErrorOption(ref, { _tag: "NotSignedIn" });
      Assert.strictEquals(Option.isSome(notSignedIn), true);
    });

    yield* Test.fn(
      "reports no error schema when neither function nor middleware declares one",
    )(() => {
      const ref = Ref.make("ns", query, [
        { spec: MutationOnly, options: undefined },
      ]);

      Assert.strictEquals(Ref.hasErrorSchema(ref), false);
    });

    yield* Test.fn(
      "hasErrorSchema checks middleware error presence without forcing the thunk",
    )(() => {
      const errorBuilt = MutableRef.make(false);

      class Lazy extends MiddlewareSpec.MiddlewareSpec<Lazy>()("LazyForRef", {
        functionTypes: { query: true, mutation: true, action: true },
        error: () => {
          MutableRef.set(errorBuilt, true);
          return NotSignedIn;
        },
      }) {}

      const ref = Ref.make("ns", query, [{ spec: Lazy, options: undefined }]);

      Assert.strictEquals(Ref.hasErrorSchema(ref), true);
      Assert.strictEquals(MutableRef.get(errorBuilt), false);
    });

    yield* Test.fn(
      "types the ref error as the union of function and middleware errors",
    )(() => {
      expectTypeOf<
        Ref.Error<Ref.FromFunctionSpec<typeof queryWithError, NotSignedIn>>
      >().toEqualTypeOf<NotFound | NotSignedIn>();
    });
  });

  yield* Test.suite("middleware callback context")(function* () {
    yield* Test.fn(
      "defaults to invocation metadata without an options property",
    )(() => {
      expectTypeOf<
        keyof Parameters<MiddlewareSpec.MiddlewareImpl<never, never, never>>[1]
      >().toEqualTypeOf<"invocation">();
      expectTypeOf<
        keyof MiddlewareSpec.MiddlewareOptions
      >().toEqualTypeOf<"invocation">();
    });

    yield* Test.fn(
      "retains a required options property for undefined and unknown values",
    )(() => {
      expectTypeOf<MiddlewareSpec.MiddlewareOptions<undefined>>().toEqualTypeOf<
        MiddlewareSpec.MiddlewareOptions & { readonly options: undefined }
      >();
      expectTypeOf<MiddlewareSpec.MiddlewareOptions<unknown>>().toEqualTypeOf<
        MiddlewareSpec.MiddlewareOptions & { readonly options: unknown }
      >();
    });
  });
});
