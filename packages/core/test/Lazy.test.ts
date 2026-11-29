import { describe, expect, test } from "@effect/vitest";
import * as Lazy from "@confect/core/Lazy";
import * as Record from "effect/Record";
import { vi } from "vitest";

describe("Lazy.defineProperty", () => {
  test("enumerates without forcing, then memoizes the first computed value", () => {
    const target = {} as { value: { id: number } };
    const value = { id: 42 };
    const compute = vi.fn(() => value);
    Lazy.defineProperty(target, "value", compute);

    expect(Record.keys(target)).toEqual(["value"]);
    expect(compute).not.toHaveBeenCalled();
    expect(target.value).toBe(value);
    expect(target.value).toBe(value);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(Record.keys(target)).toEqual(["value"]);
  });
});
