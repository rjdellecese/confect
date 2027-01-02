import { deepStrictEqual } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { inspect } from "node:util";
import * as RuntimeMarker from "./RuntimeMarker";
import { identity } from "effect/Function";
import { QueryStreamKeyLayout as PublicKeyLayout } from "@confect/server";
import * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import * as Result from "effect/Result";

export default Test.root("QueryStreamKeyLayout")(function* () {
  yield* Test.suite("QueryStreamKeyLayout")(function* () {
    yield* Test.fn(
      "exports the layout constructors through the public namespace",
    )(() => {
      Assert.strictEquals(
        PublicKeyLayout.fromIndex,
        QueryStreamKeyLayout.fromIndex,
      );
      Assert.strictEquals(PublicKeyLayout.concat, QueryStreamKeyLayout.concat);
    });

    for (const { fieldPaths, count, visible, width, positions } of [
      {
        fieldPaths: [],
        count: 0,
        visible: [],
        width: 1,
        positions: [{ _tag: "ImplicitId" }],
      },
      {
        fieldPaths: ["text", "_creationTime"],
        count: 0,
        visible: ["text", "_creationTime"],
        width: 3,
        positions: [
          { _tag: "Visible", label: "text" },
          { _tag: "Visible", label: "_creationTime" },
          { _tag: "ImplicitId" },
        ],
      },
      {
        fieldPaths: ["text", "_creationTime"],
        count: 2,
        visible: [],
        width: 1,
        positions: [{ _tag: "ImplicitId" }],
      },
      {
        fieldPaths: ["_id"],
        count: 0,
        visible: ["_id"],
        width: 1,
        positions: [{ _tag: "Visible", label: "_id" }],
      },
      { fieldPaths: ["_id"], count: 1, visible: [], width: 0, positions: [] },
      {
        fieldPaths: ["_id", "text"],
        count: 0,
        visible: ["_id", "text"],
        width: 3,
        positions: [
          { _tag: "Visible", label: "_id" },
          { _tag: "Visible", label: "text" },
          { _tag: "ImplicitId" },
        ],
      },
    ]) {
      yield* Test.fn(
        `constructs the remaining scan key for ${inspect(fieldPaths)} pinned by ${count}`,
      )(() => {
        const layout = Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(fieldPaths, count),
          identity,
        );
        deepStrictEqual(QueryStreamKeyLayout.positions(layout), positions);
        deepStrictEqual(QueryStreamKeyLayout.visibleLabels(layout), visible);
        Assert.strictEquals(QueryStreamKeyLayout.runtimeWidth(layout), width);
      });
    }

    for (const count of [-1, 0.5, 2, Number.NaN, Infinity]) {
      yield* Test.fn(`rejects an invalid equality prefix: ${count}`)(() => {
        const result = QueryStreamKeyLayout.fromIndex(["_id"], count);
        expectTypeOf(result).toEqualTypeOf<
          Result.Result<
            QueryStreamKeyLayout.QueryStreamKeyLayout<
              QueryStreamKeyLabels.QueryStreamKeyLabels<ReadonlyArray<string>>
            >,
            QueryStreamKeyLayout.InvalidEqualityPrefixError
          >
        >();
        const error = result.pipe(Result.flip, Result.getOrThrow);
        Assert.instanceOf(
          error,
          QueryStreamKeyLayout.InvalidEqualityPrefixError,
        );
        Assert.propertyEquals(error, "_tag", "InvalidEqualityPrefixError");
        Assert.propertyEquals(error, "fieldPaths", ["_id"]);
        Assert.propertyEquals(error, "eqCount", count);
      });
    }

    yield* Test.fn(
      "tracks visible label tuples through pinning, composition, and renaming",
    )(() => {
      const pinned = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["text", "_creationTime"], 1),
        identity,
      );
      expectTypeOf(pinned).toEqualTypeOf<
        QueryStreamKeyLayout.QueryStreamKeyLayout<
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_creationTime"]>
        >
      >();
      expectTypeOf<
        QueryStreamKeyLayout.RemainingFieldPaths<["_id"], 0 | 1>
      >().toEqualTypeOf<["_id"] | []>();
      const zero = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"], 1),
        identity,
      );
      expectTypeOf(zero).toEqualTypeOf<
        QueryStreamKeyLayout.QueryStreamKeyLayout<
          QueryStreamKeyLabels.QueryStreamKeyLabels<[]>
        >
      >();
      const joined = QueryStreamKeyLayout.concat(
        pinned,
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_id"]),
          identity,
        ),
      );
      expectTypeOf(joined).toEqualTypeOf<
        QueryStreamKeyLayout.QueryStreamKeyLayout<
          QueryStreamKeyLabels.QueryStreamKeyLabels<
            readonly ["_creationTime", "_id"]
          >
        >
      >();
      expectTypeOf(QueryStreamKeyLayout.visibleLabels(joined)).toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<
          readonly ["_creationTime", "_id"]
        >
      >();
      expectTypeOf<ReadonlyArray<string>>().not.toExtend<
        Parameters<typeof QueryStreamKeyLayout.rename>[1]
      >();
      expectTypeOf<ReadonlyArray<string>>().not.toExtend<
        Parameters<typeof QueryStreamKeyLayout.resolvePrefix>[1]
      >();
      const renamed = Result.getOrThrow(
        QueryStreamKeyLayout.rename(
          joined,
          QueryStreamKeyLabels.make(["created", "id"]),
        ),
      );
      expectTypeOf(renamed).toEqualTypeOf<
        QueryStreamKeyLayout.QueryStreamKeyLayout<
          QueryStreamKeyLabels.QueryStreamKeyLabels<["created", "id"]>
        >
      >();
    });

    yield* Test.fn("keeps a hidden ID before a renamed explicit component")(
      () => {
        const explicit = Result.getOrThrow(
          QueryStreamKeyLayout.rename(
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["_id"]),
              identity,
            ),
            QueryStreamKeyLabels.make(["hello"]),
          ),
        );
        const joined = QueryStreamKeyLayout.concat(
          Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
          explicit,
        );
        Assert.equals(QueryStreamKeyLayout.positions(joined), [
          { _tag: "ImplicitId" },
          { _tag: "Visible", label: "hello" },
        ]);
        Assert.strictEquals(
          Result.getOrThrow(
            QueryStreamKeyLayout.resolvePrefix(
              joined,
              QueryStreamKeyLabels.make(["hello"]),
            ),
          ),
          2,
        );
      },
    );

    yield* Test.fn(
      "resolves label prefixes including only intervening implicit IDs",
    )(() => {
      const layout = QueryStreamKeyLayout.concat(
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["text"]),
          identity,
        ),
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["created"]),
          identity,
        ),
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyLayout.resolvePrefix(
            layout,
            QueryStreamKeyLabels.make([]),
          ),
        ),
        0,
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyLayout.resolvePrefix(
            layout,
            QueryStreamKeyLabels.make(["text"]),
          ),
        ),
        1,
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyLayout.resolvePrefix(
            layout,
            QueryStreamKeyLabels.make(["text", "created"]),
          ),
        ),
        3,
      );
      for (const invalid of [
        ["created"],
        ["text", "_id"],
        ["text", "created", "extra"],
      ]) {
        const prefixKeyLabels = QueryStreamKeyLabels.make(invalid);
        const result = QueryStreamKeyLayout.resolvePrefix(
          layout,
          prefixKeyLabels,
        );
        expectTypeOf(result).toEqualTypeOf<
          Result.Result<number, QueryStreamKeyLayout.InvalidLabelPrefixError>
        >();
        const error = result.pipe(Result.flip, Result.getOrThrow);
        Assert.instanceOf(error, QueryStreamKeyLayout.InvalidLabelPrefixError);
        Assert.propertyEquals(error, "_tag", "InvalidLabelPrefixError");
        Assert.propertyEquals(
          error,
          "keyLabels",
          QueryStreamKeyLayout.visibleLabels(layout),
        );
        Assert.propertyEquals(error, "prefixKeyLabels", prefixKeyLabels);
      }
      const zero = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"], 1),
        identity,
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyLayout.resolvePrefix(
            zero,
            QueryStreamKeyLabels.make([]),
          ),
        ),
        0,
      );
      Assert.strictEquals(
        Result.isFailure(
          QueryStreamKeyLayout.resolvePrefix(
            zero,
            QueryStreamKeyLabels.make(["_id"]),
          ),
        ),
        true,
      );
    });

    yield* Test.fn(
      "compares visible labels and implicit positions independently of composition",
    )(() => {
      const explicitFirst = Result.getOrThrow(
        QueryStreamKeyLayout.rename(
          Result.getOrThrowWith(
            QueryStreamKeyLayout.fromIndex(["text"]),
            identity,
          ),
          QueryStreamKeyLabels.make(["_id"]),
        ),
      );
      const implicitFirst = QueryStreamKeyLayout.concat(
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_id"]),
          identity,
        ),
      );
      Assert.equals(
        QueryStreamKeyLayout.visibleLabels(explicitFirst),
        QueryStreamKeyLayout.visibleLabels(implicitFirst),
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(explicitFirst, implicitFirst),
        false,
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.format(explicitFirst),
        '["_id", <implicit _id>]',
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.format(implicitFirst),
        '[<implicit _id>, "_id"]',
      );

      const explicit = Result.getOrThrow(
        QueryStreamKeyLayout.rename(
          Result.getOrThrowWith(
            QueryStreamKeyLayout.fromIndex(["_id"]),
            identity,
          ),
          QueryStreamKeyLabels.make(["text"]),
        ),
      );
      const composed = QueryStreamKeyLayout.concat(
        explicit,
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["created"]),
          identity,
        ),
      );
      const single = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["text", "created"]),
        identity,
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(composed, single),
        true,
      );
      Assert.strictEquals(
        Result.isSuccess(
          QueryStreamKeyLayout.validateEquivalence(composed, single),
        ),
        true,
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(single, composed),
        true,
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(single, explicit),
        false,
      );
      const mismatch = QueryStreamKeyLayout.validateEquivalence(
        single,
        explicit,
      ).pipe(Result.flip, Result.getOrThrow);
      Assert.instanceOf(mismatch, QueryStreamKeyLayout.KeyLayoutMismatchError);
      Assert.strictEquals(mismatch.expectedKeyLayout, single);
      Assert.strictEquals(mismatch.actualKeyLayout, explicit);
      Assert.includes(mismatch.message, QueryStreamKeyLayout.format(single));
      Assert.includes(mismatch.message, QueryStreamKeyLayout.format(explicit));
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(
          single,
          Result.getOrThrowWith(
            QueryStreamKeyLayout.fromIndex(["other", "created"]),
            identity,
          ),
        ),
        false,
      );
    });

    yield* Test.fn(
      "distinguishes zero-width keys and consecutive implicit IDs",
    )(() => {
      const zero = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"], 1),
        identity,
      );
      const one = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex([]),
        identity,
      );
      const two = QueryStreamKeyLayout.concat(one, one);
      Assert.strictEquals(QueryStreamKeyLayout.Equivalence(zero, one), false);
      Assert.strictEquals(QueryStreamKeyLayout.Equivalence(one, two), false);
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(
          two,
          QueryStreamKeyLayout.concat(one, one),
        ),
        true,
      );
      const withLabel = QueryStreamKeyLayout.concat(
        two,
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["text"]),
          identity,
        ),
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyLayout.resolvePrefix(
            withLabel,
            QueryStreamKeyLabels.make(["text"]),
          ),
        ),
        3,
      );
    });

    yield* Test.fn("renames visible labels without losing implicit positions")(
      () => {
        const layout = QueryStreamKeyLayout.concat(
          QueryStreamKeyLayout.concat(
            Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["_id"]),
              identity,
            ),
          ),
          QueryStreamKeyLayout.concat(
            Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_id"]),
              identity,
            ),
          ),
        );
        const renamed = Result.getOrThrow(
          QueryStreamKeyLayout.rename(
            layout,
            QueryStreamKeyLabels.make(["same", "same", ""]),
          ),
        );
        Assert.strictEquals(
          QueryStreamKeyLayout.format(renamed),
          '[<implicit _id>, "same", <implicit _id>, "same", ""]',
        );
        Assert.strictEquals(QueryStreamKeyLayout.runtimeWidth(renamed), 5);
        for (const incomplete of [
          [],
          ["a"],
          ["a", "b"],
          ["a", "b", "c", "d"],
        ]) {
          const replacementKeyLabels = QueryStreamKeyLabels.make(incomplete);
          const result = QueryStreamKeyLayout.rename(
            layout,
            replacementKeyLabels,
          );
          expectTypeOf(result).toEqualTypeOf<
            Result.Result<
              QueryStreamKeyLayout.QueryStreamKeyLayout<
                QueryStreamKeyLabels.QueryStreamKeyLabels<Array<string>>
              >,
              QueryStreamKeyLayout.LabelCountMismatchError
            >
          >();
          const error = result.pipe(Result.flip, Result.getOrThrow);
          Assert.instanceOf(
            error,
            QueryStreamKeyLayout.LabelCountMismatchError,
          );
          Assert.propertyEquals(error, "_tag", "LabelCountMismatchError");
          Assert.propertyEquals(
            error,
            "keyLabels",
            QueryStreamKeyLayout.visibleLabels(layout),
          );
          Assert.propertyEquals(
            error,
            "replacementKeyLabels",
            replacementKeyLabels,
          );
        }
      },
    );

    yield* Test.fn("preserves inputs through composition and renaming")(() => {
      const fieldPaths = ["text"] as const;
      const outer = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(fieldPaths),
        identity,
      );
      const joined = QueryStreamKeyLayout.concat(
        outer,
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["created"]),
          identity,
        ),
      );
      const aliases = ["body", "time"] as const;
      const renamed = Result.getOrThrow(
        QueryStreamKeyLayout.rename(joined, QueryStreamKeyLabels.make(aliases)),
      );
      deepStrictEqual(QueryStreamKeyLayout.visibleLabels(renamed), [
        "body",
        "time",
      ]);
      deepStrictEqual(QueryStreamKeyLayout.visibleLabels(joined), [
        "text",
        "created",
      ]);
      Assert.strictEquals(Object.is(renamed, joined), false);
      Assert.strictEquals(Object.is(joined, outer), false);
      deepStrictEqual(QueryStreamKeyLayout.visibleLabels(outer), ["text"]);
      Assert.strictEquals(
        Result.isFailure(
          QueryStreamKeyLayout.rename(
            joined,
            QueryStreamKeyLabels.make(["body"]),
          ),
        ),
        true,
      );
      const zero = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"], 1),
        identity,
      );
      deepStrictEqual(
        QueryStreamKeyLayout.rename(zero, QueryStreamKeyLabels.make([])).pipe(
          Result.getOrThrow,
          QueryStreamKeyLayout.visibleLabels,
        ),
        [],
      );
    });
  });

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof QueryStreamKeyLayout>(
      "QueryStreamKeyLayout",
    );
    const keyLayout = Result.getOrThrow(
      QueryStreamKeyLayout.fromIndex(["text"]),
    );
    const keyLabels = QueryStreamKeyLabels.make(["text"]);
    yield* RuntimeMarker.verify({
      original: QueryStreamKeyLayout.InvalidEqualityPrefixError,
      copy: copy.InvalidEqualityPrefixError,
      typeId:
        "~@confect/server/QueryStreamKeyLayout/InvalidEqualityPrefixError",
      fields: { fieldPaths: ["text"], eqCount: 2 },
      wire: {
        _tag: "InvalidEqualityPrefixError",
        fieldPaths: ["text"],
        eqCount: 2,
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStreamKeyLayout.InvalidLabelPrefixError,
      copy: copy.InvalidLabelPrefixError,
      typeId: "~@confect/server/QueryStreamKeyLayout/InvalidLabelPrefixError",
      fields: { keyLabels, prefixKeyLabels: keyLabels },
      wire: {
        _tag: "InvalidLabelPrefixError",
        keyLabels,
        prefixKeyLabels: keyLabels,
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStreamKeyLayout.LabelCountMismatchError,
      copy: copy.LabelCountMismatchError,
      typeId: "~@confect/server/QueryStreamKeyLayout/LabelCountMismatchError",
      fields: { keyLabels, replacementKeyLabels: keyLabels },
      wire: {
        _tag: "LabelCountMismatchError",
        keyLabels,
        replacementKeyLabels: keyLabels,
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStreamKeyLayout.KeyLayoutMismatchError,
      copy: copy.KeyLayoutMismatchError,
      typeId: "~@confect/server/QueryStreamKeyLayout/KeyLayoutMismatchError",
      fields: { expectedKeyLayout: keyLayout, actualKeyLayout: keyLayout },
      wire: {
        _tag: "KeyLayoutMismatchError",
        expectedKeyLayout: keyLayout,
        actualKeyLayout: keyLayout,
      },
    });
  });
});
