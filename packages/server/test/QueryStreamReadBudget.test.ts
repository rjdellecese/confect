import { Assert, Test } from "effect/testing";
import { partialDeepStrictEqual } from "node:assert/strict";
import * as RuntimeMarker from "./RuntimeMarker";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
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

export default Test.root("QueryStreamReadBudget")(function* () {
  yield* Test.suite("QueryStreamReadBudget")(function* () {
    for (const field of ["maximumRowsRead", "maximumBytesRead"] as const) {
      yield* Test.fn(`rejects invalid or explicitly undefined ${field}`)(() => {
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
          const error = Schema.decodeUnknownResult(
            QueryStreamReadBudget.Limits,
          )(input).pipe(Result.flip, Result.getOrThrow);
          Assert.strictEquals(Schema.isSchemaError(error), true);
          Assert.includes(error.message, field);
        }
      });
    }

    yield* Test.fn("distinguishes absent limits from zero")(() => {
      Assert.equals(
        Result.getOrThrow(
          Schema.decodeResult(QueryStreamReadBudget.Limits)({}),
        ),
        {
          maximumRowsRead: Option.none(),
          maximumBytesRead: Option.none(),
        },
      );
      Assert.equals(
        Result.getOrThrow(
          Schema.decodeResult(QueryStreamReadBudget.Limits)({
            maximumRowsRead: 0,
            maximumBytesRead: 0,
          }),
        ),
        {
          maximumRowsRead: Option.some(0),
          maximumBytesRead: Option.some(0),
        },
      );
    });

    for (const firstLimit of ["rows", "bytes"] as const) {
      yield* Test.test(
        `stops at either ${firstLimit} limit when both limits are present`,
      )(function* () {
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
        Assert.equals(result, [document]);
        const counts = yield* budget.getReadCounts;
        partialDeepStrictEqual(counts, {
          rowsRead: 1,
          bytesRead: getDocumentSize(document),
        });
        const stopped = yield* budget.isStopped;
        Assert.strictEquals(stopped, true);
      });
    }

    yield* Test.test(
      "counts concurrent unlimited streams without serializing their reads",
    )(function* () {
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

      Assert.equals(collected, [[first], [second]]);
      const counts = yield* budget.getReadCounts;
      Assert.equals(counts, {
        rowsRead: 2,
        bytesRead: getDocumentSize(first) + getDocumentSize(second),
      });
      Assert.equals(initialCounts, { rowsRead: 0, bytesRead: 0 });
      const exhausted = yield* budget.isExhausted;
      Assert.strictEquals(exhausted, false);
      const stopped = yield* budget.isStopped;
      Assert.strictEquals(stopped, false);
    });

    for (const field of ["maximumRowsRead", "maximumBytesRead"] as const) {
      yield* Test.test(`recognizes exhaustion exactly at ${field}`)(
        function* () {
          const budget = yield* makeBudget({
            [field]:
              field === "maximumRowsRead" ? 2 : 2 * getDocumentSize(document),
          });
          const initiallyExhausted = yield* budget.isExhausted;
          Assert.strictEquals(initiallyExhausted, false);
          for (const expected of [false, true]) {
            yield* budget
              .accountFor(Stream.make(document))
              .pipe(Stream.take(1), Stream.runDrain);
            const exhausted = yield* budget.isExhausted;
            Assert.strictEquals(exhausted, expected);
            const stopped = yield* budget.isStopped;
            Assert.strictEquals(stopped, false);
          }
        },
      );
    }

    yield* Test.test("tracks rows and bytes without enforcing a limit")(
      function* () {
        const budget = yield* makeBudget({});
        const initiallyStopped = yield* budget.isStopped;
        Assert.strictEquals(initiallyStopped, false);
        const unlimited = yield* budget.isUnlimited;
        Assert.strictEquals(unlimited, true);
        const collected = yield* budget
          .accountFor(Stream.make({ value: 1 }, { value: 2 }))
          .pipe(Stream.runCollect);
        Assert.equals(collected, [{ value: 1 }, { value: 2 }]);
        const exhausted = yield* budget.isExhausted;
        Assert.strictEquals(exhausted, false);
        const stopped = yield* budget.isStopped;
        Assert.strictEquals(stopped, false);
        const counts = yield* budget.getReadCounts;
        Assert.equals(counts, {
          rowsRead: 2,
          bytesRead:
            getDocumentSize({ value: 1 }) + getDocumentSize({ value: 2 }),
        });
      },
    );

    for (const field of ["maximumRowsRead", "maximumBytesRead"] as const) {
      yield* Test.test(
        `stops without pulling and finalizes the iterator when ${field} is zero`,
      )(function* () {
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
        Assert.strictEquals(exhausted, true);
        const collected = yield* budget
          .accountFor(documents)
          .pipe(Stream.runCollect);
        Assert.equals(collected, []);
        Assert.strictEquals(reads, 0);
        Assert.strictEquals(finalized, 1);
        const stopped = yield* budget.isStopped;
        Assert.strictEquals(stopped, true);
        const counts = yield* budget.getReadCounts;
        Assert.strictEquals(counts.rowsRead, 0);
        Assert.strictEquals(counts.bytesRead, 0);
      });
    }

    for (const field of ["maximumRowsRead", "maximumBytesRead"] as const) {
      yield* Test.test(
        `stops before the next leaf read when ${field} is exhausted`,
      )(function* () {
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
        Assert.equals(collected, [document]);
        Assert.strictEquals(reads, 1);
        const counts = yield* budget.getReadCounts;
        Assert.strictEquals(counts.rowsRead, 1);
        Assert.strictEquals(counts.bytesRead, getDocumentSize(document));
        const stopped = yield* budget.isStopped;
        Assert.strictEquals(stopped, true);
        for (let attempt = 0; attempt < 2; attempt++) {
          const repeated = yield* budget
            .accountFor(documents)
            .pipe(Stream.runCollect);
          Assert.equals(repeated, []);
          Assert.strictEquals(reads, 1);
          const stillStopped = yield* budget.isStopped;
          Assert.strictEquals(stillStopped, true);
          const repeatedCounts = yield* budget.getReadCounts;
          Assert.equals(repeatedCounts, counts);
        }
      });
    }

    yield* Test.test("serializes accounting across concurrent leaf streams")(
      function* () {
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
        Assert.strictEquals(collected.flat().length, 1);
        const stopped = yield* budget.isStopped;
        Assert.strictEquals(stopped, true);
        Assert.strictEquals((yield* budget.getReadCounts).rowsRead, 1);
      },
    );
  });

  yield* Test.test(
    "recognizes InvalidReadLimitError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof QueryStreamReadBudget>(
      "QueryStreamReadBudget",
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
  });
});
