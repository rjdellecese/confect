import { expectTypeOf } from "expect-type";
import { Test } from "effect/testing";
import type { PaginationResult as ConvexPaginationResult } from "convex/server";
import * as Schema from "effect/Schema";
import * as PaginationResult from "@confect/core/PaginationResult";
export default Test.root("PaginationResult")(function* () {
  yield* Test.fn("PaginationResult's encoded type extends Convex type")(() => {
    const _paginationResult = PaginationResult.PaginationResult(Schema.String);
    type EncodedPaginationResult = (typeof _paginationResult)["Encoded"];

    expectTypeOf<EncodedPaginationResult>().toExtend<
      ConvexPaginationResult<string>
    >();
  });

  yield* Test.fn("Type is the decoded type of PaginationResult")(() => {
    const _paginationResult = PaginationResult.PaginationResult(Schema.String);

    expectTypeOf<PaginationResult.Type<string>>().toEqualTypeOf<
      (typeof _paginationResult)["Type"]
    >();
  });
});
