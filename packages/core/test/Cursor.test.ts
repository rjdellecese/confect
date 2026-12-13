import * as Cursor from "@confect/core/Cursor";
import { expect, expectTypeOf, it, test } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

test("Cursor accepts only branded strings", () => {
  expectTypeOf(Cursor.Cursor.make("abc")).toExtend<string>();
  expectTypeOf<string>().not.toExtend<Cursor.Cursor>();
});

it.effect("Cursor decodes and encodes as the string Convex sent", () =>
  Effect.gen(function* () {
    const cursor = yield* Schema.decodeEffect(Cursor.Cursor)("abc");
    const encoded = yield* Schema.encodeEffect(Cursor.Cursor)(cursor);

    expect(cursor).toBe("abc");
    expect(encoded).toBe("abc");
  }),
);
