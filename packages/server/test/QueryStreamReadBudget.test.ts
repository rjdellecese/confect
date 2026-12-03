import * as RuntimeMarker from "./RuntimeMarker";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
import { describe, expect, it } from "@effect/vitest";
import { getDocumentSize } from "convex/values";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";

const document = { _id: "n1", _creationTime: 1, text: "hello" };
const makeBudget = (limits: typeof QueryStreamReadBudget.Limits.Encoded) =>
  Schema.decodeEffect(QueryStreamReadBudget.Limits)(limits).pipe(
    Effect.flatMap(QueryStreamReadBudget.make),
  );

describe("QueryStreamReadBudget", () => {
  it.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "rejects invalid or explicitly undefined %s",
    (field) => {
      for (const value of [
        -1,
        0.5,
        Number.NaN,
        Infinity,
        -Infinity,
        undefined,
        "1",
      ]) {
        const input =
          field === "maximumRowsRead"
            ? { maximumRowsRead: value }
            : { maximumBytesRead: value };
        const error = Schema.decodeUnknownResult(QueryStreamReadBudget.Limits)(
          input,
        ).pipe(Result.flip, Result.getOrThrow);
        expect(Schema.isSchemaError(error)).toBe(true);
        expect(error.message).toContain(field);
      }
    },
  );

  it("distinguishes absent limits from zero", () => {
    expect(
      Result.getOrThrow(Schema.decodeResult(QueryStreamReadBudget.Limits)({})),
    ).toEqual({
      maximumRowsRead: Option.none(),
      maximumBytesRead: Option.none(),
    });
    expect(
      Result.getOrThrow(
        Schema.decodeResult(QueryStreamReadBudget.Limits)({
          maximumRowsRead: 0,
          maximumBytesRead: 0,
        }),
      ),
    ).toEqual({
      maximumRowsRead: Option.some(0),
      maximumBytesRead: Option.some(0),
    });
  });

  it.effect.each(["rows", "bytes"] as const)(
    "stops at either %s limit when both limits are present",
    (firstLimit) =>
      Effect.gen(function* () {
        const budget = yield* makeBudget(
          firstLimit === "rows"
            ? { maximumRowsRead: 1, maximumBytesRead: 10_000 }
            : { maximumRowsRead: 10, maximumBytesRead: 1 },
        );
        const result = yield* budget
          .accountFor(
            Stream.fromIterable([document, document]).pipe(Stream.rechunk(1)),
          )
          .pipe(Stream.runCollect);
        expect(result).toEqual([document]);
        const counts = yield* budget.getReadCounts;
        expect(counts).toMatchObject({
          rowsRead: 1,
          bytesRead: getDocumentSize(document),
        });
        const stopped = yield* budget.isStopped;
        expect(stopped).toBe(true);
      }),
  );

  it.effect(
    "counts concurrent unlimited streams without serializing their reads",
    () =>
      Effect.gen(function* () {
        const budget = yield* makeBudget({});
        const initialCounts = yield* budget.getReadCounts;
        const firstEntered = yield* Deferred.make<void>();
        const secondEntered = yield* Deferred.make<void>();
        const first = { value: "first" };
        const second = { value: "second" };

        const collected = yield* Effect.all(
          [
            Stream.fromEffect(
              Effect.gen(function* () {
                yield* Deferred.succeed(firstEntered, undefined);
                yield* Deferred.await(secondEntered);
                return first;
              }),
            ).pipe(budget.accountFor, Stream.runCollect),
            Stream.fromEffect(
              Effect.gen(function* () {
                yield* Deferred.succeed(secondEntered, undefined);
                yield* Deferred.await(firstEntered);
                return second;
              }),
            ).pipe(budget.accountFor, Stream.runCollect),
          ],
          { concurrency: "unbounded" },
        );

        expect(collected).toEqual([[first], [second]]);
        const counts = yield* budget.getReadCounts;
        expect(counts).toEqual({
          rowsRead: 2,
          bytesRead: getDocumentSize(first) + getDocumentSize(second),
        });
        expect(initialCounts).toEqual({ rowsRead: 0, bytesRead: 0 });
        const exhausted = yield* budget.isExhausted;
        expect(exhausted).toBe(false);
        const stopped = yield* budget.isStopped;
        expect(stopped).toBe(false);
      }),
  );

  it.effect.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "recognizes exhaustion exactly at %s",
    (field) =>
      Effect.gen(function* () {
        const budget = yield* makeBudget({
          [field]:
            field === "maximumRowsRead" ? 2 : 2 * getDocumentSize(document),
        });
        const initiallyExhausted = yield* budget.isExhausted;
        expect(initiallyExhausted).toBe(false);
        for (const expected of [false, true]) {
          yield* budget
            .accountFor(Stream.make(document))
            .pipe(Stream.take(1), Stream.runDrain);
          const exhausted = yield* budget.isExhausted;
          expect(exhausted).toBe(expected);
          const stopped = yield* budget.isStopped;
          expect(stopped).toBe(false);
        }
      }),
  );

  it.effect("tracks rows and bytes without enforcing a limit", () =>
    Effect.gen(function* () {
      const budget = yield* makeBudget({});
      const initiallyStopped = yield* budget.isStopped;
      expect(initiallyStopped).toBe(false);
      const unlimited = yield* budget.isUnlimited;
      expect(unlimited).toBe(true);
      const collected = yield* budget
        .accountFor(Stream.make({ value: 1 }, { value: 2 }))
        .pipe(Stream.runCollect);
      expect(collected).toEqual([{ value: 1 }, { value: 2 }]);
      const exhausted = yield* budget.isExhausted;
      expect(exhausted).toBe(false);
      const stopped = yield* budget.isStopped;
      expect(stopped).toBe(false);
      const counts = yield* budget.getReadCounts;
      expect(counts).toEqual({
        rowsRead: 2,
        bytesRead:
          getDocumentSize({ value: 1 }) + getDocumentSize({ value: 2 }),
      });
    }),
  );

  it.effect.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "stops without pulling and finalizes the iterator when %s is zero",
    (field) =>
      Effect.gen(function* () {
        let reads = 0;
        let finalized = 0;
        const budget = yield* makeBudget({ [field]: 0 });
        const documents = Stream.fromAsyncIterable(
          {
            [Symbol.asyncIterator]: () => ({
              next: () => {
                reads++;
                return Promise.resolve({ done: false, value: { value: 1 } });
              },
              return: () => {
                finalized++;
                return Promise.resolve({ done: true, value: undefined });
              },
            }),
          },
          (error) => error,
        ).pipe(Stream.orDie);
        const exhausted = yield* budget.isExhausted;
        expect(exhausted).toBe(true);
        const collected = yield* budget
          .accountFor(documents)
          .pipe(Stream.runCollect);
        expect(collected).toEqual([]);
        expect(reads).toBe(0);
        expect(finalized).toBe(1);
        const stopped = yield* budget.isStopped;
        expect(stopped).toBe(true);
        const counts = yield* budget.getReadCounts;
        expect(counts.rowsRead).toBe(0);
        expect(counts.bytesRead).toBe(0);
      }),
  );

  it.effect.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "stops before the next leaf read when %s is exhausted",
    (field) =>
      Effect.gen(function* () {
        let reads = 0;
        const documents = Stream.fromIterable([
          document,
          { ...document, _id: "n2" },
        ]).pipe(
          Stream.rechunk(1),
          Stream.tap(() =>
            Effect.sync(() => {
              reads++;
            }),
          ),
        );
        const budget = yield* makeBudget({ [field]: 1 });
        const collected = yield* Stream.runCollect(
          budget.accountFor(documents),
        );
        expect(collected).toEqual([document]);
        expect(reads).toBe(1);
        const counts = yield* budget.getReadCounts;
        expect(counts.rowsRead).toBe(1);
        expect(counts.bytesRead).toBe(getDocumentSize(document));
        const stopped = yield* budget.isStopped;
        expect(stopped).toBe(true);
        for (let attempt = 0; attempt < 2; attempt++) {
          const repeated = yield* budget
            .accountFor(documents)
            .pipe(Stream.runCollect);
          expect(repeated).toEqual([]);
          expect(reads).toBe(1);
          const stillStopped = yield* budget.isStopped;
          expect(stillStopped).toBe(true);
          const repeatedCounts = yield* budget.getReadCounts;
          expect(repeatedCounts).toEqual(counts);
        }
      }),
  );

  it.effect("serializes accounting across concurrent leaf streams", () =>
    Effect.gen(function* () {
      const budget = yield* makeBudget({ maximumRowsRead: 1 });
      const collected = yield* Effect.forEach(
        [1, 2],
        (value) =>
          budget
            .accountFor(
              Stream.make({ value }).pipe(Stream.tap(() => Effect.yieldNow)),
            )
            .pipe(Stream.runCollect),
        { concurrency: "unbounded" },
      );
      expect(collected.flat()).toHaveLength(1);
      const stopped = yield* budget.isStopped;
      expect(stopped).toBe(true);
      expect((yield* budget.getReadCounts).rowsRead).toBe(1);
    }),
  );
});

it.effect(
  "recognizes InvalidReadLimitError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/QueryStreamReadBudget"),
      );
      const cause = Schema.decodeUnknownResult(Schema.String)(1).pipe(
        Result.flip,
        Result.getOrThrow,
      );
      yield* RuntimeMarker.verify({
        original: QueryStreamReadBudget.InvalidReadLimitError,
        copy: copy.InvalidReadLimitError,
        typeId: "~@confect/server/QueryStreamReadBudget/InvalidReadLimitError",
        fields: { cause },
        wire: { _tag: "InvalidReadLimitError", cause },
      });
    }),
);
