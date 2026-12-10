import { CommitTimestamp as BarrelCommitTimestamp } from "@confect/core";
import * as CommitTimestamp from "@confect/core/CommitTimestamp";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { CommitTsPlaceholder, jsonToConvex } from "convex/values";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const placeholder = jsonToConvex({ $commitTs: null });

describe("CommitTimestamp", () => {
  it("exports the same fixed schema through the barrel and leaf module", () => {
    expect(BarrelCommitTimestamp.CommitTimestamp).toBe(
      CommitTimestamp.CommitTimestamp,
    );
  });

  it("decodes and encodes the native union without wrapping either member", () => {
    expectTypeOf<typeof CommitTimestamp.CommitTimestamp.Type>().toEqualTypeOf<
      bigint | CommitTsPlaceholder
    >();
    expectTypeOf<
      typeof CommitTimestamp.CommitTimestamp.Encoded
    >().toEqualTypeOf<bigint | CommitTsPlaceholder>();
    expect(placeholder).toBeInstanceOf(CommitTsPlaceholder);

    for (const value of [
      placeholder,
      0n,
      -9_223_372_036_854_775_808n,
      9_223_372_036_854_775_807n,
    ]) {
      expect(
        Result.getOrThrow(
          Schema.decodeUnknownResult(CommitTimestamp.CommitTimestamp)(value),
        ),
      ).toBe(value);
      expect(
        Result.getOrThrow(
          Schema.encodeUnknownResult(CommitTimestamp.CommitTimestamp)(value),
        ),
      ).toBe(value);
    }
  });

  it("preserves a pending value inside a document in both codec directions", () => {
    const Doc = Schema.Struct({
      updatedAt: CommitTimestamp.CommitTimestamp,
      history: Schema.Array(CommitTimestamp.CommitTimestamp),
      previous: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
    });
    const input = { updatedAt: placeholder, history: [1n, placeholder] };

    const decoded = Result.getOrThrow(Schema.decodeUnknownResult(Doc)(input));
    const encoded = Result.getOrThrow(Schema.encodeResult(Doc)(decoded));

    expect(decoded.updatedAt).toBe(placeholder);
    expect(decoded.history).toEqual([1n, placeholder]);
    expect(encoded.updatedAt).toBe(placeholder);
    expect(encoded.history[1]).toBe(placeholder);
    expect(input).toEqual({
      updatedAt: placeholder,
      history: [1n, placeholder],
    });
  });

  it("rejects values that are neither a bigint nor the placeholder", () => {
    for (const value of [1, "1", null, undefined, {}, { $commitTs: null }]) {
      expect(() =>
        Result.getOrThrow(
          Schema.decodeUnknownResult(CommitTimestamp.CommitTimestamp)(value),
        ),
      ).toThrow(Schema.SchemaError);
    }
  });

  it("identifies the schema through optional keys and added annotations only", () => {
    const Doc = Schema.Struct({
      optional: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
    });

    expect(
      CommitTimestamp.isCommitTimestamp(CommitTimestamp.CommitTimestamp.ast),
    ).toBe(true);
    expect(
      CommitTimestamp.isCommitTimestamp(
        Schema.toEncoded(CommitTimestamp.CommitTimestamp).ast,
      ),
    ).toBe(true);
    expect(
      CommitTimestamp.isCommitTimestamp(
        CommitTimestamp.CommitTimestamp.annotate({ title: "At" }).ast,
      ),
    ).toBe(true);
    expect(CommitTimestamp.isCommitTimestamp(Doc.fields.optional.ast)).toBe(
      true,
    );
    expect(CommitTimestamp.isCommitTimestamp(Schema.BigInt.ast)).toBe(false);
    expect(
      CommitTimestamp.isCommitTimestamp(
        Schema.Union([Schema.BigInt, Schema.instanceOf(CommitTsPlaceholder)])
          .ast,
      ),
    ).toBe(false);
    expect(
      CommitTimestamp.isCommitTimestamp(
        Schema.Union([CommitTimestamp.CommitTimestamp, Schema.Null]).ast,
      ),
    ).toBe(false);
  });
});
