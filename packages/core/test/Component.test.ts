import * as Array from "effect/Array";
import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Component,
  FunctionSpec,
  GenericId,
  GroupSpec,
  IdScope,
  MiddlewareAttachment,
  MiddlewareSpec,
  Ref,
  SchemaToValidator,
  Spec,
} from "@confect/core";
import { componentsGeneric, getFunctionAddress } from "convex/server";
import type {
  FunctionReference,
  PaginationOptions,
  RegisteredQuery,
} from "convex/server";
import { v } from "convex/values";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { vi } from "vitest";

const generatedComponents = <Registry extends object>(): Registry =>
  componentsGeneric() as Registry;

const scope = IdScope.component("@example/counter");
const ItemId = GenericId.GenericId("items", scope);
const ChildId = GenericId.GenericId("items", IdScope.instance(scope, "child"));
const spec = {
  [Spec.TypeId]: {
    items: GroupSpec.withName(
      "items",
      GroupSpec.make()
        .addFunction(
          FunctionSpec.publicMutation({
            name: "create",
            args: () => ({ count: Schema.FiniteFromString }),
            returns: () =>
              Schema.Struct({
                id: ItemId,
                child: ChildId,
                count: Schema.FiniteFromString,
              }),
          }),
        )
        .addFunction(
          FunctionSpec.publicQuery({
            name: "get",
            args: () => ({ id: ItemId }),
            returns: () => Schema.String,
          }),
        )
        .addFunction(
          FunctionSpec.internalQuery({
            name: "secret",
            returns: () => Schema.String,
          }),
        ),
    ),
  },
};
const contract = Component.make(spec, scope, ["items"]);
const native = generatedComponents<{
  first: Component.Api<typeof spec, "first">;
  second: Component.Api<typeof spec, "second">;
}>();
const first = Component.bind(contract, native.first);
const second = Component.bind(contract, native.second);

describe("published component contracts", () => {
  it("distinguishes installations without exported function references", () => {
    const internal = GroupSpec.withName(
      "items",
      GroupSpec.make().addFunction(
        FunctionSpec.internalQuery({ name: "get", returns: () => ItemId }),
      ),
    );
    const internalSpec = { [Spec.TypeId]: { items: internal } };
    const empty = Component.make({ [Spec.TypeId]: {} }, scope, ["items"]);
    const privateOnly = Component.make(internalSpec, scope, ["items"]);
    const registry = generatedComponents<{
      left: Component.Mounted<Record<never, never>, "left">;
      right: Component.Mounted<
        Component.Api<typeof internalSpec, "right">,
        "right"
      >;
    }>();
    const left = Component.bind(empty, registry.left);
    const right = Component.bind(privateOnly, registry.right);
    const leftId = Component.id(left, "items");
    const rightId = Component.id(right, "items");
    const rebound = Component.schema(right, ItemId);
    expectTypeOf<typeof rebound.Type>().toEqualTypeOf<typeof rightId.Type>();
    expectTypeOf<typeof leftId.Type>().not.toExtend<typeof rebound.Type>();
    expect(GenericId.scope(leftId.ast)).not.toBe(GenericId.scope(rebound.ast));
    expect(GenericId.scope(rightId.ast)).toBe(GenericId.scope(rebound.ast));
  });

  it("binds paginated tuple items to their native array validator shape", () => {
    const paginated = {
      [Spec.TypeId]: {
        items: GroupSpec.withName(
          "items",
          GroupSpec.make().addFunction(
            FunctionSpec.publicPaginatedQuery({
              name: "list",
              item: () => Schema.Tuple([ItemId, Schema.FiniteFromString]),
            }),
          ),
        ),
      },
    };
    const registry = generatedComponents<{
      first: {
        items: {
          list: FunctionReference<
            "query",
            "internal",
            { paginationOpts: PaginationOptions & { id?: number } },
            {
              page: Array<Array<string>>;
              continueCursor: string;
              isDone: boolean;
            },
            "first"
          >;
        };
      };
    }>();
    const bound = Component.bind(
      Component.make(paginated, scope, ["items"]),
      registry.first,
    );
    const result = Ref.decodeReturnsSync(bound.items.list, {
      page: [["item", "3"]],
      continueCursor: "",
      isDone: true,
    });
    expect(result.page).toEqual([["item", 3]]);
    expectTypeOf<(typeof result.page)[number]>().toEqualTypeOf<
      readonly [
        GenericId.GenericId<
          "items",
          Component.MountScope<IdScope.App, "first">
        >,
        number,
      ]
    >();
  });

  it.effect(
    "adds a hand-written codec contract to an existing native component",
    () => {
      const nativeScope = IdScope.component("@example/native-counter");
      const group = GroupSpec.make().addFunction(
        FunctionSpec.publicMutation({
          name: "create",
          args: () => ({ count: Schema.FiniteFromString }),
          returns: () =>
            Schema.Struct({
              id: GenericId.GenericId("counters", nativeScope),
              count: Schema.FiniteFromString,
            }),
        }),
      );
      const nativeContract = Component.make(
        { [Spec.TypeId]: { counter: GroupSpec.withName("counter", group) } },
        nativeScope,
        ["counters"],
      );
      const registry = generatedComponents<{
        counter: {
          counter: {
            create: FunctionReference<
              "mutation",
              "internal",
              { count: string },
              { id: string; count: string },
              "counter"
            >;
          };
        };
      }>();
      const bound = Component.bind(nativeContract, registry.counter);
      expectTypeOf<Ref.Args<typeof bound.counter.create>>().toEqualTypeOf<{
        readonly count: number;
      }>();
      expectTypeOf<
        Ref.Returns<typeof bound.counter.create>["id"]
      >().toEqualTypeOf<
        GenericId.GenericId<
          "counters",
          Component.MountScope<IdScope.App, "counter">
        >
      >();
      return Effect.gen(function* () {
        const result = yield* Ref.runWithCodec(
          bound.counter.create,
          { count: 3 },
          (reference, args) => {
            expect(reference).toBe(bound.counter.create.functionReference);
            expect(getFunctionAddress(reference)).toEqual(
              getFunctionAddress(registry.counter.counter.create),
            );
            expect(args).toEqual({ count: "3" });
            return Promise.resolve({ id: "counter-id", count: "3" });
          },
        );
        expect(result).toEqual({ id: "counter-id", count: 3 });
      });
    },
  );

  it("checks what a hand-written contract can send to the native function", () => {
    const group = GroupSpec.withName(
      "items",
      GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "lookup",
          args: () => ({
            name: Schema.Literal("item"),
            criteria: Schema.Struct({ enabled: Schema.Boolean }),
          }),
          returns: () => Schema.String,
        }),
      ),
    );
    const wrapper = Component.make(
      { [Spec.TypeId]: { items: group } },
      scope,
      [],
    );
    type Lookup<Args extends Record<string, unknown>, Returns = string> = {
      items: {
        lookup: FunctionReference<"query", "internal", Args, Returns, "first">;
      };
    };
    type Criteria = { criteria: { enabled: boolean } };
    const registry = generatedComponents<{
      wider: Lookup<Criteria & { name: string; limit?: number }, "found"> & {
        other: Record<never, never>;
      };
      narrower: Lookup<{ name: "item"; criteria: { enabled: true } }>;
      required: Lookup<Criteria & { name: "item"; limit: number }>;
      nested: Lookup<{
        name: "item";
        criteria: { enabled: boolean; limit: number };
      }>;
      nestedExtra: Lookup<{ name: "item"; criteria: Record<never, never> }>;
      extra: Lookup<Record<never, never>>;
      wrongReturn: Lookup<Criteria & { name: "item" }, number>;
      open: Lookup<Record<string, unknown>>;
      untyped: Lookup<any, any>;
    }>();
    const bound = Component.bind(wrapper, registry.wider);
    const args = { name: "item", criteria: { enabled: true } } as const;
    expect(Ref.encodeArgsSync(bound.items.lookup, args)).toEqual(args);
    Component.bind(wrapper, registry.open);
    Component.bind(wrapper, registry.untyped);
    // @ts-expect-error The wrapper can send false, but the native function requires true.
    Component.bind(wrapper, registry.narrower);
    // @ts-expect-error The wrapper does not send the required limit.
    Component.bind(wrapper, registry.required);
    // @ts-expect-error Nested required native arguments must be supplied too.
    Component.bind(wrapper, registry.nested);
    // @ts-expect-error A nested native object validator also rejects undeclared keys.
    Component.bind(wrapper, registry.nestedExtra);
    // @ts-expect-error A validator with no fields rejects the extra name key.
    Component.bind(wrapper, registry.extra);
    // @ts-expect-error The wrapper cannot decode the native return type.
    Component.bind(wrapper, registry.wrongReturn);
  });

  it("keeps bound function schemas lazy and memoized across installations", () => {
    const args = vi.fn<() => { id: typeof ItemId }>(() => ({
      id: GenericId.GenericId("items", scope),
    }));
    const returns = vi.fn<() => typeof ItemId>(() =>
      GenericId.GenericId("items", scope),
    );
    const error = vi.fn<() => Schema.Struct<{ id: typeof ItemId }>>(() =>
      Schema.Struct({ id: GenericId.GenericId("items", scope) }),
    );
    const unused = vi.fn<() => typeof Schema.String>(() => Schema.String);
    const lazySpec = {
      [Spec.TypeId]: {
        items: GroupSpec.withName(
          "items",
          GroupSpec.make()
            .addFunction(
              FunctionSpec.publicQuery({ name: "get", args, returns, error }),
            )
            .addFunction(
              FunctionSpec.publicQuery({ name: "unused", returns: unused }),
            ),
        ),
      },
    };
    const lazyContract = Component.make(lazySpec, scope, ["items"]);
    const registry = generatedComponents<{
      first: Component.Api<typeof lazySpec, "first">;
      second: Component.Api<typeof lazySpec, "second">;
    }>();
    const left = Component.bind(lazyContract, registry.first);
    const right = Component.bind(lazyContract, registry.second);
    assert(
      left.items.get._tag === "Confect" && right.items.get._tag === "Confect",
    );
    expect(Ref.hasErrorSchema(left.items.get)).toBe(true);
    expect(Ref.hasErrorSchema(left.items.unused)).toBe(false);
    for (const thunk of [args, returns, error, unused]) {
      expect(thunk).not.toHaveBeenCalled();
    }

    expect(left.items.get.args).toBe(left.items.get.args);
    expect(left.items.get.returns).toBe(left.items.get.returns);
    expect(left.items.get.error).toBe(left.items.get.error);
    expect(right.items.get.args).toBe(right.items.get.args);
    expect(right.items.get.returns).toBe(right.items.get.returns);
    expect(right.items.get.error).toBe(right.items.get.error);
    for (const thunk of [args, returns, error]) {
      expect(thunk).toHaveBeenCalledTimes(1);
    }
    expect(unused).not.toHaveBeenCalled();
    expect(GenericId.scope(left.items.get.args.fields.id.ast)).toBe(
      GenericId.scope(Component.id(left, "items").ast),
    );
    expect(GenericId.scope(right.items.get.returns.ast)).toBe(
      GenericId.scope(Component.id(right, "items").ast),
    );
    expect(GenericId.scope(left.items.get.returns.ast)).not.toBe(
      GenericId.scope(right.items.get.returns.ast),
    );
  });

  it("keeps paginated schemas lazy when binding and inspecting the kind", () => {
    const args = vi.fn<() => { id: typeof ItemId }>(() => ({
      id: GenericId.GenericId("items", scope),
    }));
    const item = vi.fn<() => typeof ItemId>(() =>
      GenericId.GenericId("items", scope),
    );
    const paginatedSpec = {
      [Spec.TypeId]: {
        items: GroupSpec.withName(
          "items",
          GroupSpec.make().addFunction(
            FunctionSpec.publicPaginatedQuery({ name: "list", args, item }),
          ),
        ),
      },
    };
    const registry = generatedComponents<{
      first: Component.Api<typeof paginatedSpec, "first">;
    }>();
    const bound = Component.bind(
      Component.make(paginatedSpec, scope, ["items"]),
      registry.first,
    );
    expectTypeOf<typeof bound.items.list>().toExtend<Ref.AnyPaginatedQuery>();
    expectTypeOf<
      typeof bound.items.list
    >().not.toExtend<Ref.AnyPublicPaginatedQuery>();
    expectTypeOf<
      Ref.Returns<typeof bound.items.list>["page"][number]
    >().toEqualTypeOf<
      GenericId.GenericId<"items", Component.MountScope<IdScope.App, "first">>
    >();
    assert(bound.items.list._tag === "Confect");
    const kind = bound.items.list.kind;
    assert(kind._tag === "Paginated");
    expect(args).not.toHaveBeenCalled();
    expect(item).not.toHaveBeenCalled();
    expect(kind.userArgs).toBe(kind.userArgs);
    expect(kind.item).toBe(kind.item);
    expect(kind.page).toBe(kind.page);
    expect(bound.items.list.args).toBe(bound.items.list.args);
    expect(bound.items.list.returns).toBe(bound.items.list.returns);
    expect(args).toHaveBeenCalledTimes(1);
    expect(item).toHaveBeenCalledTimes(1);
    expect(GenericId.scope(kind.item.ast)).toBe(
      GenericId.scope(Component.id(bound, "items").ast),
    );
    expect(Result.getOrThrow(Schema.decodeResult(kind.page)(["one"]))).toEqual([
      "one",
    ]);
  });

  it("preserves middleware attachments and lazily rebinds their error schemas", () => {
    const error = vi.fn<() => Schema.Struct<{ id: typeof ItemId }>>(() =>
      Schema.Struct({ id: GenericId.GenericId("items", scope) }),
    );
    class Gate extends MiddlewareSpec.MiddlewareSpec<Gate>()("ComponentGate", {
      options: () => Schema.Struct({ role: Schema.String }),
      error,
      functionTypes: { query: true, mutation: false, action: false },
    }) {}
    const groupOptions = { role: "group" };
    const functionOptions = { role: "function" };
    const middlewareSpec = {
      [Spec.TypeId]: {
        items: GroupSpec.withName(
          "items",
          GroupSpec.make()
            .middleware(Gate, groupOptions)
            .addFunction(
              FunctionSpec.publicQuery({
                name: "get",
                returns: () => Schema.String,
              }).middleware(Gate, functionOptions),
            ),
        ),
      },
    };
    const registry = generatedComponents<{
      first: Component.Api<typeof middlewareSpec, "first">;
      second: Component.Api<typeof middlewareSpec, "second">;
    }>();
    const middlewareContract = Component.make(middlewareSpec, scope, ["items"]);
    const left = Component.bind(middlewareContract, registry.first);
    const right = Component.bind(middlewareContract, registry.second);
    assert(
      left.items.get._tag === "Confect" && right.items.get._tag === "Confect",
    );
    const attachments = left.items.get.middlewareAttachments;
    expect(attachments).toHaveLength(2);
    const [groupAttachment, functionAttachment] = attachments;
    assert(groupAttachment !== undefined && functionAttachment !== undefined);
    expect(groupAttachment.options).toBe(groupOptions);
    expect(functionAttachment.options).toBe(functionOptions);
    expect(groupAttachment.spec).toBe(functionAttachment.spec);
    expect(left.items.get.middlewareSpecs).toEqual(
      Array.map(attachments, ({ spec: middleware }) => middleware),
    );
    expect(MiddlewareAttachment.validateAll(attachments, "bound ref")).toEqual(
      Result.void,
    );
    expect(Ref.hasErrorSchema(left.items.get)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(Ref.decodeErrorOption(left.items.get, { id: "one" })).toEqual(
      Option.some({ id: "one" }),
    );
    expect(error).toHaveBeenCalledTimes(1);
    expect(groupAttachment.spec.error).toBe(groupAttachment.spec.error);
    const leftError = groupAttachment.spec.error;
    const rightError = right.items.get.middlewareSpecs[0]?.error;
    assert(leftError !== undefined && rightError !== undefined);
    expect(leftError).not.toBe(rightError);
    const leftScope = GenericId.scope(Component.id(left, "items").ast);
    expect(
      SchemaToValidator.compileReturnsSchema(leftError, leftScope),
    ).toEqual(v.object({ id: v.id("items") }));
    expect(
      SchemaToValidator.compileReturnsSchema(rightError, leftScope),
    ).toEqual(v.object({ id: v.string() }));
    expect(error).toHaveBeenCalledTimes(1);
  });
  it("keeps plain Convex exports on their wire types", () => {
    const mixedSpec = {
      [Spec.TypeId]: {
        native: GroupSpec.withName(
          "native",
          GroupSpec.make()
            .addFunction(
              FunctionSpec.convexPublicQuery<
                RegisteredQuery<
                  "public",
                  Record<never, never>,
                  Promise<GenericId.GenericId<"items">>
                >
              >()("id"),
            )
            .addFunction(
              FunctionSpec.convexPublicQuery<
                RegisteredQuery<
                  "public",
                  Record<never, never>,
                  {
                    __tableName: string;
                    counts: Record<GenericId.GenericId<"items">, number>;
                  }
                >
              >()("counts"),
            ),
        ),
      },
    };
    const mixedContract = Component.make(mixedSpec, scope, ["items"]);
    const registry = generatedComponents<{
      mixed: Component.Api<typeof mixedSpec, "mixed">;
    }>();
    const bound = Component.bind(mixedContract, registry.mixed);
    expect(Ref.isRef(bound.native.id)).toBe(true);
    expect(bound.native.id[Ref.TypeId]).toBe(Ref.TypeId);
    const value = Ref.decodeReturnsSync(bound.native.id, "one");
    expectTypeOf(value).toExtend<string>();
    // Native component IDs must not acquire a host-table brand.
    expectTypeOf(value).not.toExtend<GenericId.GenericId<"items">>();
    const counts = Ref.decodeReturnsSync(bound.native.counts, {
      __tableName: "items",
      counts: { one: 3 },
    });
    expectTypeOf<typeof counts>().toEqualTypeOf<{
      __tableName: string;
      counts: Record<string, number>;
    }>();
    expect(counts.counts.one).toBe(3);
  });
  it("wraps a native component ref without inventing a local function name", () => {
    const wrapped = Ref.fromFunctionReference(native.first.items.create);
    expect(getFunctionAddress(Ref.getFunctionReference(wrapped))).toEqual({
      reference: "_reference/childComponent/first/items/create",
    });
    expect(Ref.encodeArgsSync(wrapped, { count: "3" })).toEqual({ count: "3" });
  });
  it("retains native references and Confect wire codecs", () => {
    expect(Ref.isRef(first.items.create)).toBe(true);
    expect(first.items.create[Ref.TypeId]).toBe(Ref.TypeId);
    expect(
      getFunctionAddress(Ref.getFunctionReference(first.items.create)),
    ).toEqual({
      reference: "_reference/childComponent/first/items/create",
    });
    expect(Ref.encodeArgsSync(first.items.create, { count: 3 })).toEqual({
      count: "3",
    });
    const decoded = Ref.decodeReturnsSync(first.items.create, {
      id: "one",
      child: "two",
      count: "3",
    });
    expect(decoded).toEqual({ id: "one", child: "two", count: 3 });
    expectTypeOf({ id: decoded.id }).toExtend<
      Ref.Args<typeof first.items.get>
    >();
    // IDs from different installations cannot be interchanged.
    expectTypeOf({ id: decoded.id }).not.toExtend<
      Ref.Args<typeof second.items.get>
    >();
    // Host IDs are not component IDs, even with the same table name.
    expectTypeOf(decoded.id).not.toExtend<GenericId.GenericId<"items">>();
  });

  it("exports only public functions, as backend-only references", () => {
    expect(Record.keys(first.items)).toEqual(["create", "get"]);
    // The contract does not export private functions.
    expectTypeOf(first.items).not.toHaveProperty("secret");
    // Bound refs cannot be called directly by a frontend client.
    expectTypeOf(first.items.get).not.toExtend<Ref.AnyPublic>();
  });

  it("passes IDs from decoded collections to functions in the same installation", () => {
    const collectionSpec = {
      [Spec.TypeId]: {
        items: GroupSpec.withName(
          "items",
          GroupSpec.make()
            .addFunction(
              FunctionSpec.publicQuery({
                name: "list",
                returns: () =>
                  ItemId.pipe(Schema.ReadonlySet, Schema.toCodecJson),
              }),
            )
            .addFunction(
              FunctionSpec.publicQuery({
                name: "get",
                args: () => ({ id: ItemId }),
                returns: () => Schema.String,
              }),
            ),
        ),
      },
    };
    const collectionContract = Component.make(collectionSpec, scope, ["items"]);
    const registry = generatedComponents<{
      first: Component.Api<typeof collectionSpec, "first">;
      second: Component.Api<typeof collectionSpec, "second">;
    }>();
    const firstCollection = Component.bind(collectionContract, registry.first);
    const secondCollection = Component.bind(
      collectionContract,
      registry.second,
    );
    const decoded = Ref.decodeReturnsSync(firstCollection.items.list, ["one"]);
    expect(decoded.size).toBe(1);
    for (const id of decoded) {
      expect(Ref.encodeArgsSync(firstCollection.items.get, { id })).toEqual({
        id: "one",
      });
      // Collection elements belong to the installation that returned them.
      expectTypeOf({ id }).not.toExtend<
        Ref.Args<typeof secondCollection.items.get>
      >();
    }
  });

  it("reuses scoped IDs and codecs in host schemas", () => {
    const id = Result.getOrThrow(
      Schema.decodeUnknownResult(Component.id(first, "items"))("one"),
    );
    expectTypeOf({ id }).toExtend<Ref.Args<typeof first.items.get>>();
    expect(
      SchemaToValidator.compileReturnsSchema(Component.id(first, "items")),
    ).toEqual(v.string());
    expect(
      Result.getOrThrow(
        Schema.decodeUnknownResult(Component.schema(first, ItemId))("one"),
      ),
    ).toBe(id);
    // @ts-expect-error Only declared component table names are accepted.
    Component.id(first, "missing");
  });

  it("omits empty and internal-only groups while keeping nested public exports", () => {
    const publicOnly = GroupSpec.withName(
      "publicOnly",
      GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "get",
          returns: () => Schema.FiniteFromString,
        }),
      ),
    );
    const privateOnly = GroupSpec.withName(
      "privateOnly",
      GroupSpec.make().addFunction(
        FunctionSpec.internalQuery({
          name: "secret",
          returns: () => Schema.String,
        }),
      ),
    );
    const empty = GroupSpec.withName("empty", GroupSpec.make());
    const nestedSpec = Spec.fromGroups({
      nested: GroupSpec.addGroupsAt(GroupSpec.make(), {
        empty,
        privateOnly,
        publicOnly,
      }),
    }) as Spec.Spec<{
      nested: GroupSpec.GroupSpec<
        "Convex",
        "nested",
        never,
        typeof empty | typeof privateOnly | typeof publicOnly
      >;
    }>;
    const registry = generatedComponents<{
      nested: Component.Api<typeof nestedSpec, "nested">;
    }>();
    const bound = Component.bind(
      Component.make(nestedSpec, scope, []),
      registry.nested,
    );
    expect(Record.keys(bound.nested)).toEqual(["publicOnly"]);
    expect(Ref.decodeReturnsSync(bound.nested.publicOnly.get, "3")).toBe(3);
  });

  it("rejects group/function name collisions even for internal functions", () => {
    const conflicting = Spec.fromGroups({
      nested: GroupSpec.addGroupsAt(
        GroupSpec.make().addFunction(
          FunctionSpec.internalQuery({
            name: "conflict",
            returns: () => Schema.String,
          }),
        ),
        { conflict: GroupSpec.make() },
      ),
    });
    expect(() => Component.make(conflicting, scope, [])).toThrow(
      "Group and function at same level have same name ('nested:conflict')",
    );
  });

  it("rebinds descendants when an enclosing component is installed", () => {
    const parentScope = IdScope.component("@example/parent");
    const nested = Component.bind(contract, native.first, { parentScope });
    const nestedId = Component.id(nested, "items");
    const parent = Component.make(
      {
        [Spec.TypeId]: {
          parent: GroupSpec.withName(
            "parent",
            GroupSpec.make().addFunction(
              FunctionSpec.publicQuery({
                name: "child",
                returns: () => nestedId,
              }),
            ),
          ),
        },
      },
      parentScope,
      [],
    );
    const registry = generatedComponents<{
      left: Component.Api<(typeof parent)["~Spec"], "left">;
      right: Component.Api<(typeof parent)["~Spec"], "right">;
    }>();
    const left = Component.bind(parent, registry.left);
    const right = Component.bind(parent, registry.right);
    const value = Ref.decodeReturnsSync(left.parent.child, "one");
    // Descendant IDs also belong to their enclosing installation.
    expectTypeOf(value).not.toExtend<Ref.Returns<typeof right.parent.child>>();
    const codec = Component.schema(left, nestedId);
    expect(GenericId.scope(codec.ast)).toContain("left");
    expect(GenericId.scope(codec.ast)).not.toContain(parentScope);
  });
});
