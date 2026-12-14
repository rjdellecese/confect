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
    events: {
      append: FunctionReference<
        "mutation",
        "internal",
        { amount: number; caseId: string },
        string,
        Name
      >;
      double: FunctionReference<
        "action",
        "internal",
        { input: string },
        string,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        { caseId: string },
        Array<{
          _creationTime: number;
          _id: string;
          amount: number;
          caseId: string;
        }>,
        Name
      >;
    };
  };
