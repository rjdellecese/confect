import * as Array from "effect/Array";
import * as Table from "@confect/server/Table";
import * as QueryStreamIndexRange from "@confect/server/QueryStreamIndexRange";
import type * as QueryStreamKeyValues from "@confect/server/QueryStreamKeyValues";
import type * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
import { assert, describe, expect, it } from "@effect/vitest";
import * as QueryStream from "@confect/server/QueryStream";
import { compareValues } from "convex/values";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const table = Table.make(() => Schema.Struct({ group: Schema.String }))(
  "documents",
);
const distinctFields: ReadonlyArray<string> = ["group"];

const documents = [
  { _id: "a1", _creationTime: 1, group: "a" },
  { _id: "a2", _creationTime: 2, group: "a" },
  { _id: "b1", _creationTime: 3, group: "b" },
  { _id: "b2", _creationTime: 4, group: "b" },
];

interface RecordedConstraint {
  readonly _tag: "eq" | "gt" | "gte" | "lt" | "lte";
  readonly field: string;
  readonly value: QueryStreamKeyValues.KeyValue;
}

type Document = (typeof documents)[number];

interface ReaderRun {
  readonly order: QueryStreamOrderDirection.QueryStreamOrderDirection;
  next: number;
  returned: number;
  settled: number;
}

const pendingRead = (iterator: number) => ({
  iterator,
  entered: Promise.withResolvers<{
    finished: Promise<IteratorResult<Document>>;
  }>(),
  release: Promise.withResolvers<void>(),
});

const makeReader = (pending?: ReturnType<typeof pendingRead>) => {
  const runs: Array<ReaderRun> = [];
  const events: Array<string> = [];
  const reader: QueryStream.ReflectionReader = {
    query: () => ({
      withIndex: (_indexName, indexRange) => {
        const operations: Array<RecordedConstraint> = [];
        const record =
          (_tag: RecordedConstraint["_tag"]) =>
          (field: string, value: RecordedConstraint["value"]) => {
            operations.push({ _tag, field, value });
            return builder;
          };
        const builder = {
          eq: record("eq"),
          gt: record("gt"),
          gte: record("gte"),
          lt: record("lt"),
          lte: record("lte"),
        };
        indexRange?.(builder);
        return {
          order: (order) => ({
            [Symbol.asyncIterator]: () => {
              const id = runs.length;
              const run: ReaderRun = {
                order,
                next: 0,
                returned: 0,
                settled: 0,
              };
              runs.push(run);
              events.push(`${id}:open:${order}`);
              const matching = Array.filter(documents, (document) =>
                Array.every(operations, ({ _tag, field, value }) => {
                  if (
                    field !== "group" &&
                    field !== "_creationTime" &&
                    field !== "_id"
                  ) {
                    throw new Error(`Unexpected index field: ${field}`);
                  }
                  const comparison = compareValues(document[field], value);
                  switch (_tag) {
                    case "eq":
                      return comparison === 0;
                    case "gt":
                      return comparison > 0;
                    case "gte":
                      return comparison >= 0;
                    case "lt":
                      return comparison < 0;
                    case "lte":
                      return comparison <= 0;
                  }
                }),
              );
              if (order === "desc") {
                matching.reverse();
              }
              let position = 0;
              const result = (): IteratorResult<Document> => {
                run.settled++;
                const value = matching[position++];
                return value === undefined
                  ? { done: true, value: undefined }
                  : { done: false, value };
              };
              return {
                next: () => {
                  run.next++;
                  events.push(`${id}:next`);
                  if (pending?.iterator === id) {
                    const finished = pending.release.promise.then(result);
                    pending.entered.resolve({ finished });
                    return finished;
                  }
                  return Promise.resolve(result());
                },
                return: () => {
                  run.returned++;
                  events.push(`${id}:return`);
                  return Promise.resolve({
                    done: true as const,
                    value: undefined,
                  });
                },
              };
            },
          }),
        };
      },
    }),
  };
  const stream = QueryStream.fromReflection<Document, "asc">({
    reader,
    table,
    indexName: "by_group",
    indexFieldPaths: ["group", "_creationTime"],
    indexRange: QueryStreamIndexRange.builder<
      Document,
      ["group", "_creationTime"]
    >(),
    orderDirection: "asc",
  });
  return { stream, runs, events };
};

describe("QueryStream iterator lifecycle", () => {
  it.effect.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "rejects invalid %s before starting a database read",
    (field) =>
      Effect.gen(function* () {
        const reader = makeReader();
        const defect = yield* QueryStream.paginate(reader.stream, {
          cursor: null,
          numItems: 10,
          [field]: -1,
        }).pipe(Effect.catchDefect(Effect.succeed));
        const isInvalidLimit = Schema.is(QueryStream.InvalidReadLimitError)(
          defect,
        );
        assert(isInvalidLimit);
        expect(Schema.isSchemaError(defect.cause)).toBe(true);
        expect(defect.message).toContain(field);
        expect(reader.events).toEqual([]);
      }),
  );

  it.effect(
    "preserves the page budget during nested public stream consumption",
    () =>
      Effect.gen(function* () {
        const outer = makeReader();
        const inner = makeReader();
        const stream = outer.stream.pipe(
          QueryStream.mapEffect((document) =>
            Stream.runCollect(inner.stream).pipe(
              Effect.map((nested) => ({ document, nested })),
            ),
          ),
        );

        const page = yield* QueryStream.paginate(stream, {
          cursor: null,
          numItems: 10,
          maximumRowsRead: 2,
        });

        expect(page.page).toEqual([
          { document: documents[0], nested: [documents[0]] },
        ]);
        expect(page.pageStatus).toBe("SplitRequired");
        expect(outer.runs).toEqual([
          { order: "asc", next: 1, returned: 1, settled: 1 },
        ]);
        expect(inner.runs).toEqual([
          { order: "asc", next: 1, returned: 1, settled: 1 },
        ]);
        const serviceOptionResult = yield* Effect.serviceOption(
          QueryStreamReadBudget.QueryStreamReadBudget,
        );
        expect(Option.isNone(serviceOptionResult)).toBe(true);
      }),
  );

  it.effect(
    "restores the enclosing budget after successful and failed pagination",
    () =>
      Effect.gen(function* () {
        const value2 = yield* Schema.decodeEffect(QueryStreamReadBudget.Limits)(
          {
            maximumRowsRead: 10,
          },
        );
        const enclosing = yield* QueryStreamReadBudget.make(value2);
        const reader = makeReader();

        yield* Effect.gen(function* () {
          const page = yield* QueryStream.paginate(reader.stream, {
            cursor: null,
            numItems: 10,
            maximumRowsRead: 1,
          });
          expect(page.page).toEqual([documents[0]]);
          const QueryStreamReadBudgetResult =
            yield* QueryStreamReadBudget.QueryStreamReadBudget;
          expect(QueryStreamReadBudgetResult).toBe(enclosing);

          const error = yield* QueryStream.paginate(reader.stream, {
            cursor: null,
            numItems: 10,
            maximumRowsRead: 0,
          }).pipe(Effect.flip);
          expect(error).toBeInstanceOf(QueryStream.ReadBudgetExceededError);
          const QueryStreamReadBudgetResult2 =
            yield* QueryStreamReadBudget.QueryStreamReadBudget;
          expect(QueryStreamReadBudgetResult2).toBe(enclosing);
        }).pipe(
          Effect.provideService(
            QueryStreamReadBudget.QueryStreamReadBudget,
            enclosing,
          ),
        );

        expect((yield* enclosing.getReadCounts).rowsRead).toBe(0);
        const serviceOptionResult2 = yield* Effect.serviceOption(
          QueryStreamReadBudget.QueryStreamReadBudget,
        );
        expect(Option.isNone(serviceOptionResult2)).toBe(true);
      }),
  );

  it.effect.each(["maximumRowsRead", "maximumBytesRead"] as const)(
    "reports zero reads when %s is zero",
    (limit) =>
      Effect.gen(function* () {
        const reader = makeReader();
        const error = yield* QueryStream.paginate(reader.stream, {
          cursor: null,
          numItems: 10,
          [limit]: 0,
        }).pipe(Effect.flip);
        expect(error).toBeInstanceOf(QueryStream.ReadBudgetExceededError);
        expect(error).toMatchObject({ rowsRead: 0, bytesRead: 0 });
        expect(Array.every(reader.runs, (run) => run.next === 0)).toBe(true);
      }),
  );

  it.effect("isolates budget limits and status across page executions", () =>
    Effect.gen(function* () {
      const gate = pendingRead(0);
      const reader = makeReader(gate);
      const budgeted = QueryStream.paginate(reader.stream, {
        cursor: null,
        numItems: 10,
        maximumRowsRead: 1,
      });
      const pending = yield* budgeted.pipe(Effect.forkScoped);
      yield* Effect.promise(() => gate.entered.promise);

      const unlimited = yield* QueryStream.paginate(reader.stream, {
        cursor: null,
        numItems: 3,
      });
      expect(unlimited.page).toEqual(documents.slice(0, 3));
      expect(unlimited.pageStatus).toBeUndefined();

      gate.release.resolve();
      const first = yield* Fiber.join(pending);
      expect(first.page).toEqual([documents[0]]);
      expect(first.pageStatus).toBe("SplitRequired");

      const repeated = yield* budgeted;
      expect(repeated).toEqual(first);
      expect(reader.runs).toEqual([
        { order: "asc", next: 1, returned: 1, settled: 1 },
        { order: "asc", next: 3, returned: 1, settled: 3 },
        { order: "asc", next: 1, returned: 1, settled: 1 },
      ]);
    }),
  );

  it.effect("closes a budget-protected leaf when the page succeeds early", () =>
    Effect.gen(function* () {
      const reader = makeReader();
      const page = yield* QueryStream.paginate(reader.stream, {
        cursor: null,
        numItems: 1,
        maximumRowsRead: 10,
      });

      expect(page.page).toEqual([documents[0]]);
      expect(reader.runs).toEqual([
        { order: "asc", next: 1, returned: 1, settled: 1 },
      ]);
      expect(reader.events).toEqual(["0:open:asc", "0:next", "0:return"]);
    }),
  );

  it.effect(
    "closes reverse distinct discovery before opening its representative probe",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const head = yield* reader.stream.pipe(
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
          Stream.runHead,
        );

        expect(head).toEqual(Option.some(documents[2]));
        expect(reader.runs).toEqual([
          { order: "desc", next: 1, returned: 1, settled: 1 },
          { order: "asc", next: 1, returned: 1, settled: 1 },
        ]);
        expect(reader.events).toEqual([
          "0:open:desc",
          "0:next",
          "0:return",
          "1:open:asc",
          "1:next",
          "1:return",
        ]);
      }),
  );

  it.effect(
    "closes both short-lived readers when reverse distinct pagination succeeds early",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const page = yield* reader.stream.pipe(
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
          QueryStream.paginate({
            cursor: null,
            numItems: 1,
            maximumRowsRead: 10,
          }),
        );

        expect(page.page).toEqual([documents[2]]);
        expect(reader.events).toEqual([
          "0:open:desc",
          "0:next",
          "0:return",
          "1:open:asc",
          "1:next",
          "1:return",
        ]);
      }),
  );

  it.effect(
    "stops a representative probe at its first unfiltered document",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const head = yield* reader.stream.pipe(
          QueryStream.filter((document) => document._id !== "b1"),
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
          Stream.runHead,
        );

        expect(head).toEqual(Option.some(documents[3]));
        expect(reader.runs).toEqual([
          { order: "desc", next: 1, returned: 1, settled: 1 },
          { order: "asc", next: 2, returned: 1, settled: 2 },
        ]);
        expect(reader.events).toEqual([
          "0:open:desc",
          "0:next",
          "0:return",
          "1:open:asc",
          "1:next",
          "1:next",
          "1:return",
        ]);
      }),
  );

  it.effect(
    "retains the first probe key when its entire group is filtered out",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const reversed = reader.stream.pipe(
          QueryStream.filter((document) => document.group !== "b"),
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
        );
        const head = yield* Stream.runHead(reversed.annotated).pipe(
          Effect.provideServiceEffect(
            QueryStreamReadBudget.QueryStreamReadBudget,
            QueryStreamReadBudget.make({
              maximumRowsRead: Option.none(),
              maximumBytesRead: Option.none(),
            }),
          ),
        );

        expect(head).toEqual(
          Option.some(
            new QueryStream.Element({
              doc: Option.none(),
              keyValues: ["b", 3, "b1"],
            }),
          ),
        );
        expect(reader.runs).toEqual([
          { order: "desc", next: 1, returned: 1, settled: 1 },
          { order: "asc", next: 3, returned: 1, settled: 3 },
        ]);
        expect(reader.events).toEqual([
          "0:open:desc",
          "0:next",
          "0:return",
          "1:open:asc",
          "1:next",
          "1:next",
          "1:next",
          "1:return",
        ]);
      }),
  );

  it.effect(
    "closes the leaf when its read budget produces a partial page",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const page = yield* QueryStream.paginate(reader.stream, {
          cursor: null,
          numItems: 10,
          maximumRowsRead: 2,
        });

        expect(page.page).toEqual(documents.slice(0, 2));
        expect(page.isDone).toBe(false);
        expect(reader.runs).toEqual([
          { order: "asc", next: 2, returned: 1, settled: 2 },
        ]);
      }),
  );

  it.effect(
    "closes reverse discovery when the budget cannot fund a representative",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const error = yield* reader.stream.pipe(
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
          QueryStream.paginate({
            cursor: null,
            numItems: 10,
            maximumRowsRead: 1,
          }),
          Effect.flip,
        );

        expect(error).toBeInstanceOf(QueryStream.ReadBudgetExceededError);
        expect(error).toMatchObject({ rowsRead: 1 });
        expect(reader.events).toEqual(["0:open:desc", "0:next", "0:return"]);
      }),
  );

  it.effect(
    "closes a representative probe when filtering exhausts its budget",
    () =>
      Effect.gen(function* () {
        const reader = makeReader();
        const error = yield* reader.stream.pipe(
          QueryStream.filter((document) => document._id !== "b1"),
          QueryStream.distinct(distinctFields),
          QueryStream.reverse,
          QueryStream.paginate({
            cursor: null,
            numItems: 10,
            maximumRowsRead: 2,
          }),
          Effect.flip,
        );

        expect(error).toBeInstanceOf(QueryStream.ReadBudgetExceededError);
        expect(error).toMatchObject({ rowsRead: 2 });
        expect(reader.events).toEqual([
          "0:open:desc",
          "0:next",
          "0:return",
          "1:open:asc",
          "1:next",
          "1:return",
        ]);
      }),
  );

  it.effect.each([
    "leaf",
    "reverse discovery",
    "representative probe",
  ] as const)(
    "releases %s while next is pending and ignores its later resolution",
    (stage) =>
      Effect.gen(function* () {
        const iterator = stage === "representative probe" ? 1 : 0;
        const gate = pendingRead(iterator);
        const reader = makeReader(gate);
        const examined: Array<string> = [];
        let processed = 0;
        const observed = reader.stream.pipe(
          QueryStream.filterEffect((document) =>
            Effect.sync(() => {
              examined.push(document._id);
              return true;
            }),
          ),
        );
        const stream =
          stage === "leaf"
            ? observed
            : observed.pipe(
                QueryStream.distinct(distinctFields),
                QueryStream.reverse,
              );
        const fiber = yield* stream.pipe(
          QueryStream.mapEffect((document) =>
            Effect.sync(() => {
              processed++;
              return document;
            }),
          ),
          QueryStream.paginate({
            cursor: null,
            numItems: 10,
            maximumRowsRead: 10,
          }),
          Effect.forkScoped,
        );

        const { finished } = yield* Effect.promise(() => gate.entered.promise);
        expect(reader.runs[iterator]).toMatchObject({
          next: 1,
          returned: 0,
          settled: 0,
        });
        yield* Fiber.interrupt(fiber);
        const awaitResult = yield* Fiber.await(fiber);
        expect(Exit.hasInterrupts(awaitResult)).toBe(true);
        expect(reader.runs).toHaveLength(iterator + 1);
        for (const run of reader.runs) {
          expect(run.returned).toBe(1);
        }
        expect(reader.runs[iterator]?.settled).toBe(0);
        expect(processed).toBe(0);
        expect(examined).toEqual(iterator === 1 ? ["b2"] : []);
        const eventsAfterInterruption = [...reader.events];

        gate.release.resolve();
        yield* Effect.promise(() => finished);
        expect(reader.runs[iterator]?.settled).toBe(1);
        expect(reader.events).toEqual(eventsAfterInterruption);
        expect(processed).toBe(0);
        expect(examined).toEqual(iterator === 1 ? ["b2"] : []);
      }),
  );
});
