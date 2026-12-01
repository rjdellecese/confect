import { describe, expect, expectTypeOf, test } from "@effect/vitest";
import * as Lazy from "@confect/core/Lazy";
import * as Record from "effect/Record";
import { vi } from "vitest";

describe("Lazy.defineProperty", () => {
  test.each(["other", "another"])(
    "adds only statically known keys to the target type (%s)",
    (key) => {
      const target = {};
      Lazy.defineProperty(target, "value", () => 7);
      expectTypeOf(target.value).toEqualTypeOf<number>();
      Lazy.defineProperty(target, key, () => "dynamic");
      expectTypeOf<keyof typeof target>().toEqualTypeOf<"value">();
      expect(target).toEqual({ value: 7, [key]: "dynamic" });
    },
  );

  test("enumerates without forcing, then memoizes the first computed value", () => {
    const target = {};
    const value = { id: 42 };
    const compute = vi.fn<() => typeof value>(() => value);
    Lazy.defineProperty(target, "value", compute);

    expect(Record.keys(target)).toEqual(["value"]);
    expect(compute).not.toHaveBeenCalled();
    expect(target.value).toBe(value);
    expect(target.value).toBe(value);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(Record.keys(target)).toEqual(["value"]);
  });
});
