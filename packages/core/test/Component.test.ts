import * as Component from "@confect/core/Component";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as GenericId from "@confect/core/GenericId";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Ref from "@confect/core/Ref";
import * as Refs from "@confect/core/Refs";
import * as Spec from "@confect/core/Spec";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { FunctionReference } from "convex/server";
import { componentsGeneric, getFunctionAddress } from "convex/server";
import { ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type Api<Name extends string> = Component.Installation<
  {
    counter: {
      counter: {
        create: FunctionReference<
          "mutation",
          "internal",
          { step: string },
          string,
          Name
        >;
      };
      get: FunctionReference<"query", "internal", { id: string }, string, Name>;
      page: FunctionReference<
        "query",
        "internal",
        Record<string, never>,
        unknown,
        Name
      >;
    };
  },
  "app",
  Name
>;

const registry: unknown = componentsGeneric();
const components = registry as {
  left: Api<"left">;
  right: Api<"right">;
};

describe("installed references", () => {
  it("keeps an inline wrapper's undeclared error channel empty", () => {
    const contract = Component.wrap("counter", {
      counter: GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "get",
          returns: () => Schema.FiniteFromString,
        }),
      ),
    });
    const bound = Component.bind(components.left, contract);
    expectTypeOf<Ref.Error<typeof bound.counter.get>>().toBeNever();
    expectTypeOf<
      Ref.Returns<typeof bound.counter.get>
    >().toEqualTypeOf<number>();
  });

  it.effect(
    "keeps every path segment, the native target and the declared codec boundary",
    () =>
      Effect.gen(function* () {
        let builds = 0;
        const create = FunctionSpec.publicMutation({
          name: "create",
          args: () => {
            builds++;
            return { step: Schema.FiniteFromString };
          },
          returns: () => {
            builds++;
            return Schema.FiniteFromString;
          },
        });
        const group = GroupSpec.make().addFunction(create);
        const contract = Component.wrap("counter", {
          counter: { counter: group },
        });
        const left = Component.bind(components.left, contract).counter.counter
          .create;
        const right = Component.bind(components.right, contract).counter.counter
          .create;
        const original = components.left.counter.counter.create;
        const plain = Component.native(original);
        expect(Ref.getFunctionReference(plain)).toBe(original);
        expect(getFunctionAddress(Ref.getFunctionReference(left))).toEqual(
          getFunctionAddress(original),
        );
        expect(getFunctionAddress(Ref.getFunctionReference(right))).toEqual(
          getFunctionAddress(components.right.counter.counter.create),
        );
        expect(group.name).toBe("");
        expect(builds).toBe(0);
        expectTypeOf(left).toExtend<Ref.AnyMutation>();
        expectTypeOf(left).not.toExtend<Ref.AnyPublic>();
        expectTypeOf(plain).not.toExtend<Ref.AnyPublic>();
        expectTypeOf<Ref.Args<typeof plain>>().toEqualTypeOf<{
          step: string;
        }>();
        expectTypeOf<Ref.Returns<typeof plain>>().toEqualTypeOf<string>();
        expectTypeOf<Ref.Args<typeof left>>().toEqualTypeOf<{
          readonly step: number;
        }>();
        expectTypeOf<Ref.Returns<typeof left>>().toEqualTypeOf<number>();
        const result = yield* Ref.runWithCodec(
          left,
          { step: 4 },
          (ref, args) => {
            expect(ref).toBe(Ref.getFunctionReference(left));
            expect(args).toEqual({ step: "4" });
            return Promise.resolve("7");
          },
        );
        expect(result).toBe(7);
        expect(right.args).toBe(left.args);
        expect(right.returns).toBe(left.returns);
        expect(builds).toBe(2);
        expect(Ref.decodeReturnsSync(plain, "7")).toBe("7");
      }),
  );

  it.effect(
    "filters private leaves and retains repeated middleware and transformed errors",
    () =>
      Effect.gen(function* () {
        const denied = Schema.TaggedStruct("Denied", {
          code: Schema.FiniteFromString,
        });
        const missing = Schema.TaggedStruct("Missing", {
          key: Schema.FiniteFromString,
        });
        class Gate extends MiddlewareSpec.MiddlewareSpec<Gate>()("Gate", {
          options: () => Schema.Struct({ level: Schema.Finite }),
          functionTypes: { query: true, mutation: false, action: false },
          error: () => denied,
        }) {}
        const get = FunctionSpec.publicQuery({
          name: "get",
          error: () => missing,
          returns: () => Schema.String,
        }).middleware(Gate, { level: 3 });
        const secret = FunctionSpec.internalQuery({
          name: "secret",
          returns: () => Schema.Null,
        });
        const group = GroupSpec.make()
          .middleware(Gate, { level: 1 })
          .middleware(Gate, { level: 2 })
          .addFunction(get)
          .addFunction(secret);
        const spec = {
          [Spec.TypeId]: {
            counter: GroupSpec.withName("counter", group),
            privateOnly: GroupSpec.withName(
              "privateOnly",
              GroupSpec.make().addFunction(secret),
            ),
          },
        };
        const local = Refs.component(spec);
        expectTypeOf(local.public.counter.get).not.toExtend<Ref.AnyPublic>();
        expectTypeOf(local.internal.counter.secret).toExtend<Ref.AnyInternal>();
        const contract = Component.contract("counter", spec);
        const bound = Component.bind(components.left, contract);
        expectTypeOf(bound.counter).not.toHaveProperty("secret");
        expectTypeOf(bound).not.toHaveProperty("privateOnly");
        expect(bound.counter).not.toHaveProperty("secret");
        expect(bound).not.toHaveProperty("privateOnly");
        const ref = bound.counter.get;
        expect(ref.middlewareAttachments).toMatchObject([
          { options: { level: 1 } },
          { options: { level: 2 } },
          { options: { level: 3 } },
        ]);
        expectTypeOf<Ref.Error<typeof ref>>().toEqualTypeOf<
          typeof denied.Type | typeof missing.Type
        >();
        const error = yield* Effect.flip(
          Ref.runWithCodec(ref, {}, () =>
            Promise.reject(new ConvexError({ _tag: "Denied", code: "401" })),
          ),
        );
        expect(error).toEqual({ _tag: "Denied", code: 401 });
        const absent = yield* Effect.flip(
          Ref.runWithCodec(ref, {}, () =>
            Promise.reject(new ConvexError({ _tag: "Missing", key: "12" })),
          ),
        );
        expect(absent).toEqual({ _tag: "Missing", key: 12 });
      }),
  );

  it("preserves native pagination metadata and decodes items", () => {
    const page = FunctionSpec.publicPaginatedQuery({
      name: "page",
      item: () => Schema.FiniteFromString,
    });
    const contract = Component.wrap("counter", {
      counter: GroupSpec.make().addFunction(page),
    });
    const ref = Component.bind(components.right, contract).counter.page;
    expectTypeOf<Ref.Returns<typeof ref>["page"]>().toEqualTypeOf<
      Array<number>
    >();
    const result = {
      page: ["1", "2"],
      isDone: false,
      continueCursor: "resume",
      splitCursor: null,
      pageStatus: "SplitRecommended",
    };
    expect(Ref.decodeReturnsSync(ref, result)).toEqual({
      ...result,
      page: [1, 2],
    });
  });

  it("binds nested local IDs without relabeling other IDs", () => {
    const own = GenericId.GenericId("items", "definition:counter");
    const other = GenericId.GenericId("items", "definition:other");
    const child = GenericId.GenericId(
      "items",
      "definition:counter/installation:child",
    );
    const item = Schema.Struct({ own, other, children: Schema.Array(child) });
    const get = FunctionSpec.publicQuery({
      name: "get",
      args: () => ({ id: own }),
      returns: () => item,
    });
    const contract = Component.wrap("counter", {
      counter: GroupSpec.make().addFunction(get),
    });
    const left = Component.bind(components.left, contract).counter.get;
    const right = Component.bind(components.right, contract).counter.get;
    const foreign = Component.id(components.left, "items");
    const exported = Component.schema(components.left, contract, item);
    type Left = Ref.Returns<typeof left>;
    type Right = Ref.Returns<typeof right>;
    expectTypeOf<Left>().toEqualTypeOf<typeof exported.Type>();
    expectTypeOf<Left["own"]>().toEqualTypeOf<typeof foreign.Type>();
    expectTypeOf<Left["own"]>().toEqualTypeOf<Ref.Args<typeof left>["id"]>();
    expectTypeOf<Left["own"]>().not.toExtend<Ref.Args<typeof right>["id"]>();
    expectTypeOf<Left["own"]>().not.toExtend<typeof own.Type>();
    expectTypeOf<Left["own"]>().not.toExtend<GenericId.GenericId<"items">>();
    expectTypeOf<Left["other"]>().toEqualTypeOf<typeof other.Type>();
    expectTypeOf<Left["children"][number]>().not.toExtend<Left["own"]>();
    expectTypeOf<Left["children"][number]>().not.toExtend<
      Right["children"][number]
    >();
    expectTypeOf<Left["children"][number]>().not.toExtend<typeof child.Type>();
  });

  it("rejects a missing module or different function kind", () => {
    const update = GroupSpec.make().addFunction(
      FunctionSpec.publicMutation({ name: "get", returns: () => Schema.Null }),
    );
    expectTypeOf(
      Component.native(components.left.counter.get),
    ).toExtend<Ref.AnyQuery>();
    const wrongKind = Component.wrap("counter", { counter: update });
    const wrongPath = Component.wrap("counter", { receipts: update });
    // @ts-expect-error The installed get function is a query.
    Component.bind(components.left, wrongKind);
    // @ts-expect-error The installed component has no receipts module.
    Component.bind(components.left, wrongPath);
  });
});
