import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { CommitTimestamp as BarrelCommitTimestamp } from "@confect/core";
import * as CommitTimestamp from "@confect/core/CommitTimestamp";
import { CommitTsPlaceholder, jsonToConvex } from "convex/values";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const placeholder = jsonToConvex({ $commitTs: null });
export default Test.root("CommitTimestamp")(function* () {
  yield* Test.suite("CommitTimestamp")(function* () {
    yield* Test.fn(
      "exports the same fixed schema through the barrel and leaf module",
    )(() => {
      Assert.strictEquals(
        BarrelCommitTimestamp.CommitTimestamp,
        CommitTimestamp.CommitTimestamp,
      );
    });

    yield* Test.fn(
      "decodes and encodes the native union without wrapping either member",
    )(() => {
      expectTypeOf<typeof CommitTimestamp.CommitTimestamp.Type>().toEqualTypeOf<
        bigint | CommitTsPlaceholder
      >();
      expectTypeOf<
        typeof CommitTimestamp.CommitTimestamp.Encoded
      >().toEqualTypeOf<bigint | CommitTsPlaceholder>();
      Assert.instanceOf(placeholder, CommitTsPlaceholder);

      for (const value of [
        placeholder,
        0n,
        -9_223_372_036_854_775_808n,
        9_223_372_036_854_775_807n,
      ]) {
        Assert.strictEquals(
          Result.getOrThrow(
            Schema.decodeResult(CommitTimestamp.CommitTimestamp)(value),
          ),
          value,
        );
        Assert.strictEquals(
          Result.getOrThrow(
            Schema.encodeUnknownResult(CommitTimestamp.CommitTimestamp)(value),
          ),
          value,
        );
      }
    });

    yield* Test.fn(
      "preserves a pending value inside a document in both codec directions",
    )(() => {
      const Doc = Schema.Struct({
        updatedAt: CommitTimestamp.CommitTimestamp,
        history: Schema.Array(CommitTimestamp.CommitTimestamp),
        previous: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
      });
      const input = { updatedAt: placeholder, history: [1n, placeholder] };

      const decoded = Result.getOrThrow(Schema.decodeUnknownResult(Doc)(input));
      const encoded = Result.getOrThrow(Schema.encodeResult(Doc)(decoded));

      Assert.strictEquals(decoded.updatedAt, placeholder);
      assert.deepStrictEqual(decoded.history, [1n, placeholder]);
      Assert.strictEquals(encoded.updatedAt, placeholder);
      Assert.strictEquals(encoded.history[1], placeholder);
      Assert.equals(input, {
        updatedAt: placeholder,
        history: [1n, placeholder],
      });
    });

    yield* Test.fn(
      "rejects values that are neither a bigint nor the placeholder",
    )(() => {
      for (const value of [1, "1", null, undefined, {}, { $commitTs: null }]) {
        assert.throws(
          () =>
            Result.getOrThrow(
              Schema.decodeUnknownResult(CommitTimestamp.CommitTimestamp)(
                value,
              ),
            ),
          Schema.SchemaError,
        );
      }
    });

    yield* Test.fn(
      "identifies the schema through optional keys and added annotations only",
    )(() => {
      const Doc = Schema.Struct({
        optional: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
      });

      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(CommitTimestamp.CommitTimestamp.ast),
        true,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(
          Schema.toEncoded(CommitTimestamp.CommitTimestamp).ast,
        ),
        true,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(
          CommitTimestamp.CommitTimestamp.annotate({ title: "At" }).ast,
        ),
        true,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(Doc.fields.optional.ast),
        true,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(Schema.BigInt.ast),
        false,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(
          Schema.Union([Schema.BigInt, Schema.instanceOf(CommitTsPlaceholder)])
            .ast,
        ),
        false,
      );
      Assert.strictEquals(
        CommitTimestamp.isCommitTimestamp(
          Schema.Union([CommitTimestamp.CommitTimestamp, Schema.Null]).ast,
        ),
        false,
      );
    });
  });
});
