import type { DefaultFunctionArgs } from "convex/server";
import { convexToJson } from "convex/values";
import type { Value } from "convex/values";

export const toWireArgs = (input: DefaultFunctionArgs) => {
  const args = input as Record<string, Value>;
  return { json: convexToJson(args), args };
};
