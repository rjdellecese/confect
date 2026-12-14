/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";
import type { GenericId as Id } from "convex/values";
import { anyApi, componentsGeneric } from "convex/server";

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export const api: {
  events: {
    append: FunctionReference<
      "mutation",
      "public",
      { amount: number; caseId: string },
      Id<"entries">
    >;
    double: FunctionReference<"action", "public", { input: string }, string>;
    list: FunctionReference<
      "query",
      "public",
      { caseId: string },
      Array<{
        _creationTime: number;
        _id: Id<"entries">;
        amount: number;
        caseId: string;
      }>
    >;
  };
} = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export const internal: {} = anyApi as any;

export const components = componentsGeneric() as unknown as {};
