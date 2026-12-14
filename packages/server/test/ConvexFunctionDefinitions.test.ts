import * as Record from "effect/Record";
import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as DataModel from "@confect/server/DataModel";
import { FunctionSpec, GroupSpec } from "@confect/core";
import {
  Auth,
  DatabaseSchema,
  ExecutionMetadata,
  FunctionImpl,
  GroupImpl,
  MutationAuth,
  MutationCtx,
  RequestMetadata,
} from "@confect/server";
import { assert, expect, expectTypeOf, it } from "@effect/vitest";
import { queryGeneric } from "convex/server";
import type {
  GenericQueryCtx,
  GenericMutationCtx,
  GenericActionCtx,
} from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { vi } from "vitest";

it.effect(
  "keeps component registration lazy and scopes mutation services to each call",
  () =>
    Effect.gen(function* () {
      const owner = "definition:counter";
      const component = DatabaseSchema.make({}, owner);
      const builder = FunctionImpl.builder<typeof component>();
      const ctxTag = MutationCtx.ComponentMutationCtx<typeof component>();
      const args = vi.fn<() => { value: typeof Schema.String }>(() => ({
        value: Schema.String,
      }));
      const returns = vi.fn<() => typeof Schema.String>(() => Schema.String);
      const group = GroupSpec.make().addFunction(
        FunctionSpec.publicMutation({ name: "write", args, returns }),
      );
      const impl = builder.make(group, "write", ({ value }) =>
        Effect.gen(function* () {
          const ctx = yield* ctxTag;
          const execution = yield* ExecutionMetadata.ExecutionMetadata;
          const request = yield* RequestMetadata.RequestMetadata;
          const identity = yield* Effect.serviceOption(Auth.Auth);
          const signing = yield* Effect.serviceOption(
            MutationAuth.MutationAuth,
          );
          const appCtx = yield* Effect.serviceOption(
            MutationCtx.MutationCtx<Record<never, never>>(),
          );
          expect([identity, signing, appCtx]).toEqual([
            Option.none(),
            Option.none(),
            Option.none(),
          ]);
          expect(ctx).not.toHaveProperty("auth");
          const metadata = yield* request.get();
          const native = yield* Effect.promise(() =>
            ctx.meta.getRequestMetadata(),
          );
          expect(metadata).toEqual(native);
          expect(native.authToken).toBeNull();
          const current = yield* execution.getFunction();
          return `${current.componentPath}:${metadata.requestId}:${value}`;
        }),
      );
      const layer = GroupImpl.make(group).pipe(
        Layer.provide(impl),
        GroupImpl.finalize,
      );
      const definitions = ConvexFunctionDefinitions.buildForComponent<
        typeof group
      >(owner, [], layer);
      expect(args).not.toHaveBeenCalled();
      expect(returns).not.toHaveBeenCalled();
      for (const name of ["left", "right/child"]) {
        const request = { requestId: name, authToken: "host-only" };
        const native = {
          db: {},
          storage: {},
          auth: {},
          scheduler: {},
          meta: {
            getFunctionMetadata: () => Promise.resolve({ componentPath: name }),
            getRequestMetadata: () => Promise.resolve(request),
          },
        } as Parameters<typeof definitions.write.handler>[0];
        const result = yield* Effect.promise(() =>
          definitions.write.handler(native, { value: "ok" }),
        );
        expect(result).toBe(`${name}:${name}:ok`);
        expect(request.authToken).toBe("host-only");
      }
      expect(args).toHaveBeenCalledOnce();
      expect(returns).toHaveBeenCalledOnce();
    }),
);

it("prepares only its own functions and preserves native registrations", () => {
  const native = queryGeneric(() => "native");
  const group = GroupSpec.make()
    .addFunction(
      FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }),
    )
    .addFunction(FunctionSpec.convexPublicQuery<typeof native>()("native"));
  const layer = GroupImpl.make(group).pipe(
    Layer.provide(FunctionImpl.make(group, "get", () => Effect.succeed("ok"))),
    Layer.provide(FunctionImpl.make(group, "native", native)),
    GroupImpl.finalize,
  );
  const definitions = ConvexFunctionDefinitions.buildForGroup<typeof group>(
    [],
    layer,
  );
  expectTypeOf(definitions.get._tag).toEqualTypeOf<"PublicQuery">();
  expectTypeOf(definitions.native._tag).toEqualTypeOf<"Registered">();
  expectTypeOf(definitions).not.toHaveProperty("missing");
  expectTypeOf(definitions.native).not.toHaveProperty("args");
  expect(Record.keys(definitions).sort()).toEqual(["get", "native"]);
  const prepared = definitions.get;
  assert(prepared && ConvexFunctionDefinitions.isDefinition(prepared));
  expect(prepared._tag).toBe("PublicQuery");
  const registered = definitions.native;
  assert(registered && ConvexFunctionDefinitions.isDefinition(registered));
  assert(RegisteredConvexFunction.Definition.$is("Registered")(registered));
  expect(registered.handler).toBe(native);
  expect(ConvexFunctionDefinitions.isDefinition({ _tag: prepared })).toBe(
    false,
  );
  expectTypeOf<
    Parameters<typeof ConvexFunctionDefinitions.buildForGroup>["length"]
  >().toEqualTypeOf<2 | 3>();
});

it("derives exact definitions for every kind and nested group", () => {
  const options = { returns: () => Schema.String };
  const group = GroupSpec.make()
    .addFunction(FunctionSpec.publicQuery({ ...options, name: "publicQuery" }))
    .addFunction(
      FunctionSpec.internalQuery({ ...options, name: "internalQuery" }),
    )
    .addFunction(
      FunctionSpec.publicMutation({ ...options, name: "publicMutation" }),
    )
    .addFunction(
      FunctionSpec.internalMutation({ ...options, name: "internalMutation" }),
    )
    .addFunction(
      FunctionSpec.publicAction({ ...options, name: "publicAction" }),
    )
    .addFunction(
      FunctionSpec.internalAction({ ...options, name: "internalAction" }),
    );
  type Nested = GroupSpec.AddGroups<
    ReturnType<typeof GroupSpec.make>,
    GroupSpec.NamedAt<typeof group, "nested">
  >;
  type Definitions = ConvexFunctionDefinitions.FromGroupSpec<Nested>["nested"];
  type ConvexDataModel = DataModel.ToConvexDataModel<
    DataModel.FromDatabaseSchema<DatabaseSchema.AnyWithProps>
  >;
  expectTypeOf<
    Definitions["publicQuery"]["_tag"]
  >().toEqualTypeOf<"PublicQuery">();
  expectTypeOf<
    Definitions["internalQuery"]["_tag"]
  >().toEqualTypeOf<"InternalQuery">();
  expectTypeOf<
    Definitions["publicMutation"]["_tag"]
  >().toEqualTypeOf<"PublicMutation">();
  expectTypeOf<
    Definitions["internalMutation"]["_tag"]
  >().toEqualTypeOf<"InternalMutation">();
  expectTypeOf<
    Definitions["publicAction"]["_tag"]
  >().toEqualTypeOf<"PublicAction">();
  expectTypeOf<
    Definitions["internalAction"]["_tag"]
  >().toEqualTypeOf<"InternalAction">();
  expectTypeOf<
    Parameters<Definitions["publicQuery"]["handler"]>[0]
  >().toEqualTypeOf<GenericQueryCtx<ConvexDataModel>>();
  expectTypeOf<
    Parameters<Definitions["publicMutation"]["handler"]>[0]
  >().toEqualTypeOf<GenericMutationCtx<ConvexDataModel>>();
  expectTypeOf<
    Parameters<Definitions["publicAction"]["handler"]>[0]
  >().toEqualTypeOf<GenericActionCtx<ConvexDataModel>>();
});

it("registers nested definitions without changing native handlers or input records", () => {
  const native = queryGeneric(() => "native");
  const leaf = RegisteredConvexFunction.Definition.Registered({
    handler: native,
  });
  const definitions = { _tag: { nested: leaf }, direct: leaf };
  const registered = ConvexFunctionDefinitions.register(definitions);
  expect(registered).toEqual({ _tag: { nested: native }, direct: native });
  expect(definitions).toEqual({ _tag: { nested: leaf }, direct: leaf });
  expect(definitions._tag.nested).toBe(leaf);
  expectTypeOf<
    Parameters<typeof ConvexFunctionDefinitions.register>["length"]
  >().toEqualTypeOf<1>();
});
