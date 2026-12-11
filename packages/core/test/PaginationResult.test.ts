import type { PaginationResult as ConvexPaginationResult } from "convex/server";
import * as Schema from "effect/Schema";
import { expectTypeOf, test } from "@effect/vitest";
import * as PaginationResult from "@confect/core/PaginationResult";

test("PaginationResult's encoded type extends Convex type", () => {
  const _paginationResult = PaginationResult.PaginationResult(Schema.String);
  type EncodedPaginationResult = (typeof _paginationResult)["Encoded"];

  expectTypeOf<EncodedPaginationResult>().toExtend<
    ConvexPaginationResult<string>
  >();
});

test("Type is the decoded type of PaginationResult", () => {
  const _paginationResult = PaginationResult.PaginationResult(Schema.String);

  expectTypeOf<PaginationResult.Type<string>>().toEqualTypeOf<
    (typeof _paginationResult)["Type"]
  >();
});
