import { FunctionSpec, Ref } from "@confect/core";
import { renderHook } from "@testing-library/react";
import * as Schema from "effect/Schema";
import { createRequire } from "node:module";
import { Test } from "effect/testing";
import assert from "node:assert/strict";
import type * as ConvexMocks from "./convexMocks";

const paginatedQuery = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "listPaginated",
    item: () => Schema.Struct({ value: Schema.Finite }),
  }),
);

// Convex 1.32–1.35 export `usePaginatedQueryInternal` with only three
// parameters, silently ignoring the `throwOnError` argument and always
// throwing. The arity is indistinguishable from 1.36's (whose fourth
// parameter is defaulted), so the hook gates on the package version instead—which is what this file pins.
const { mockConvexVersion } = createRequire(import.meta.url)(
  "./convexMocks.ts",
) as typeof ConvexMocks;
mockConvexVersion("1.35.0");
const { usePaginatedQuery } = await import("@confect/react");

export default Test.root("convexVersion")(function* () {
  yield* Test.fn(
    "usePaginatedQuery refuses to run on a convex version that always throws",
  )(() => {
    assert.throws(
      () =>
        renderHook(() =>
          usePaginatedQuery(paginatedQuery, {}, { initialNumItems: 10 }),
        ),
      /requires convex >= 1\.36\.0, but found 1\.35\.0/,
    );
  });
});
