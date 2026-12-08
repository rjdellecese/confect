import { CommitTs as BarrelCommitTs } from "@confect/core";
import * as CommitTs from "@confect/core/CommitTs";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { CommitTsPlaceholder, jsonToConvex } from "convex/values";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const placeholder = jsonToConvex({ $commitTs: null });

describe("CommitTs", () => {
  it("exports the same fixed schema through the barrel and leaf module", () => {
    expect(BarrelCommitTs.CommitTs).toBe(CommitTs.CommitTs);
  });

  it("decodes and encodes the native union without wrapping either member", () => {
    expectTypeOf<typeof CommitTs.CommitTs.Type>().toEqualTypeOf<
      bigint | CommitTsPlaceholder
    >();
    expectTypeOf<typeof CommitTs.CommitTs.Encoded>().toEqualTypeOf<
      bigint | CommitTsPlaceholder
    >();
    expect(placeholder).toBeInstanceOf(CommitTsPlaceholder);

    for (const value of [
      placeholder,
      0n,
      -9_223_372_036_854_775_808n,
      9_223_372_036_854_775_807n,
    ]) {
      expect(
        Result.getOrThrow(Schema.decodeUnknownResult(CommitTs.CommitTs)(value)),
      ).toBe(value);
      expect(
        Result.getOrThrow(Schema.encodeUnknownResult(CommitTs.CommitTs)(value)),
      ).toBe(value);
    }
  });

  it("preserves a pending value inside a document in both codec directions", () => {
    const Doc = Schema.Struct({
      updatedAt: CommitTs.CommitTs,
      history: Schema.Array(CommitTs.CommitTs),
      previous: Schema.optionalKey(CommitTs.CommitTs),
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
        Result.getOrThrow(Schema.decodeUnknownResult(CommitTs.CommitTs)(value)),
      ).toThrow(Schema.SchemaError);
    }
  });

  it("identifies the schema through optional keys and added annotations only", () => {
    const Doc = Schema.Struct({
      optional: Schema.optionalKey(CommitTs.CommitTs),
    });

    expect(CommitTs.isCommitTs(CommitTs.CommitTs.ast)).toBe(true);
    expect(CommitTs.isCommitTs(Schema.toEncoded(CommitTs.CommitTs).ast)).toBe(
      true,
    );
    expect(
      CommitTs.isCommitTs(CommitTs.CommitTs.annotate({ title: "At" }).ast),
    ).toBe(true);
    expect(CommitTs.isCommitTs(Doc.fields.optional.ast)).toBe(true);
    expect(CommitTs.isCommitTs(Schema.BigInt.ast)).toBe(false);
    expect(
      CommitTs.isCommitTs(
        Schema.Union([Schema.BigInt, Schema.instanceOf(CommitTsPlaceholder)])
          .ast,
      ),
    ).toBe(false);
    expect(
      CommitTs.isCommitTs(Schema.Union([CommitTs.CommitTs, Schema.Null]).ast),
    ).toBe(false);
  });
});
