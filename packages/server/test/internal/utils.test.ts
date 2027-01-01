import { Assert, Test } from "effect/testing";
import { format } from "node:util";

import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import {
  forEachBranchLeaves,
  setNestedProperty,
} from "../../src/internal/utils";

const unexpectedLeaf = () => Effect.die("Unexpected leaf");

export default Test.root("utils")(function* () {
  yield* Test.suite("setNestedProperty")(function* () {
    for (const value of ["new", 42, null, { nested: "object" }]) {
      yield* Test.fn(
        `replaces a top-level value with ${format("%j", value)} without mutating the input`,
      )(() => {
        const original = { a: "old", b: "unchanged" };
        Assert.equals(setNestedProperty(original, ["a"], value), {
          a: value,
          b: "unchanged",
        });
        Assert.equals(original, { a: "old", b: "unchanged" });
      });
    }

    yield* Test.fn("copies the path to the leaf and preserves its siblings")(
      () => {
        const sibling = { existing: true };
        const original = { a: { b: { c: 1, d: 2 }, e: 3 }, sibling };
        const result = setNestedProperty(original, ["a", "b", "c"], 10);
        Assert.equals(result, { a: { b: { c: 10, d: 2 }, e: 3 }, sibling });
        Assert.strictEquals(original.a.b.c, 1);
        Assert.notStrictEquals(result.a, original.a);
        Assert.notStrictEquals(result.a.b, original.a.b);
        Assert.strictEquals(result.sibling, sibling);
      },
    );

    yield* Test.fn(
      "creates missing intermediate properties without changing the input",
    )(() => {
      const original = { a: {}, sibling: 2 };
      Assert.equals(setNestedProperty(original, ["a", "b", "c"], 10), {
        a: { b: { c: 10 } },
        sibling: 2,
      });
      Assert.equals(original, { a: {}, sibling: 2 });
    });

    yield* Test.fn("returns the original object for an empty path")(() => {
      const original = { a: 1 };
      Assert.strictEquals(setNestedProperty(original, [], 2), original);
    });
  });

  yield* Test.suite("forEachBranchLeaves")(function* () {
    yield* Test.test(
      "groups matching leaves by path, including the root, and skips empty branches",
    )(function* () {
      const branches: Array<unknown> = [];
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
      Assert.isUndefined(result);
      Assert.strictEquals(branches.length, 4);
      Assert.containsAll(branches, [
        { path: [], values: { root: "root value" } },
        { path: ["nested"], values: { a: "a" } },
        { path: ["nested", "child"], values: { b: "b", c: "c" } },
        { path: ["sibling"], values: { d: "d" } },
      ]);
    });

    yield* Test.test("does not visit trees without leaves")(function* () {
      yield* forEachBranchLeaves({}, Predicate.isString, unexpectedLeaf);
      yield* forEachBranchLeaves(
        { child: { nested: {} } },
        Predicate.isString,
        unexpectedLeaf,
      );
    });

    yield* Test.test("stops visiting branches after a callback fails")(
      function* () {
        const visited: Array<Array<string>> = [];
        const error = yield* Effect.flip(
          forEachBranchLeaves(
            { first: { a: 1 }, second: { b: 2 } },
            Predicate.isNumber,
            ({ path }) =>
              Effect.gen(function* () {
                visited.push(path);
                return yield* Effect.fail("test error");
              }),
          ),
        );
        Assert.strictEquals(error, "test error");
        Assert.strictEquals(visited.length, 1);
      },
    );
  });
});
