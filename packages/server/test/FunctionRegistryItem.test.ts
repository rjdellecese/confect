import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import { FunctionSpec, MiddlewareSpec } from "@confect/core";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export default Test.root("FunctionRegistryItem")(function* () {
  yield* Test.suite("make")(function* () {
    yield* Test.fn("stores only ordered attachments for Confect middleware")(
      () => {
        class Policy extends MiddlewareSpec.MiddlewareSpec<Policy>()("Policy", {
          options: () => Schema.Struct({ enabled: Schema.Boolean }),
          functionTypes: { query: true, mutation: false, action: false },
        }) {}
        const functionSpec = FunctionSpec.publicQuery({
          name: "get",
          returns: () => Schema.String,
        }).middleware(Policy, { enabled: false });
        const item = FunctionRegistryItem.make({
          functionSpec,
          groupMiddlewareAttachments: [
            { spec: Policy, options: { enabled: true } },
          ],
          handler: () => Effect.succeed("ok"),
        });

        Assert.ok(item._tag === "Confect");
        Assert.equals(item.middlewareAttachments, [
          { spec: Policy, options: { enabled: true } },
          { spec: Policy, options: { enabled: false } },
        ]);
        Assert.strictEquals("middlewareSpecs" in item, false);
        expectTypeOf<
          Extract<
            keyof FunctionRegistryItem.ConfectFunctionRegistryItem,
            "middlewareSpecs"
          >
        >().toBeNever();
      },
    );
  });

  yield* Test.suite("ConvexFunctionRegistryItem")(function* () {
    yield* Test.fn("carries no spec aspects or middleware surface")(() => {
      expectTypeOf<
        Extract<
          keyof FunctionRegistryItem.ConvexFunctionRegistryItem,
          | "name"
          | "functionVisibility"
          | "runtimeAndFunctionType"
          | "args"
          | "returns"
          | "error"
          | "middlewareSpecs"
          | "middlewareAttachments"
        >
      >().toBeNever();
    });
  });
});
