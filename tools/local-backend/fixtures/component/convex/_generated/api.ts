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
  counter: {
    counter: {
      consume: FunctionReference<
        "action",
        "public",
        { id: Id<"_storage"> },
        { path: string; text: string }
      >;
      create: FunctionReference<
        "mutation",
        "public",
        { amount: string; caseId: string },
        Id<"entries">
      >;
      enqueue: FunctionReference<
        "mutation",
        "public",
        { caseId: string },
        Id<"_scheduled_functions">
      >;
      lookup: FunctionReference<
        "query",
        "public",
        { id: Id<"entries"> },
        string
      >;
      page: FunctionReference<
        "query",
        "public",
        {
          caseId: string;
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<string>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      read: FunctionReference<
        "query",
        "public",
        { caseId: string },
        { entries: Array<string>; history: Array<string>; path: string }
      >;
      store: FunctionReference<
        "mutation",
        "public",
        { text: string },
        Id<"_storage">
      >;
    };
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
export const internal: {
  counter: {
    counter: {
      location: FunctionReference<"query", "internal", {}, string>;
    };
  };
} = anyApi as any;

export const components = componentsGeneric() as unknown as {
  history: import("../../../archive/convex/_generated/component.js").ComponentApi<"history">;
};
