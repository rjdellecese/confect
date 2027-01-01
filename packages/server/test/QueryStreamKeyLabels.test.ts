import { deepStrictEqual } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { format } from "node:util";
import * as Array from "effect/Array";
import { QueryStreamKeyLabels as PublicKeyLabels } from "@confect/server";
import * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";

export default Test.root("QueryStreamKeyLabels")(function* () {
  yield* Test.suite("QueryStreamKeyLabels")(function* () {
    yield* Test.fn("exports labels through the public namespace")(() => {
      Assert.strictEquals(PublicKeyLabels.make, QueryStreamKeyLabels.make);
    });

    yield* Test.fn(
      "retains literal tuples while distinguishing labels from source paths",
    )(() => {
      const labels = QueryStreamKeyLabels.make(["author", "created"]);
      expectTypeOf(labels).toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<
          readonly ["author", "created"]
        >
      >();
      expectTypeOf(labels).toExtend<readonly ["author", "created"]>();
      expectTypeOf<
        ReadonlyArray<string>
      >().not.toExtend<QueryStreamKeyLabels.QueryStreamKeyLabels>();
      expectTypeOf(labels).toExtend<ReadonlyArray<string>>();
      expectTypeOf(labels).not.toExtend<Array<string>>();
      expectTypeOf(labels[0]).toEqualTypeOf<"author">();
      expectTypeOf(labels.length).toEqualTypeOf<2>();
      expectTypeOf(
        Array.map(labels, (name) => name),
      ).not.toExtend<QueryStreamKeyLabels.QueryStreamKeyLabels>();
    });

    yield* Test.fn("retains empty and repeated names")(() => {
      const input = ["", "created", "created"] as const;
      const labels = QueryStreamKeyLabels.make(input);
      Assert.strictEquals<ReadonlyArray<string>>(labels, input);
      deepStrictEqual(labels, ["", "created", "created"]);
      Assert.strictEquals(labels.length, 3);
      Assert.strictEquals(QueryStreamKeyLabels.make([]).length, 0);
    });

    yield* Test.fn(
      "brands mutable inputs as readonly without copying or changing them",
    )(() => {
      const input: ["author", "created"] = ["author", "created"];
      const labels = QueryStreamKeyLabels.make(input);
      Assert.strictEquals<ReadonlyArray<string>>(labels, input);
      deepStrictEqual(input, ["author", "created"]);
      expectTypeOf(labels).toExtend<readonly ["author", "created"]>();
      expectTypeOf(labels).not.toExtend<Array<string>>();
    });

    yield* Test.fn(
      "preserves tuple positions when concatenating branded label types",
    )(() => {
      type Labels<Names extends ReadonlyArray<string>> =
        QueryStreamKeyLabels.QueryStreamKeyLabels<Names>;
      expectTypeOf<
        QueryStreamKeyLabels.Concat<Labels<["a", "a"]>, Labels<["b"]>>
      >().toEqualTypeOf<Labels<readonly ["a", "a", "b"]>>();
      expectTypeOf<
        QueryStreamKeyLabels.Concat<Labels<[]>, Labels<["b"]>>
      >().toEqualTypeOf<Labels<readonly ["b"]>>();
      expectTypeOf<
        QueryStreamKeyLabels.Concat<Labels<["a"] | ["b"]>, Labels<["c"]>>
      >().toEqualTypeOf<Labels<readonly ["a", "c"] | readonly ["b", "c"]>>();
    });

    for (const prefix of [[], ["a"], ["a", "a"], ["a", "a", "b"]]) {
      yield* Test.fn(`accepts matching prefixes: ${format("%j", prefix)}`)(
        () => {
          Assert.strictEquals(
            QueryStreamKeyLabels.hasPrefix(
              QueryStreamKeyLabels.make(["a", "a", "b"]),
              QueryStreamKeyLabels.make(prefix),
            ),
            true,
          );
        },
      );
    }

    for (const prefix of [["b"], ["a", "b"], ["a", "a", "b", "c"]]) {
      yield* Test.fn(
        `rejects skipped, reordered, or overlong prefixes: ${format("%j", prefix)}`,
      )(() => {
        Assert.strictEquals(
          QueryStreamKeyLabels.hasPrefix(
            QueryStreamKeyLabels.make(["a", "a", "b"]),
            QueryStreamKeyLabels.make(prefix),
          ),
          false,
        );
      });
    }
  });
});
