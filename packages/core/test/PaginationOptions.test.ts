import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import type { PaginationOptions as ConvexPaginationOptions } from "convex/server";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import * as PaginationOptions from "@confect/core/PaginationOptions";
export default Test.root("PaginationOptions")(function* () {
  yield* Test.fn("PaginationOptions' type extends Convex type")(() => {
    type Type = (typeof PaginationOptions.PaginationOptions)["Type"];

    expectTypeOf<Type>().toExtend<ConvexPaginationOptions>();
  });

  yield* Test.fn("decodes the payloads Convex's paginated client sends")(() => {
    // `usePaginatedQuery` from `convex/react` always includes `id`.
    Assert.equals(
      Schema.decodeResult(PaginationOptions.PaginationOptions)({
        numItems: 10,
        cursor: null,
        id: 1,
      }).pipe(Result.getOrThrow),
      {
        numItems: 10,
        cursor: null,
        id: 1,
      },
    );

    // Page splits include `endCursor`; the budget fields are also protocol-legal.
    Assert.equals<unknown>(
      Schema.decodeResult(PaginationOptions.PaginationOptions)({
        numItems: 10,
        cursor: "abc",
        endCursor: "def",
        id: 1,
        maximumRowsRead: 100,
        maximumBytesRead: 1000,
      }).pipe(Result.getOrThrow),
      {
        numItems: 10,
        cursor: "abc",
        endCursor: "def",
        id: 1,
        maximumRowsRead: 100,
        maximumBytesRead: 1000,
      },
    );
  });
});
