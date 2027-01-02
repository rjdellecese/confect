import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { format } from "node:util";
import { partialDeepStrictEqual } from "node:assert/strict";
import * as Array from "effect/Array";
import { identity } from "effect/Function";
import * as QueryStreamKey from "@confect/server/QueryStreamKey";
import * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import * as QueryStreamKeyValues from "@confect/server/QueryStreamKeyValues";
import * as QueryStreamCursor from "@confect/server/QueryStreamCursor";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

const complete = (
  layout: QueryStreamKeyLayout.QueryStreamKeyLayout,
  values: QueryStreamKeyValues.QueryStreamKeyValues,
) => Result.getOrThrowWith(QueryStreamKey.complete(layout, values), identity);
const encodeCursor =
  (layout: QueryStreamKeyLayout.QueryStreamKeyLayout) =>
  (values: QueryStreamKeyValues.QueryStreamKeyValues) =>
    Schema.encodeResult(QueryStreamCursor.fromKeyLayout(layout))(
      complete(layout, values),
    ).pipe(Result.getOrThrow);

export default Test.root("QueryStreamCursor")(function* () {
  yield* Test.suite("QueryStreamCursor schema")(function* () {
    yield* Test.fn("defines the cursor envelope and its JSON codec")(() => {
      const envelope = {
        runtimeLabels: ["text", "_creationTime", "_id"],
        keyValues: ["apple", 1, "id"],
      };
      const cursor = Schema.decodeResult(QueryStreamCursor.QueryStreamCursor)(
        envelope,
      ).pipe(Result.getOrThrow);
      Assert.equals(cursor, envelope);
      Assert.equals(
        Schema.encodeResult(QueryStreamCursor.QueryStreamCursor)(cursor).pipe(
          Result.getOrThrow,
        ),
        envelope,
      );
      expectTypeOf<
        typeof QueryStreamCursor.QueryStreamCursor.Encoded
      >().toEqualTypeOf<{
        readonly runtimeLabels: ReadonlyArray<string>;
        readonly keyValues: ReadonlyArray<Schema.Json>;
      }>();
      const json = Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor);
      const serializedCursor =
        '{"runtimeLabels":["text","_creationTime","_id"],"keyValues":["apple",1,"id"]}';
      Assert.strictEquals(
        Schema.encodeResult(json)(cursor).pipe(Result.getOrThrow),
        serializedCursor,
      );
      Assert.equals(
        Schema.decodeResult(json)(serializedCursor).pipe(Result.getOrThrow),
        cursor,
      );
      expectTypeOf(cursor).toEqualTypeOf<QueryStreamCursor.QueryStreamCursor>();
      expectTypeOf<QueryStreamCursor.QueryStreamCursor>().toEqualTypeOf<{
        readonly runtimeLabels: ReadonlyArray<string>;
        readonly keyValues: QueryStreamKeyValues.QueryStreamKeyValues;
      }>();
      Assert.strictEquals(
        encodeCursor(
          Result.getOrThrowWith(
            QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
            identity,
          ),
        )(["apple", 1, "id"]),
        serializedCursor,
      );
    });

    yield* Test.test(
      "checks runtime label and value counts during construction",
    )(function* () {
      const error = yield* QueryStreamCursor.QueryStreamCursor.makeEffect({
        runtimeLabels: ["text"],
        keyValues: [],
      }).pipe(Effect.flip);
      Assert.strictEquals(SchemaIssue.isIssue(error), true);
    });

    for (const input of [
      null,
      undefined,
      { runtimeLabels: [1], keyValues: ["apple"] },
      { runtimeLabels: ["text"], keyValues: [] },
      { runtimeLabels: ["text"], keyValues: [undefined] },
      {
        runtimeLabels: ["text"],
        keyValues: [{ $integer: "invalid" }],
      },
      { runtimeLabels: ["text"], keyValues: [{ $undefined: false }] },
      {
        runtimeLabels: ["text"],
        keyValues: [{ $undefined: true, extra: 1 }],
      },
    ]) {
      yield* Test.fn(
        `rejects an invalid envelope through the schema: ${format("%j", input)}`,
      )(() => {
        for (const envelope of input === undefined
          ? [undefined, []]
          : [input]) {
          Assert.isFailure(
            Schema.decodeUnknownResult(QueryStreamCursor.QueryStreamCursor)(
              envelope,
            ),
          );
        }
      });
    }
  });

  yield* Test.suite("QueryStreamCursor serialization")(function* () {
    yield* Test.fn(
      "round-trips Convex values and missing fields with their layout",
    )(() => {
      const keyValues: QueryStreamKeyValues.QueryStreamKeyValues = [
        undefined,
        null,
        true,
        "apple",
        1,
        2n,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        new Uint8Array([1, 2, 3]).buffer,
        ["nested"],
        { nested: "value" },
      ];
      const fieldPaths = Array.map(keyValues, (_, index) =>
        index === keyValues.length - 1 ? "_id" : `field${index}`,
      );
      const layout = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(fieldPaths),
        identity,
      );
      const cursor = encodeCursor(layout)(keyValues);

      Assert.strictEquals(
        Schema.is(QueryStreamKeyValues.QueryStreamKeyValues)(keyValues),
        true,
      );
      partialDeepStrictEqual(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(cursor).pipe(
          Result.getOrThrow,
        ),
        {
          runtimeLabels: fieldPaths,
        },
      );
      Assert.equals(
        Schema.decodeResult(
          Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor),
        )(cursor).pipe(Result.getOrThrow).keyValues,
        keyValues,
      );
      Assert.equals(
        QueryStreamKey.values(
          Schema.decodeResult(QueryStreamCursor.fromKeyLayout(layout))(
            cursor,
          ).pipe(Result.getOrThrow),
        ),
        keyValues,
      );
    });

    yield* Test.fn("serializes aliases and every implicit ID")(() => {
      const layout = Result.getOrThrow(
        QueryStreamKeyLayout.rename(
          QueryStreamKeyLayout.concat(
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(
                ["author.role", "_creationTime"],
                1,
              ),
              identity,
            ),
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text"]),
              identity,
            ),
          ),
          QueryStreamKeyLabels.make(["created", "body"]),
        ),
      );
      const codec = QueryStreamCursor.fromKeyLayout(layout);
      const keyValues = [123, "outer-id", "hello", "inner-id"];
      const encoded = Schema.encodeResult(codec)(
        complete(layout, keyValues),
      ).pipe(Result.getOrThrow);
      Assert.equals(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          encoded,
        ).pipe(Result.getOrThrow),
        {
          runtimeLabels: ["created", "_id", "body", "_id"],
          keyValues,
        },
      );
      Assert.equals(
        QueryStreamKey.values(
          Schema.decodeResult(codec)(encoded).pipe(Result.getOrThrow),
        ),
        keyValues,
      );
    });

    yield* Test.fn(
      "projects explicit and implicit ID positions to the same cursor label",
    )(() => {
      const explicit = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"]),
        identity,
      );
      const implicit = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex([]),
        identity,
      );
      Assert.strictEquals(
        QueryStreamKeyLayout.Equivalence(explicit, implicit),
        false,
      );
      const serialized = encodeCursor(explicit)(["id"]);
      Assert.strictEquals(encodeCursor(implicit)(["id"]), serialized);
    });

    yield* Test.fn("requires a complete key belonging to the encoder's layout")(
      () => {
        const layout = Result.getOrThrow(
          QueryStreamKeyLayout.fromIndex(["text"]),
        );
        const other = Result.getOrThrow(
          QueryStreamKeyLayout.fromIndex(["body"]),
        );
        const codec = QueryStreamCursor.fromKeyLayout(layout);
        expectTypeOf<
          Parameters<ReturnType<typeof Schema.encodeResult<typeof codec>>>[0]
        >().toEqualTypeOf<QueryStreamKey.Complete>();
        Assert.includes(
          Assert.throws(
            () =>
              Schema.encodeResult(codec)(complete(other, ["hello", "id"])).pipe(
                Result.getOrThrow,
              ),
            Error,
          ).message,
          "Cursor key does not belong to the stream layout",
        );
        Assert.strictEquals(
          Result.isFailure(Schema.encodeUnknownResult(codec)(["hello", "id"])),
          true,
        );
        const decoded = Schema.decodeResult(codec)(
          Schema.encodeResult(codec)(complete(layout, ["hello", "id"])).pipe(
            Result.getOrThrow,
          ),
        ).pipe(Result.getOrThrow);
        Assert.strictEquals(QueryStreamKey.layout(decoded), layout);
        Assert.equals(QueryStreamKey.values(decoded), ["hello", "id"]);
      },
    );

    for (const cursor of [
      "not-json",
      "null",
      "[]",
      '["apple",1,"id"]',
      '{"runtimeLabels":["text"]}',
      '{"runtimeLabels":"text","keyValues":["apple"]}',
      '{"runtimeLabels":[1],"keyValues":["apple"]}',
      '{"runtimeLabels":["text"],"keyValues":"apple"}',
      '{"runtimeLabels":["text"],"keyValues":[]}',
      '{"runtimeLabels":["text"],"keyValues":[{"$integer":"invalid"}]}',
    ]) {
      yield* Test.fn(`rejects malformed cursor ${cursor}`)(() => {
        Assert.throws(
          () =>
            Schema.decodeResult(
              Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor),
            )(cursor).pipe(Result.getOrThrow).keyValues,
          Schema.SchemaError,
        );
      });
    }

    yield* Test.fn(
      "validates runtime labels and their order, not just their count",
    )(() => {
      const cursor = encodeCursor(
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
          identity,
        ),
      )(["apple", 1, "id"]);

      for (const layout of [
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["body", "_creationTime"]),
          identity,
        ),
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_creationTime", "text"]),
          identity,
        ),
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["text"]),
          identity,
        ),
      ]) {
        Assert.throws(
          () =>
            QueryStreamKey.values(
              Schema.decodeResult(QueryStreamCursor.fromKeyLayout(layout))(
                cursor,
              ).pipe(Result.getOrThrow),
            ),
          Schema.SchemaError,
        );
      }
    });

    yield* Test.fn("distinguishes an empty key from the end sentinel")(() => {
      const cursor = encodeCursor(
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_id"], 1),
          identity,
        ),
      )([]);

      Assert.notStrictEquals(cursor, QueryStreamCursor.END_CURSOR);
      Assert.equals(
        QueryStreamKey.values(
          Schema.decodeResult(
            QueryStreamKeyLayout.fromIndex(["_id"], 1).pipe(
              Result.getOrThrowWith(identity),
              QueryStreamCursor.fromKeyLayout,
            ),
          )(cursor).pipe(Result.getOrThrow),
        ),
        [],
      );
    });

    yield* Test.test(
      "round-trips native cursor values through the standard effectful schema APIs",
    )(function* () {
      const value = yield* QueryStreamCursor.QueryStreamCursor.makeEffect({
        runtimeLabels: ["optional", "integer", "bytes"],
        keyValues: [undefined, 42n, new Uint8Array([1, 2]).buffer],
      });
      const encoded = yield* Schema.encodeEffect(
        QueryStreamCursor.QueryStreamCursor,
      )(value);
      const decoded = yield* Schema.decodeEffect(
        QueryStreamCursor.QueryStreamCursor,
      )(encoded);
      Assert.equals(decoded, value);
      Assert.equals(encoded, {
        runtimeLabels: value.runtimeLabels,
        keyValues: [
          { $undefined: true },
          { $integer: "KgAAAAAAAAA=" },
          { $bytes: "AQI=" },
        ],
      });

      const layout = Result.getOrThrow(
        QueryStreamKeyLayout.rename(
          Result.getOrThrowWith(
            QueryStreamKeyLayout.fromIndex(["optional", "integer", "_id"]),
            identity,
          ),
          QueryStreamKeyLabels.make(["optional", "integer", "bytes"]),
        ),
      );
      const serialized = yield* Schema.encodeEffect(
        Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor),
      )(value);
      const bound = QueryStreamCursor.fromKeyLayout(layout);
      expectTypeOf<
        typeof bound.Type
      >().toEqualTypeOf<QueryStreamKey.Complete>();
      expectTypeOf<typeof bound.Encoded>().toEqualTypeOf<string>();
      const value2 = yield* Schema.decodeEffect(bound)(serialized);
      Assert.equals(QueryStreamKey.values(value2), value.keyValues);
      const value3 = yield* Schema.encodeEffect(bound)(
        complete(layout, value.keyValues),
      );
      Assert.strictEquals(value3, serialized);
    });
  });
});
