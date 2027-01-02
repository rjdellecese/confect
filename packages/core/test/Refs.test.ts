import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { RegisteredMutation, RegisteredQuery } from "convex/server";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Ref from "@confect/core/Ref";
import * as Refs from "@confect/core/Refs";
import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";
import * as Spec from "@confect/core/Spec";

const property = (value: unknown, ...keys: ReadonlyArray<string>) => {
  for (const key of keys) {
    Assert.hasProperty(value, key);
    value = value[key];
  }
  return value;
};

export default Test.root("Refs")(function* () {
  yield* Test.suite("make")(function* () {
    yield* Test.fn("turns a spec into refs")(() => {
      const FnReturns = Schema.Array(Schema.String);
      let returnsBuilt = 0;
      const list = FunctionSpec.publicQuery({
        name: "list",
        returns: () => {
          returnsBuilt++;
          return FnReturns;
        },
      });

      const notes = GroupSpec.make().addFunction(list);
      const spec = {
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      const actualRef = refs.public.notes.list;
      Assert.strictEquals(Ref.getConvexFunctionName(actualRef), "notes:list");
      Assert.strictEquals(actualRef._tag, "Confect");
      Assert.strictEquals(actualRef.kind, list.functionProvenance.kind);
      Assert.equals(actualRef.middlewareAttachments, []);
      Assert.strictEquals("error" in actualRef, false);
      Assert.strictEquals(returnsBuilt, 0);
      Assert.strictEquals(actualRef.args, list.functionProvenance.args);
      Assert.strictEquals(actualRef.returns, FnReturns);
      Assert.strictEquals(returnsBuilt, 1);
      expectTypeOf(actualRef).toEqualTypeOf<
        Ref.FromFunctionSpec<typeof list>
      >();
    });

    yield* Test.fn(
      "derives nested and top-level refs without a separate Node namespace",
    )(() => {
      const list = FunctionSpec.publicQuery({
        name: "list",
        returns: () => Schema.Array(Schema.String),
      });
      const listNotes = FunctionSpec.publicQuery({
        name: "listNotes",
        returns: () => Schema.Array(Schema.String),
      });
      const send = FunctionSpec.publicNodeAction({
        name: "send",
        returns: () => Schema.Null,
      });
      const spec = Spec.fromGroups({
        databaseReader: GroupSpec.make().addFunction(listNotes),
        groups: GroupSpec.addGroupsAt(GroupSpec.make(), {
          notes: GroupSpec.make().addFunction(list),
        }),
        email: GroupSpec.makeNode().addFunction(send),
      });
      const refs = Refs.make(spec);
      Assert.equals(Record.keys(refs.public).sort(String.Order), [
        "databaseReader",
        "email",
        "groups",
      ]);
      Assert.equals(
        property(refs.public, "groups", "notes", "list", "returns"),
        list.functionProvenance.returns,
      );
      Assert.equals(
        property(refs.public, "groups", "notes", "list", "convexFunctionName"),
        "groups/notes:list",
      );
      Assert.equals(
        property(
          refs.public,
          "databaseReader",
          "listNotes",
          "convexFunctionName",
        ),
        "databaseReader:listNotes",
      );
      Assert.equals(
        property(refs.public, "email", "send", "convexFunctionName"),
        "email:send",
      );
      Assert.strictEquals("node" in refs.public, false);

      type Model = Spec.Spec<{
        databaseReader: GroupSpec.GroupSpec<
          "Convex",
          "databaseReader",
          typeof listNotes
        >;
        groups: GroupSpec.GroupSpec<
          "Convex",
          "groups",
          never,
          GroupSpec.GroupSpec<"Convex", "notes", typeof list>
        >;
        email: GroupSpec.GroupSpec<"Node", "email", typeof send>;
      }>;
      type PublicRefs = Refs.Refs<Model, Ref.AnyPublic>;
      expectTypeOf<keyof PublicRefs>().toEqualTypeOf<
        "databaseReader" | "groups" | "email"
      >();
      expectTypeOf<PublicRefs["groups"]["notes"]["list"]>().toEqualTypeOf<
        Ref.FromFunctionSpec<typeof list>
      >();
      expectTypeOf<PublicRefs["email"]["send"]>().toExtend<Ref.AnyAction>();
    });

    yield* Test.fn(
      "throws an error if a group and function have the same name",
    )(() => {
      const list = GroupSpec.make();
      const parent = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "list",
          returns: () => Schema.Array(Schema.String),
        }),
      );
      const notes = GroupSpec.addGroupsAt(parent, {
        list,
      });
      const spec = Spec.fromGroups({ notes });
      assert.throws(
        () => Refs.make(spec),
        new Error(
          "Group and function at same level have same name ('notes:list')",
        ),
      );
    });

    yield* Test.fn(
      "exposes only matching function types through each visibility view",
    )(() => {
      const FnReturns = Schema.String;

      const notes = GroupSpec.make()
        .addFunction(
          FunctionSpec.publicQuery({
            name: "publicList",
            returns: () => FnReturns,
          }),
        )
        .addFunction(
          FunctionSpec.internalQuery({
            name: "internalList",
            returns: () => FnReturns,
          }),
        );
      const spec = {
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      expectTypeOf(refs.internal.notes.internalList).toEqualTypeOf<
        Ref.ConfectRef<
          RuntimeAndFunctionType.ConvexQuery,
          "internal",
          Record<never, never>,
          typeof FnReturns
        >
      >();

      // `publicList` should be filtered out
      expectTypeOf(refs.internal.notes).not.toHaveProperty("publicList");
      expectTypeOf(refs.public.notes.publicList).toEqualTypeOf<
        Ref.ConfectRef<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          Record<never, never>,
          typeof FnReturns
        >
      >();
      // `internalList` should be filtered out
      expectTypeOf(refs.public.notes).not.toHaveProperty("internalList");
    });

    yield* Test.fn("filters out groups with no matching functions")(() => {
      const FnReturns = Schema.String;

      const publicOnly = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "list",
          returns: () => FnReturns,
        }),
      );
      const internalOnly = GroupSpec.make().addFunction(
        FunctionSpec.internalQuery({
          name: "list",
          returns: () => FnReturns,
        }),
      );
      const spec = {
        [Spec.TypeId]: {
          publicOnly: GroupSpec.withName("publicOnly", publicOnly),
          internalOnly: GroupSpec.withName("internalOnly", internalOnly),
        },
      } satisfies Spec.AnyWithProps;

      const refs = Refs.make(spec);

      expectTypeOf(refs.internal.internalOnly.list).toEqualTypeOf<
        Ref.ConfectRef<
          RuntimeAndFunctionType.ConvexQuery,
          "internal",
          Record<never, never>,
          typeof FnReturns
        >
      >();

      // The `publicOnly` group should be filtered out entirely
      expectTypeOf(refs.internal).not.toHaveProperty("publicOnly");
    });

    yield* Test.fn("turns a plain Convex spec into refs")(() => {
      type ListQueryArgs = { tag: string };
      type ListQueryReturns = Array<string>;

      const listSpec =
        FunctionSpec.convexPublicQuery<
          RegisteredQuery<"public", ListQueryArgs, Promise<ListQueryReturns>>
        >()("list");

      const notes = GroupSpec.make().addFunction(listSpec);
      const spec = {
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      const actualRef = refs.public.notes.list;
      assert.deepStrictEqual(actualRef, {
        _tag: "Convex",
        convexFunctionName: "notes:list",
      });
      expectTypeOf(actualRef).toEqualTypeOf<
        Ref.FromFunctionSpec<typeof listSpec>
      >();
      expectTypeOf(actualRef).toEqualTypeOf<
        Ref.ConvexRef<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          ListQueryArgs,
          ListQueryReturns
        >
      >();
    });

    yield* Test.fn("filters plain Convex refs by visibility")(() => {
      type GetQueryArgs = { id: string };
      type GetQueryReturns = string;

      type RemoveMutationArgs = { id: string };
      type RemoveMutationReturns = void;

      const notes = GroupSpec.make()
        .addFunction(
          FunctionSpec.convexPublicQuery<
            RegisteredQuery<"public", GetQueryArgs, Promise<GetQueryReturns>>
          >()("get"),
        )
        .addFunction(
          FunctionSpec.convexInternalMutation<
            RegisteredMutation<
              "internal",
              RemoveMutationArgs,
              Promise<RemoveMutationReturns>
            >
          >()("remove"),
        );
      const spec = {
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      expectTypeOf(refs.public.notes.get).toEqualTypeOf<
        Ref.ConvexRef<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          GetQueryArgs,
          GetQueryReturns
        >
      >();

      expectTypeOf(refs.internal.notes.remove).toEqualTypeOf<
        Ref.ConvexRef<
          RuntimeAndFunctionType.ConvexMutation,
          "internal",
          RemoveMutationArgs,
          RemoveMutationReturns
        >
      >();

      // `remove` is internal, not public
      expectTypeOf(refs.public.notes).not.toHaveProperty("remove");

      // `get` is public, not internal
      expectTypeOf(refs.internal.notes).not.toHaveProperty("get");
    });

    yield* Test.fn("mixes Confect and plain Convex specs")(() => {
      type ConvexQueryArgs = { cursor: string };
      type ConvexQueryReturns = Array<string>;

      const ConfectQueryArgs = { limit: Schema.Finite };
      type ConfectQueryArgs = Schema.Struct.Type<typeof ConfectQueryArgs>;

      const ConfectQueryReturns = Schema.Array(Schema.String);
      type ConfectQueryReturns = typeof ConfectQueryReturns.Type;

      const ConfectQuery = FunctionSpec.publicQuery({
        name: "list",
        args: () => ConfectQueryArgs,
        returns: () => ConfectQueryReturns,
      });

      const notes = GroupSpec.make()
        .addFunction(ConfectQuery)
        .addFunction(
          FunctionSpec.convexPublicQuery<
            RegisteredQuery<
              "public",
              ConvexQueryArgs,
              Promise<ConvexQueryReturns>
            >
          >()("search"),
        );
      const spec = {
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      expectTypeOf(refs.public.notes.list).toEqualTypeOf<
        Ref.ConfectRef<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          typeof ConfectQueryArgs,
          typeof ConfectQueryReturns
        >
      >();

      expectTypeOf(refs.public.notes.search).toEqualTypeOf<
        Ref.ConvexRef<
          RuntimeAndFunctionType.ConvexQuery,
          "public",
          ConvexQueryArgs,
          ConvexQueryReturns
        >
      >();
    });
  });

  yield* Test.suite("middleware error unions")(function* () {
    yield* Test.fn(
      "preserves the declared codecs on a ref with middleware errors",
    )(() => {
      class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
        id: Schema.String,
      }) {}
      class Blocked extends Schema.TaggedError<Blocked>()("Blocked", {}) {}
      class Gate extends MiddlewareSpec.MiddlewareSpec<Gate>()("Gate", {
        error: () => Blocked,
        functionTypes: { query: true, mutation: false, action: false },
      }) {}
      const get = FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.FiniteFromString,
        error: () => NotFound,
      });
      const notes = GroupSpec.make().middleware(Gate).addFunction(get);
      const refs = Refs.make({
        [Spec.TypeId]: { notes: GroupSpec.withName("notes", notes) },
      });
      const ref = refs.public.notes.get;
      const encoded = Result.getOrThrow(Schema.encodeResult(ref.returns)(1));
      expectTypeOf(encoded).toEqualTypeOf<string>();
      Assert.strictEquals(encoded, "1");

      expectTypeOf<Ref.Error<typeof ref>>().toEqualTypeOf<NotFound | Blocked>();
      expectTypeOf<NonNullable<typeof ref.error>>().toEqualTypeOf<
        typeof NotFound
      >();
      Assert.strictEquals(ref.error, NotFound);
    });

    yield* Test.fn(
      "adds them to Confect refs and keeps them off plain Convex refs",
    )(() => {
      class Blocked extends Schema.TaggedError<Blocked>()("Blocked", {}) {}

      class GateMutations extends MiddlewareSpec.MiddlewareSpec<GateMutations>()(
        "GateMutations",
        {
          error: () => Blocked,
          functionTypes: { query: false, mutation: true, action: false },
        },
      ) {}

      const mixed = GroupSpec.make()
        .middleware(GateMutations)
        .addFunction(
          FunctionSpec.publicMutation({
            name: "update",
            returns: () => Schema.Null,
          }),
        )
        .addFunction(
          FunctionSpec.convexPublicQuery<
            RegisteredQuery<
              "public",
              { cursor: string },
              Promise<Array<string>>
            >
          >()("search"),
        );
      const spec = {
        [Spec.TypeId]: { mixed: GroupSpec.withName("mixed", mixed) },
      } satisfies Spec.AnyWithProps;
      const refs = Refs.make(spec);

      expectTypeOf<
        Ref.Error<typeof refs.public.mixed.update>
      >().toEqualTypeOf<Blocked>();
      expectTypeOf(refs.public.mixed.update.error).toBeUndefined();
      expectTypeOf<Ref.Error<typeof refs.public.mixed.search>>().toBeNever();
    });
  });

  yield* Test.suite("make with middleware options")(function* () {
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

    yield* Test.fn(
      "preserves options through group builders and refs without inheriting into children",
    )(() => {
      const options = { roles: ["Internal"] as const };
      const parent = GroupSpec.make()
        .middleware(RequireRole, options)
        .addFunction(query.middleware(Observe));
      const child = GroupSpec.make().addFunction(query);
      const alias = GroupSpec.make().addFunction(query);
      const group = GroupSpec.addGroupsAt(parent, { child, alias });
      const spec = Spec.fromGroups({ roles: group });
      type Fixture = Spec.Spec<{
        readonly roles: GroupSpec.NamedAt<
          GroupSpec.AddGroups<
            typeof parent,
            | GroupSpec.NamedAt<typeof child, "child">
            | GroupSpec.NamedAt<typeof alias, "alias">
          >,
          "roles"
        >;
      }>;
      const refs = Refs.make(spec);
      Assert.strictEquals(
        property(
          refs.public,
          "roles",
          "get",
          "middlewareAttachments",
          "0",
          "options",
        ),
        options,
      );
      Assert.equals(
        property(refs.public, "roles", "child", "get", "middlewareAttachments"),
        [],
      );
      Assert.equals(
        property(refs.public, "roles", "alias", "get", "middlewareAttachments"),
        [],
      );
      type FixtureRefs = Refs.FromSpec<Fixture>;
      expectTypeOf<
        Ref.Error<FixtureRefs["public"]["roles"]["get"]>
      >().toEqualTypeOf<AccessDenied>();
      expectTypeOf<
        Ref.Error<FixtureRefs["public"]["roles"]["child"]["get"]>
      >().toBeNever();

      const functionGroup = GroupSpec.make().addFunction(
        query.middleware(RequireRole, options),
      );
      const functionSpec = {
        [Spec.TypeId]: { roles: GroupSpec.withName("roles", functionGroup) },
      } satisfies Spec.AnyWithProps;
      const functionRefs = Refs.make(functionSpec);
      Assert.strictEquals(
        functionRefs.public.roles.get.middlewareAttachments[0]?.options,
        options,
      );
      expectTypeOf<
        Ref.Error<typeof functionRefs.public.roles.get>
      >().toEqualTypeOf<AccessDenied>();
    });

    yield* Test.fn(
      "keeps options schemas lazy through construction, assembly, and refs",
    )(() => {
      let evaluations = 0;
      class LazyPolicy extends MiddlewareSpec.MiddlewareSpec<LazyPolicy>()(
        "LazyPolicy",
        {
          options: () => {
            evaluations++;
            return Schema.Struct({ enabled: Schema.Boolean });
          },
          functionTypes: { query: true, mutation: false, action: false },
        },
      ) {}
      const group = GroupSpec.make()
        .middleware(LazyPolicy, { enabled: true })
        .addFunction(query.middleware(LazyPolicy, { enabled: false }));
      const spec = Spec.fromGroups({ lazy: group });
      const refs = Refs.make(spec);
      Assert.equals(group.middlewareSpecs, [LazyPolicy]);
      Assert.equals(group.functions.get.middlewareSpecs, [LazyPolicy]);
      const attachments = property(
        refs.public,
        "lazy",
        "get",
        "middlewareAttachments",
      );
      Assert.isArray(attachments);
      Assert.strictEquals(attachments.length, 2);
      Assert.equals(property(attachments, "0", "options"), { enabled: true });
      Assert.equals(property(attachments, "1", "options"), { enabled: false });
      Assert.strictEquals(evaluations, 0);
      Assert.strictEquals(
        Result.isSuccess(GroupSpec.validateMiddleware(group)),
        true,
      );
      Assert.strictEquals(evaluations, 1);
      Assert.strictEquals(
        Result.isSuccess(GroupSpec.validateMiddleware(group)),
        true,
      );
      Assert.strictEquals(evaluations, 1);
    });
  });
});
