import { expectTypeOf } from "expect-type";
import { Test } from "effect/testing";
import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";
export default Test.root("RuntimeAndFunctionType")(function* () {
  yield* Test.fn(
    "distinguishes the runtime union from the runtime of a specific pair",
  )(() => {
    expectTypeOf<RuntimeAndFunctionType.Runtime>().toEqualTypeOf<
      "Convex" | "Node"
    >();
    expectTypeOf<
      RuntimeAndFunctionType.Runtime<RuntimeAndFunctionType.NodeAction>
    >().toEqualTypeOf<"Node">();
    expectTypeOf<
      RuntimeAndFunctionType.FunctionType<RuntimeAndFunctionType.AnyAction>
    >().toEqualTypeOf<"action">();
  });
});
