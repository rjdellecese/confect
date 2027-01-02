import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import * as Cursor from "@confect/core/Cursor";
import * as Schema from "effect/Schema";
export default Test.root("Cursor")(function* () {
  yield* Test.fn("Cursor accepts only branded strings")(() => {
    expectTypeOf(Cursor.Cursor.make("abc")).toExtend<string>();
    expectTypeOf<string>().not.toExtend<Cursor.Cursor>();
  });

  yield* Test.test("Cursor decodes and encodes as the string Convex sent")(
    function* () {
      const cursor = yield* Schema.decodeEffect(Cursor.Cursor)("abc");
      const encoded = yield* Schema.encodeEffect(Cursor.Cursor)(cursor);

      Assert.strictEquals(cursor, "abc");
      Assert.strictEquals(encoded, "abc");
    },
  );
});
