import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";

export default Test.root("QueryStreamOrderDirection")(function* () {
  yield* Test.suite("QueryStreamOrderDirection")(function* () {
    yield* Test.fn("flips literal directions and preserves their types")(() => {
      const descending = QueryStreamOrderDirection.flip("asc");
      const ascending = QueryStreamOrderDirection.flip("desc");
      Assert.strictEquals(descending, "desc");
      Assert.strictEquals(ascending, "asc");
      expectTypeOf(descending).toEqualTypeOf<"desc">();
      expectTypeOf(ascending).toEqualTypeOf<"asc">();
      expectTypeOf<
        QueryStreamOrderDirection.Flip<QueryStreamOrderDirection.QueryStreamOrderDirection>
      >().toEqualTypeOf<"asc" | "desc">();
    });
  });
});
