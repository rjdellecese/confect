import { expectTypeOf } from "expect-type";
import { Assert, Spy, Test } from "effect/testing";

import * as Lazy from "@confect/core/Lazy";
import * as Record from "effect/Record";
export default Test.root("Lazy")(function* () {
  yield* Test.suite("Lazy.defineProperty")(function* () {
    for (const key of ["other", "another"]) {
      yield* Test.fn(
        `adds only statically known keys to the target type (${key})`,
      )(() => {
        const target = {};
        Lazy.defineProperty(target, "value", () => 7);
        expectTypeOf(target.value).toEqualTypeOf<number>();
        Lazy.defineProperty(target, key, () => "dynamic");
        expectTypeOf<keyof typeof target>().toEqualTypeOf<"value">();
        Assert.equals(target, { value: 7, [key]: "dynamic" });
      });
    }

    yield* Test.fn(
      "enumerates without forcing, then memoizes the first computed value",
    )(() => {
      const target = {};
      const value = { id: 42 };
      const compute = Spy.make<() => typeof value>(() => value);
      Lazy.defineProperty(target, "value", compute);

      Assert.equals(Record.keys(target), ["value"]);
      Assert.strictEquals(Spy.calls(compute).length, 0);
      Assert.strictEquals(target.value, value);
      Assert.strictEquals(target.value, value);
      Assert.strictEquals(Spy.calls(compute).length, 1);
      Assert.equals(Record.keys(target), ["value"]);
    });
  });
});
