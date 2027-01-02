import { deepStrictEqual } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Record from "effect/Record";
import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as DataModel from "@confect/server/DataModel";
import { FunctionSpec, GroupSpec } from "@confect/core";
import { FunctionImpl, GroupImpl } from "@confect/server";
import type { DatabaseSchema } from "@confect/server";
import { queryGeneric } from "convex/server";
import type {
  GenericQueryCtx,
  GenericMutationCtx,
  GenericActionCtx,
} from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export default Test.root("ConvexFunctionDefinitions")(function* () {
  yield* Test.fn(
    "prepares only its own functions and preserves native registrations",
  )(() => {
    const native = queryGeneric(() => "native");
    const group = GroupSpec.make()
      .addFunction(
        FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }),
      )
      .addFunction(FunctionSpec.convexPublicQuery<typeof native>()("native"));
    const layer = GroupImpl.make(group).pipe(
      Layer.provide(
        FunctionImpl.make(group, "get", () => Effect.succeed("ok")),
      ),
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
    Assert.equals(Record.keys(definitions).sort(), ["get", "native"]);
    const prepared = definitions.get;
    Assert.ok(prepared && ConvexFunctionDefinitions.isDefinition(prepared));
    Assert.strictEquals(prepared._tag, "PublicQuery");
    const registered = definitions.native;
    Assert.ok(registered && ConvexFunctionDefinitions.isDefinition(registered));
    Assert.ok(
      RegisteredConvexFunction.Definition.$is("Registered")(registered),
    );
    Assert.strictEquals(registered.handler, native);
    Assert.strictEquals(
      ConvexFunctionDefinitions.isDefinition({ _tag: prepared }),
      false,
    );
    expectTypeOf<
      Parameters<typeof ConvexFunctionDefinitions.buildForGroup>["length"]
    >().toEqualTypeOf<2 | 3>();
  });

  yield* Test.fn("derives exact definitions for every kind and nested group")(
    () => {
      const options = { returns: () => Schema.String };
      const group = GroupSpec.make()
        .addFunction(
          FunctionSpec.publicQuery({ ...options, name: "publicQuery" }),
        )
        .addFunction(
          FunctionSpec.internalQuery({ ...options, name: "internalQuery" }),
        )
        .addFunction(
          FunctionSpec.publicMutation({ ...options, name: "publicMutation" }),
        )
        .addFunction(
          FunctionSpec.internalMutation({
            ...options,
            name: "internalMutation",
          }),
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
      type Definitions =
        ConvexFunctionDefinitions.FromGroupSpec<Nested>["nested"];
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
    },
  );

  yield* Test.fn(
    "registers nested definitions without changing native handlers or input records",
  )(() => {
    const native = queryGeneric(() => "native");
    const leaf = RegisteredConvexFunction.Definition.Registered({
      handler: native,
    });
    const definitions = { _tag: { nested: leaf }, direct: leaf };
    const registered = ConvexFunctionDefinitions.register(definitions);
    deepStrictEqual(registered, { _tag: { nested: native }, direct: native });
    Assert.equals(definitions, { _tag: { nested: leaf }, direct: leaf });
    Assert.strictEquals(definitions._tag.nested, leaf);
    expectTypeOf<
      Parameters<typeof ConvexFunctionDefinitions.register>["length"]
    >().toEqualTypeOf<1>();
  });
});
