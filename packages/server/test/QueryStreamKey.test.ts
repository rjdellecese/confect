import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as RuntimeMarker from "./RuntimeMarker";
import * as QueryStreamIndexPrefix from "@confect/server/QueryStreamIndexPrefix";
import * as Key from "@confect/server/QueryStreamKey";
import * as Layout from "@confect/server/QueryStreamKeyLayout";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Result from "effect/Result";

const layout = Result.getOrThrow(Layout.fromIndex(["score"]));

export default Test.root("QueryStreamKey")(function* () {
  yield* Test.suite("QueryStreamKey")(function* () {
    yield* Test.fn("distinguishes complete keys and stream prefixes")(() => {
      expectTypeOf<Key.Complete>().toExtend<Key.QueryStreamKey>();
      expectTypeOf<Key.Prefix>().toExtend<Key.QueryStreamKey>();
      expectTypeOf<Key.Complete>().not.toExtend<Key.Prefix>();
      expectTypeOf<Key.Prefix>().not.toExtend<Key.Complete>();
      expectTypeOf<readonly [number, string]>().not.toExtend<Key.Complete>();
      const values = [3, "id"] as const;
      const key = Result.getOrThrow(Key.complete(layout, values));
      Assert.strictEquals(Key.values(key), values);
      Assert.strictEquals(Key.layout(key), layout);
      const converted = Key.toPrefix(key);
      expectTypeOf(converted).toEqualTypeOf<Key.Prefix>();
      Assert.strictEquals(Key.values(converted), values);
      Assert.strictEquals(Key.layout(converted), layout);
      Assert.strictEquals(Key.isComplete(converted), false);
      for (const prefix of [[], [3], values]) {
        const parsed = Result.getOrThrow(Key.prefix(layout, prefix));
        Assert.strictEquals(Key.values(parsed), prefix);
        Assert.strictEquals(Key.layout(parsed), layout);
      }
      for (const invalid of [[], [3], [3, "id", 4]]) {
        Assert.strictEquals(
          Result.isFailure(Key.complete(layout, invalid)),
          true,
        );
      }
      Assert.strictEquals(
        Result.isFailure(Key.prefix(layout, [3, "id", 4])),
        true,
      );
    });

    yield* Test.fn("exposes the parsing guarantee for exhaustive matching")(
      () => {
        const keys: ReadonlyArray<Key.QueryStreamKey> = [
          Result.getOrThrow(Key.complete(layout, [3, "id"])),
          Result.getOrThrow(Key.prefix(layout, [3, "id"])),
        ];
        Assert.equals(
          Array.map(keys, (key) =>
            Match.value(key).pipe(
              Match.tag("Complete", (complete) => {
                expectTypeOf<typeof complete>().toEqualTypeOf<Key.Complete>();
                Assert.strictEquals(complete.layout, layout);
                return ["complete", complete.values] as const;
              }),
              Match.tag("Prefix", (prefix) => {
                expectTypeOf<typeof prefix>().toEqualTypeOf<Key.Prefix>();
                Assert.strictEquals(prefix.layout, layout);
                return ["prefix", prefix.values] as const;
              }),
              Match.exhaustive,
            ),
          ),
          [
            ["complete", [3, "id"]],
            ["prefix", [3, "id"]],
          ],
        );
      },
    );

    yield* Test.fn(
      "reads either parsing guarantee through the shared key type",
    )(() => {
      const keys: ReadonlyArray<Key.QueryStreamKey> = [
        Result.getOrThrow(Key.complete(layout, [3, "id"])),
        Result.getOrThrow(Key.prefix(layout, [3])),
      ];
      Assert.equals(Array.map(keys, Key.values), [[3, "id"], [3]]);
      Assert.equals(Array.map(keys, Key.layout), [layout, layout]);
    });

    yield* Test.fn(
      "recognizes the complete guarantee rather than the key width",
    )(() => {
      const complete = Result.getOrThrow(Key.complete(layout, [3, "id"]));
      const prefix = Result.getOrThrow(Key.prefix(layout, [3, "id"]));
      Assert.strictEquals(Key.isComplete(complete), true);
      Assert.strictEquals(Key.isComplete(prefix), false);
      Assert.strictEquals(
        Key.isComplete({ _tag: "Complete", layout, values: [3, "id"] }),
        false,
      );
      Assert.strictEquals(
        QueryStreamIndexPrefix.make(["score"], [3]).pipe(
          Result.getOrThrow,
          Key.isComplete,
        ),
        false,
      );
      Assert.strictEquals(Key.isComplete(undefined), false);
    });

    yield* Test.fn("accepts complete zero-width keys")(() => {
      const zero = Result.getOrThrow(Layout.fromIndex(["_id"], 1));
      Assert.equals(
        Key.complete(zero, []).pipe(Result.getOrThrow, Key.values),
        [],
      );
      Assert.equals(
        Key.complete(zero, []).pipe(
          Result.getOrThrow,
          Key.toPrefix,
          Key.values,
        ),
        [],
      );
      Assert.strictEquals(
        Result.isFailure(Key.prefix(zero, [undefined])),
        true,
      );
    });
  });

  yield* Test.test(
    "recognizes KeyWidthMismatchError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof Key>("QueryStreamKey");
    yield* RuntimeMarker.verify({
      original: Key.KeyWidthMismatchError,
      copy: copy.KeyWidthMismatchError,
      typeId: "~@confect/server/QueryStreamKey/KeyWidthMismatchError",
      fields: { kind: "complete", width: 1, actual: 2 },
      wire: {
        _tag: "KeyWidthMismatchError",
        kind: "complete",
        width: 1,
        actual: 2,
      },
    });
  });
});
