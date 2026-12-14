/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    counter: {
      counter: {
        consume: FunctionReference<
          "action",
          "internal",
          { id: string },
          { path: string; text: string },
          Name
        >;
        create: FunctionReference<
          "mutation",
          "internal",
          { amount: string; caseId: string },
          string,
          Name
        >;
        enqueue: FunctionReference<
          "mutation",
          "internal",
          { caseId: string },
          string,
          Name
        >;
        lookup: FunctionReference<
          "query",
          "internal",
          { id: string },
          string,
          Name
        >;
        page: FunctionReference<
          "query",
          "internal",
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
          },
          Name
        >;
        read: FunctionReference<
          "query",
          "internal",
          { caseId: string },
          { entries: Array<string>; history: Array<string>; path: string },
          Name
        >;
        store: FunctionReference<
          "mutation",
          "internal",
          { text: string },
          string,
          Name
        >;
      };
    };
  };
