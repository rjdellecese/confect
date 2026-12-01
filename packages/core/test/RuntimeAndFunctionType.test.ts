import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";
import { expectTypeOf, it } from "@effect/vitest";

it("distinguishes the runtime union from the runtime of a specific pair", () => {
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
