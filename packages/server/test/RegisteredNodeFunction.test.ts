import * as Result from "effect/Result";
import { RegisteredNodeFunction } from "@confect/server/node";
import { DatabaseSchema, FunctionImpl, GroupImpl } from "@confect/server";
import { FunctionSpec, GroupSpec } from "@confect/core";
import { GenericId } from "@confect/core/GenericId";
import * as IdScope from "@confect/core/IdScope";
import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import { afterEach, assert, expect, expectTypeOf, it } from "@effect/vitest";
import type { RegisteredAction } from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { vi } from "vitest";
import { convexDeploymentExport } from "./convexDeploymentExport";

afterEach(() => vi.restoreAllMocks());

it("preserves component scope in lazy Node validators", () => {
  const scope = IdScope.component("counter");
  const own = GenericId("items", scope);
  const item = FunctionRegistryItem.make({
    functionSpec: FunctionSpec.publicNodeAction({
      name: "scoped",
      args: () => ({ own, foreign: GenericId("items") }),
      returns: () => own,
    }),
    groupMiddlewareAttachments: [],
    handler: (args) => Effect.succeed(args.own),
  });
  assert(item._tag === "Confect");
  const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
  const compileReturns = vi.spyOn(SchemaToValidator, "compileReturnsSchema");
  const registered = RegisteredNodeFunction.make(item, [], {
    kind: "component",
    scope,
  });
  expect(compileArgs).not.toHaveBeenCalled();
  expect(compileReturns).not.toHaveBeenCalled();
  expect(
    Result.getOrThrow(
      Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
        convexDeploymentExport(registered, "exportArgs"),
      ),
    ),
  ).toEqual({
    type: "object",
    value: {
      own: { fieldType: { type: "id", tableName: "items" }, optional: false },
      foreign: { fieldType: { type: "string" }, optional: false },
    },
  });
  expect(
    Result.getOrThrow(
      Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
        convexDeploymentExport(registered, "exportReturns"),
      ),
    ),
  ).toEqual({
    type: "id",
    tableName: "items",
  });
  convexDeploymentExport(registered, "exportArgs");
  convexDeploymentExport(registered, "exportReturns");
  expect(compileArgs).toHaveBeenCalledExactlyOnceWith(item.args, scope);
  expect(compileReturns).toHaveBeenCalledExactlyOnceWith(item.returns, scope);
});

it("registers a Node group without a factory parameter", () => {
  const group = GroupSpec.makeNode().addFunction(
    FunctionSpec.publicNodeAction({
      name: "run",
      returns: () => Schema.String,
    }),
  );
  const layer = GroupImpl.make(group).pipe(
    Layer.provide(FunctionImpl.make(group, "run", () => Effect.succeed("ok"))),
    GroupImpl.finalize,
  );
  const registered = RegisteredNodeFunction.buildForGroup<typeof group>(layer);
  expect(() =>
    RegisteredNodeFunction.buildForGroup<typeof group>(layer, {
      kind: "component",
      scope: IdScope.app,
    }),
  ).toThrow(DatabaseSchema.InvalidDatabaseTargetError);
  expect(registered.run).toBeDefined();
  expectTypeOf(registered.run).toExtend<
    RegisteredAction<"public", Record<string, never>, Promise<string>>
  >();
  expectTypeOf<
    Parameters<typeof RegisteredNodeFunction.buildForGroup>["length"]
  >().toEqualTypeOf<1 | 2>();
});

const options = {
  name: "enabled",
  args: () => ({ flags: Schema.Array(Schema.Boolean) }),
  returns: () => Schema.Boolean,
};

it.each([
  { visibility: "public", spec: FunctionSpec.publicNodeAction(options) },
  { visibility: "internal", spec: FunctionSpec.internalNodeAction(options) },
])("keeps $visibility Node validators lazy until export", ({ spec }) => {
  const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
  const compileReturns = vi.spyOn(SchemaToValidator, "compileReturnsSchema");
  const item = FunctionRegistryItem.make({
    functionSpec: spec,
    groupMiddlewareAttachments: [],
    handler: () => Effect.succeed(true),
  });
  assert(item._tag === "Confect");
  const registered = RegisteredNodeFunction.make(item);
  expect(compileArgs).not.toHaveBeenCalled();
  expect(compileReturns).not.toHaveBeenCalled();

  expect(
    Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
      convexDeploymentExport(registered, "exportReturns"),
    ).pipe(Result.getOrThrow),
  ).toEqual({ type: "boolean" });
  expect(compileReturns).toHaveBeenCalledOnce();
  expect(compileArgs).not.toHaveBeenCalled();
  expect(
    Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
      convexDeploymentExport(registered, "exportArgs"),
    ).pipe(Result.getOrThrow),
  ).toEqual({
    type: "object",
    value: {
      flags: {
        fieldType: { type: "array", value: { type: "boolean" } },
        optional: false,
      },
    },
  });
  convexDeploymentExport(registered, "exportReturns");
  convexDeploymentExport(registered, "exportArgs");
  expect(compileArgs).toHaveBeenCalledOnce();
  expect(compileReturns).toHaveBeenCalledOnce();
});
