import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import {
  forEachBranchLeaves,
  setNestedProperty,
} from "../../src/internal/utils";

describe("setNestedProperty", () => {
  it.each(["new", 42, null, { nested: "object" }])(
    "replaces a top-level value with %j without mutating the input",
    (value) => {
      const original = { a: "old", b: "unchanged" };
      expect(setNestedProperty(original, ["a"], value)).toEqual({
        a: value,
        b: "unchanged",
      });
      expect(original).toEqual({ a: "old", b: "unchanged" });
    },
  );

  it("copies the path to the leaf and preserves its siblings", () => {
    const sibling = { existing: true };
    const original = { a: { b: { c: 1, d: 2 }, e: 3 }, sibling };
    const result = setNestedProperty(original, ["a", "b", "c"], 10);
    expect(result).toEqual({ a: { b: { c: 10, d: 2 }, e: 3 }, sibling });
    expect(original.a.b.c).toBe(1);
    expect(result.a).not.toBe(original.a);
    expect(result.a.b).not.toBe(original.a.b);
    expect(result.sibling).toBe(sibling);
  });

  it("creates missing intermediate properties without changing the input", () => {
    const original = { a: {}, sibling: 2 };
    expect(setNestedProperty(original, ["a", "b", "c"], 10)).toEqual({
      a: { b: { c: 10 } },
      sibling: 2,
    });
    expect(original).toEqual({ a: {}, sibling: 2 });
  });

  it("returns the original object for an empty path", () => {
    const original = { a: 1 };
    expect(setNestedProperty(original, [], 2)).toBe(original);
  });
});

describe("forEachBranchLeaves", () => {
  it.effect(
    "groups matching leaves by path, including the root, and skips empty branches",
    () =>
      Effect.gen(function* () {
        const branches: { path: string[]; values: Record<string, unknown> }[] =
          [];
        const result = yield* forEachBranchLeaves(
          {
            root: "root value",
            nested: { a: "a", empty: {}, child: { b: "b", c: "c" } },
            sibling: { d: "d" },
            ignored: 123,
            empty: { child: {} },
          },
          Predicate.isString,
          (branch) => Effect.sync(() => branches.push(branch)),
        );
        expect(result).toBeUndefined();
        expect(branches).toHaveLength(4);
        expect(branches).toEqual(
          expect.arrayContaining([
            { path: [], values: { root: "root value" } },
            { path: ["nested"], values: { a: "a" } },
            { path: ["nested", "child"], values: { b: "b", c: "c" } },
            { path: ["sibling"], values: { d: "d" } },
          ]),
        );
      }),
  );

  it.effect("does not visit trees without leaves", () =>
    Effect.gen(function* () {
      const unexpected = () => Effect.die("Unexpected leaf");
      yield* forEachBranchLeaves({}, Predicate.isString, unexpected);
      yield* forEachBranchLeaves(
        { child: { nested: {} } },
        Predicate.isString,
        unexpected,
      );
    }),
  );

  it.effect("stops visiting branches after a callback fails", () =>
    Effect.gen(function* () {
      const visited: string[][] = [];
      const error = yield* Effect.flip(
        forEachBranchLeaves(
          { first: { a: "a" }, second: { b: "b" } },
          Predicate.isString,
          ({ path }) =>
            Effect.gen(function* () {
              visited.push(path);
              return yield* Effect.fail("test error");
            }),
        ),
      );
      expect(error).toBe("test error");
      expect(visited).toHaveLength(1);
    }),
  );
});
