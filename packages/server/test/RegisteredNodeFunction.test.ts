import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Result from "effect/Result";
import { RegisteredNodeFunction } from "@confect/server/node";
import { FunctionImpl, GroupImpl } from "@confect/server";
import { FunctionSpec, GroupSpec } from "@confect/core";
import {
  compileArgsSchema as compileArgs,
  compileReturnsSchema as compileReturns,
} from "./SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import type { RegisteredAction } from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { convexDeploymentExport } from "./convexDeploymentExport";

const options = {
  name: "enabled",
  args: () => ({ flags: Schema.Array(Schema.Boolean) }),
  returns: () => Schema.Boolean,
};

export default Test.root("RegisteredNodeFunction")(function* () {
  yield* Test.fn("registers a Node group without a factory parameter")(() => {
    const group = GroupSpec.makeNode().addFunction(
      FunctionSpec.publicNodeAction({
        name: "run",
        returns: () => Schema.String,
      }),
    );
    const layer = GroupImpl.make(group).pipe(
      Layer.provide(
        FunctionImpl.make(group, "run", () => Effect.succeed("ok")),
      ),
      GroupImpl.finalize,
    );
    const registered =
      RegisteredNodeFunction.buildForGroup<typeof group>(layer);
    Assert.defined(registered.run);
    expectTypeOf(registered.run).toExtend<
      RegisteredAction<"public", Record<string, never>, Promise<string>>
    >();
    expectTypeOf<
      Parameters<typeof RegisteredNodeFunction.buildForGroup>["length"]
    >().toEqualTypeOf<1 | 2>();
  });

  for (const { visibility, spec } of [
    { visibility: "public", spec: FunctionSpec.publicNodeAction(options) },
    { visibility: "internal", spec: FunctionSpec.internalNodeAction(options) },
  ]) {
    yield* Test.fn(`keeps ${visibility} Node validators lazy until export`)(
      () => {
        Spy.clear(compileArgs);
        Spy.clear(compileReturns);
        const item = FunctionRegistryItem.make({
          functionSpec: spec,
          groupMiddlewareAttachments: [],
          handler: () => Effect.succeed(true),
        });
        Assert.ok(item._tag === "Confect");
        const registered = RegisteredNodeFunction.make(item);
        Assert.strictEquals(Spy.calls(compileArgs).length, 0);
        Assert.strictEquals(Spy.calls(compileReturns).length, 0);

        Assert.equals(
          Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
            convexDeploymentExport(registered, "exportReturns"),
          ).pipe(Result.getOrThrow),
          { type: "boolean" },
        );
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);
        Assert.strictEquals(Spy.calls(compileArgs).length, 0);
        Assert.equals(
          Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
            convexDeploymentExport(registered, "exportArgs"),
          ).pipe(Result.getOrThrow),
          {
            type: "object",
            value: {
              flags: {
                fieldType: { type: "array", value: { type: "boolean" } },
                optional: false,
              },
            },
          },
        );
        convexDeploymentExport(registered, "exportReturns");
        convexDeploymentExport(registered, "exportArgs");
        Assert.strictEquals(Spy.calls(compileArgs).length, 1);
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);
      },
    );
  }
});
