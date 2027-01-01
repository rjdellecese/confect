import { FunctionSpec, Ref } from "@confect/core";
import {
  OptimisticLocalStore,
  insertAtBottomIfLoaded,
  insertAtPosition,
  insertAtTop,
  optimisticallyUpdateValueInPaginatedQuery,
} from "@confect/react";
import type { PaginatedQueryArgs, PaginatedQueryItem } from "@confect/react";
import { getFunctionName } from "convex/server";
import type {
  PaginationOptions,
  PaginationResult,
  RegisteredQuery,
} from "convex/server";
import type { OptimisticLocalStore as NativeStore } from "convex/browser";
import { insertAtPosition as nativeInsertAtPosition } from "convex/react";
import { compareValues } from "convex/values";
import type { Value } from "convex/values";
import * as Array from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "expect-type";
import { Assert, Test, Spy } from "effect/testing";
import assert from "node:assert/strict";

const query = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "list",
    args: () => ({
      channel: Schema.FiniteFromString,
      filter: Schema.Struct({ archived: Schema.Boolean }),
      label: Schema.optionalKey(Schema.String),
    }),
    item: () =>
      Schema.Struct({
        rank: Schema.FiniteFromString,
        at: Schema.DateFromString,
      }),
  }),
);
const noArgsQuery = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "all",
    item: () => Schema.Finite,
  }),
);
const plainQuery = Ref.make(
  "notes",
  FunctionSpec.publicQuery({ name: "count", returns: () => Schema.Finite }),
);
const args = { channel: 1, filter: { archived: false } };
const at = Result.getOrThrow(
  Schema.decodeResult(Schema.DateFromString)("2026-01-01T00:00:00.000Z"),
);
const makeItem = (rank: number) => ({ rank, at });

type Entry = {
  name: string;
  args: Record<string, Value>;
  value: Value | undefined;
};

const makeEntry = (
  ranks: Array<number> | undefined,
  cursor: string | null = null,
  isDone = false,
  id = 1,
  channel = "1",
) =>
  ({
    name: "notes:list",
    args: {
      channel,
      filter: { archived: false },
      paginationOpts: { cursor, numItems: 2, id },
    },
    value:
      ranks === undefined
        ? undefined
        : {
            page: Array.map(ranks, (rank) => ({
              rank: String(rank),
              at: at.toISOString(),
            })),
            continueCursor: cursor === null ? "next" : "end",
            isDone,
            splitCursor: "split",
            pageStatus: "SplitRecommended",
          },
  }) satisfies Entry;

const harness = (entries: Array<Entry>) => {
  const wire = {
    getAllQueries: Spy.make<NativeStore["getAllQueries"]>(
      (ref) =>
        Array.filter(
          entries,
          (entry) => entry.name === getFunctionName(ref),
        ) as ReturnType<NativeStore["getAllQueries"]>,
    ),
    getQuery: () => undefined,
    setQuery: Spy.make<Parameters<NativeStore["setQuery"]>>(),
  };
  return { store: OptimisticLocalStore.make(wire), wire };
};

const writtenRanks = (wire: ReturnType<typeof harness>["wire"]) =>
  Array.map(Spy.args(wire.setQuery), ([, , value]) =>
    Array.map(
      Result.getOrThrow(
        Schema.decodeUnknownResult(
          Schema.Struct({
            page: Schema.Array(
              Schema.Struct({ rank: Schema.FiniteFromString }),
            ),
          }),
        )(value),
      ).page,
      (item) => item.rank,
    ),
  );

const NumericPage = Schema.Struct({ page: Schema.Array(Schema.Finite) });
const writtenNumberPages = (wire: ReturnType<typeof harness>["wire"]) =>
  Array.map(
    Spy.args(wire.setQuery),
    ([, , value]) =>
      Result.getOrThrow(Schema.decodeUnknownResult(NumericPage)(value)).page,
  );

const generic = <Query extends Ref.AnyPublicPaginatedQuery>(
  store: OptimisticLocalStore.OptimisticLocalStore,
  ref: Query,
  item: PaginatedQueryItem<Query>,
  argsToMatch: Partial<PaginatedQueryArgs<Query>>,
) =>
  insertAtTop({
    paginatedQuery: ref,
    localQueryStore: store,
    item,
    argsToMatch,
  });

export default Test.root("OptimisticLocalStore")(function* () {
  yield* Test.suite("optimisticallyUpdateValueInPaginatedQuery")(function* () {
    yield* Test.fn(
      "keeps codec failures synchronous at the store boundary without writing pages",
    )(() => {
      const { store, wire } = harness([makeEntry([1, 3], null, true)]);
      const invalidArgs = { ...args, channel: Number.NaN };
      const options = {
        paginatedQuery: query,
        localQueryStore: store,
        argsToMatch: invalidArgs,
        item: makeItem(2),
      };
      const operations = [
        () =>
          optimisticallyUpdateValueInPaginatedQuery(
            store,
            query,
            invalidArgs,
            (item) => item,
          ),
        () => insertAtTop(options),
        () => insertAtBottomIfLoaded(options),
        () =>
          insertAtPosition({
            ...options,
            sortOrder: "asc",
            sortKeyFromItem: (item) => item.rank,
          }),
      ];
      Array.forEach(operations, (operation) => {
        const result = Result.try(operation);
        result.pipe(
          Result.match({
            onFailure: (failure) =>
              Assert.instanceOf(failure, Schema.SchemaError),
            onSuccess: () => Assert.fail("Expected a schema encoding error"),
          }),
        );
      });
      Assert.strictEquals(Spy.calls(wire.setQuery).length, 0);
    });

    yield* Test.fn(
      "matches omitted and explicitly undefined optional fields on the wire for all helpers",
    )(() => {
      const optionalQuery = Ref.make(
        "optional",
        FunctionSpec.publicPaginatedQuery({
          name: "list",
          args: () => ({
            label: Schema.optional(Schema.String),
            filter: Schema.Struct({ label: Schema.optional(Schema.String) }),
          }),
          item: () => Schema.Finite,
        }),
      );
      const entries: Array<Entry> = [
        {
          name: "optional:list",
          args: { filter: {}, paginationOpts: { cursor: null, numItems: 2 } },
          value: { page: [1, 3], isDone: true, continueCursor: "end" },
        },
      ];
      const { store, wire } = harness(entries);
      const matchingArgs = { label: undefined, filter: { label: undefined } };
      optimisticallyUpdateValueInPaginatedQuery(
        store,
        optionalQuery,
        matchingArgs,
        (item) => item + 1,
      );
      const options = {
        paginatedQuery: optionalQuery,
        localQueryStore: store,
        argsToMatch: matchingArgs,
        item: 2,
      };
      insertAtTop(options);
      insertAtBottomIfLoaded(options);
      insertAtPosition({
        ...options,
        sortOrder: "asc",
        sortKeyFromItem: (item) => item,
      });
      Assert.equals(writtenNumberPages(wire), [
        [2, 4],
        [2, 1, 3],
        [1, 3, 2],
        [1, 2, 3],
      ]);
      assert.deepStrictEqual(entries[0]?.args, {
        filter: {},
        paginationOpts: { cursor: null, numItems: 2 },
      });
      Assert.equals(matchingArgs, {
        label: undefined,
        filter: { label: undefined },
      });
    });

    yield* Test.fn(
      "supports native-backed Confect refs without schema transformations",
    )(() => {
      const nativeQuery = Ref.make(
        "native",
        FunctionSpec.convexPublicQuery<
          RegisteredQuery<
            "public",
            { paginationOpts: PaginationOptions },
            PaginationResult<number>
          >
        >()("list"),
      );
      const { store, wire } = harness([
        {
          name: "native:list",
          args: { paginationOpts: { cursor: null, numItems: 2 } },
          value: { page: [1, 3], isDone: true, continueCursor: "end" },
        },
      ]);
      optimisticallyUpdateValueInPaginatedQuery(
        store,
        nativeQuery,
        {},
        (item) => {
          expectTypeOf(item).toEqualTypeOf<number>();
          return item + 1;
        },
      );
      insertAtTop({
        paginatedQuery: nativeQuery,
        localQueryStore: store,
        item: 0,
      });
      insertAtBottomIfLoaded({
        paginatedQuery: nativeQuery,
        localQueryStore: store,
        item: 4,
      });
      insertAtPosition({
        paginatedQuery: nativeQuery,
        localQueryStore: store,
        item: 2,
        sortOrder: "asc",
        sortKeyFromItem: (item) => item,
      });
      Assert.equals(writtenNumberPages(wire), [
        [2, 4],
        [0, 1, 3],
        [1, 3, 4],
        [1, 2, 3],
      ]);
    });

    yield* Test.fn(
      "updates every matching loaded page with decoded values and preserves inputs and metadata",
    )(() => {
      const entries = [
        makeEntry([1, 2]),
        makeEntry([3], "next", true),
        makeEntry(undefined, "loading"),
        makeEntry([9], null, true, 2, "2"),
        { ...makeEntry([8]), name: "other:list" },
      ];
      const before = structuredClone(entries);
      const { store, wire } = harness(entries);
      const update = Spy.make<
        (
          value: PaginatedQueryItem<typeof query>,
        ) => PaginatedQueryItem<typeof query>
      >((value) => ({
        ...value,
        rank: value.rank + 10,
      }));
      Assert.isUndefined(
        optimisticallyUpdateValueInPaginatedQuery(store, query, args, update),
      );
      Assert.strictEquals(Spy.calls(update).length, 3);
      Assert.equals(Spy.args(update)[0]?.[0], makeItem(1));
      Assert.equals(writtenRanks(wire), [[11, 12], [13]]);
      Assert.contains(Spy.args(wire.setQuery), [
        Ref.getFunctionReference(query),
        entries[0]?.args,
        {
          ...entries[0]?.value,
          page: [
            { rank: "11", at: at.toISOString() },
            { rank: "12", at: at.toISOString() },
          ],
        },
      ]);
      assert.deepStrictEqual(entries, before);
      Assert.equals(args, { channel: 1, filter: { archived: false } });
    });

    yield* Test.fn(
      "requires all user arguments to match, including optional fields",
    )(() => {
      const { store, wire } = harness([
        { ...makeEntry([1]), args: { ...makeEntry([1]).args, label: "tag" } },
      ]);
      optimisticallyUpdateValueInPaginatedQuery(
        store,
        query,
        args,
        (item) => item,
      );
      Assert.strictEquals(Spy.calls(wire.setQuery).length, 0);
      optimisticallyUpdateValueInPaginatedQuery(
        store,
        query,
        { ...args, label: "tag" },
        (item) => item,
      );
      Assert.strictEquals(Spy.calls(wire.setQuery).length, 1);
    });
  });

  yield* Test.suite("boundary insertion")(function* () {
    for (const insert of [insertAtTop, insertAtBottomIfLoaded]) {
      yield* Test.suite(insert.name)(function* () {
        yield* Test.fn(
          "matches partial decoded object arguments and writes encoded results",
        )(() => {
          const entries = [
            makeEntry([8], null, true, 1, "2"),
            makeEntry([1, 2], null, true),
            makeEntry([4], null, true, 3),
          ];
          const before = structuredClone(entries);
          const { store, wire } = harness(entries);
          const inserted = makeItem(3);
          insert({
            paginatedQuery: query,
            localQueryStore: store,
            argsToMatch: { channel: 1, filter: { archived: false } },
            item: inserted,
          });
          Assert.equals(
            writtenRanks(wire),
            insert === insertAtTop ? [[3, 1, 2]] : [[1, 2, 3]],
          );
          Assert.equals(Spy.args(wire.setQuery)[0]?.[1], entries[1]?.args);
          assert.deepStrictEqual(entries, before);
          Assert.equals(inserted, makeItem(3));
        });
      });
    }

    yield* Test.fn(
      "top does not insert when the first matching initial page is absent or loading",
    )(() => {
      for (const entries of [
        [],
        [makeEntry([2], "next")],
        [makeEntry(undefined), makeEntry([3], null, true, 2)],
      ]) {
        const { store, wire } = harness(entries);
        insertAtTop({
          paginatedQuery: query,
          localQueryStore: store,
          item: makeItem(0),
        });
        Assert.strictEquals(Spy.calls(wire.setQuery).length, 0);
      }
    });

    yield* Test.fn(
      "bottom requires a completed loaded page, not merely the last loaded page",
    )(() => {
      for (const entries of [
        [],
        [makeEntry([1]), makeEntry([2], "next"), makeEntry(undefined, "end")],
      ]) {
        const { store, wire } = harness(entries);
        insertAtBottomIfLoaded({
          paginatedQuery: query,
          localQueryStore: store,
          item: makeItem(3),
        });
        Assert.strictEquals(Spy.calls(wire.setQuery).length, 0);
      }
      const { store, wire } = harness([
        makeEntry([1]),
        makeEntry([], "next", true),
      ]);
      insertAtBottomIfLoaded({
        paginatedQuery: query,
        localQueryStore: store,
        item: makeItem(3),
      });
      Assert.equals(writtenRanks(wire), [[3]]);
    });

    yield* Test.fn(
      "top can populate an empty initial page without requiring an exhausted query",
    )(() => {
      const { store, wire } = harness([makeEntry([])]);
      insertAtTop({
        paginatedQuery: query,
        localQueryStore: store,
        argsToMatch: {},
        item: makeItem(1),
      });
      Assert.equals(writtenRanks(wire), [[1]]);
    });
  });

  yield* Test.suite("insertAtPosition")(function* () {
    for (const sortOrder of ["asc", "desc"] as const) {
      yield* Test.fn(
        `preserves Convex signed-zero ordering and boundaries in ${sortOrder} order`,
      )(() => {
        const signedQuery = Ref.make(
          "numbers",
          FunctionSpec.publicPaginatedQuery({
            name: "signedZero",
            item: () =>
              Schema.Union([
                Schema.Finite,
                Schema.Struct({ key: Schema.Finite }),
              ]),
          }),
        );
        Array.forEach(["scalar", "object"] as const, (shape) => {
          const asItem = (key: number) => (shape === "scalar" ? key : { key });
          const first = sortOrder === "asc" ? -0 : 0;
          const inserted = asItem(sortOrder === "asc" ? 0 : -0);
          const next = sortOrder === "asc" ? 1 : -1;
          Array.forEach(
            [
              { page: [first, next], cursor: null, isDone: true },
              { page: [first, next], cursor: "next", isDone: true },
              { page: [first], cursor: null, isDone: false },
            ],
            ({ page, cursor, isDone }) => {
              const entries = [
                {
                  name: Ref.getConvexFunctionName(signedQuery),
                  args: { paginationOpts: { cursor, numItems: 2 } },
                  value: {
                    page: Array.map(page, asItem),
                    isDone,
                    continueCursor: "end",
                  },
                },
              ];
              const before = structuredClone(entries);
              const { store, wire } = harness(entries);
              const native = harness(entries);
              const sortKeyFromItem = (
                item: PaginatedQueryItem<typeof signedQuery>,
              ) => (typeof item === "number" ? item : item.key);
              insertAtPosition({
                paginatedQuery: signedQuery,
                localQueryStore: store,
                item: inserted,
                sortOrder,
                sortKeyFromItem,
              });
              nativeInsertAtPosition({
                paginatedQuery: Ref.getFunctionReference(signedQuery),
                localQueryStore: native.wire,
                item: inserted,
                sortOrder,
                sortKeyFromItem,
              });
              assert.deepStrictEqual(
                Spy.args(wire.setQuery),
                Spy.args(native.wire.setQuery),
              );
              Assert.strictEquals(
                Spy.calls(wire.setQuery).length,
                isDone ? 1 : 0,
              );
              assert.deepStrictEqual(entries, before);
            },
          );
        });
      });
    }

    yield* Test.fn(
      "groups Convex bigint arguments without JSON loss and keeps different lists separate",
    )(() => {
      const bigintQuery = Ref.make(
        "bigints",
        FunctionSpec.publicPaginatedQuery({
          name: "list",
          args: () => ({ key: Schema.BigInt }),
          item: () => Schema.Finite,
        }),
      );
      const { store, wire } = harness(
        Array.map([1n, 2n], (key) => ({
          name: "bigints:list",
          args: { key, paginationOpts: { cursor: null, numItems: 2, id: 1 } },
          value: { page: [1, 3], isDone: true, continueCursor: "end" },
        })),
      );
      insertAtPosition({
        paginatedQuery: bigintQuery,
        localQueryStore: store,
        item: 2,
        sortOrder: "asc",
        sortKeyFromItem: (item) => item,
      });
      Assert.strictEquals(Spy.calls(wire.setQuery).length, 2);
      Assert.strictEquals(Spy.args(wire.setQuery)[0]?.[1].key, 1n);
      Assert.strictEquals(Spy.args(wire.setQuery)[1]?.[1].key, 2n);
      Assert.equals(Spy.args(wire.setQuery)[0]?.[2].page, [1, 2, 3]);
    });

    for (const { order, pages, rank, expected } of [
      {
        order: "asc" as const,
        pages: [
          [1, 3],
          [5, 7],
        ],
        rank: 4,
        expected: [1, 3, 4],
      },
      {
        order: "desc" as const,
        pages: [
          [7, 5],
          [3, 1],
        ],
        rank: 4,
        expected: [7, 5, 4],
      },
      {
        order: "asc" as const,
        pages: [
          [1, 3],
          [5, 7],
        ],
        rank: 6,
        expected: [5, 6, 7],
      },
      {
        order: "desc" as const,
        pages: [
          [7, 5],
          [3, 1],
        ],
        rank: 2,
        expected: [3, 2, 1],
      },
      {
        order: "asc" as const,
        pages: [
          [1, 3],
          [5, 7],
        ],
        rank: 3,
        expected: [1, 3, 3],
      },
    ]) {
      yield* Test.suite(`${order} rank ${rank}`)(function* () {
        yield* Test.fn(
          `inserts at the native ${order} position across unordered cached pages`,
        )(() => {
          const entries = [
            makeEntry(pages[1], "next", true),
            makeEntry(pages[0]),
          ];
          const before = structuredClone(entries);
          const { store, wire } = harness(entries);
          insertAtPosition({
            paginatedQuery: query,
            localQueryStore: store,
            item: makeItem(rank),
            sortOrder: order,
            sortKeyFromItem: (item) => [item.rank, item.at.getTime()],
          });
          Assert.equals(writtenRanks(wire), [expected]);
          assert.deepStrictEqual(entries, before);
          const native = harness(entries);
          nativeInsertAtPosition({
            paginatedQuery: Ref.getFunctionReference(query),
            localQueryStore: native.wire,
            item: { rank: String(rank), at: at.toISOString() },
            sortOrder: order,
            sortKeyFromItem: (item) => [Number(item.rank), at.getTime()],
          });
          assert.deepStrictEqual(
            Spy.args(wire.setQuery),
            Spy.args(native.wire.setQuery),
          );
        });
      });
    }

    for (const [index, { entries, rank, expected }] of [
      { entries: [] as Array<Entry>, rank: 2, expected: [] },
      { entries: [makeEntry([], null, true)], rank: 2, expected: [] },
      { entries: [makeEntry(undefined)], rank: 2, expected: [] },
      { entries: [makeEntry([3], "next", true)], rank: 2, expected: [] },
      { entries: [makeEntry([1])], rank: 2, expected: [] },
      { entries: [makeEntry([3])], rank: 2, expected: [[2, 3]] },
      { entries: [makeEntry([1], "next", true)], rank: 2, expected: [[1, 2]] },
      { entries: [makeEntry([1], null, true)], rank: 1, expected: [[1, 1]] },
    ].entries()) {
      yield* Test.fn(`honors empty, unloaded and end boundaries ${index}`)(
        () => {
          const { store, wire } = harness(entries);
          insertAtPosition({
            paginatedQuery: query,
            localQueryStore: store,
            item: makeItem(rank),
            sortOrder: "asc",
            sortKeyFromItem: (item) => item.rank,
          });
          Assert.equals(writtenRanks(wire), expected);
        },
      );
    }

    yield* Test.fn(
      "isolates query arguments and pagination instance ids while matching decoded filters",
    )(() => {
      const entries = [
        makeEntry([1, 3]),
        makeEntry([5], "next", true),
        makeEntry([2, 6], null, true, 2),
        makeEntry([1, 9], null, true, 3, "2"),
      ];
      const { store, wire } = harness(entries);
      insertAtPosition({
        paginatedQuery: query,
        localQueryStore: store,
        argsToMatch: { filter: { archived: false }, channel: 1 },
        item: makeItem(4),
        sortOrder: "asc",
        sortKeyFromItem: (item) => item.rank,
      });
      Assert.equals(writtenRanks(wire), [
        [1, 3, 4],
        [2, 4, 6],
      ]);
      Assert.equals(Spy.args(wire.setQuery)[0]?.[1], entries[0]?.args);
      Assert.equals(Spy.args(wire.setQuery)[1]?.[1], entries[2]?.args);
    });

    yield* Test.fn(
      "sorts Convex values, rather than JavaScript strings or tuple coercions",
    )(() => {
      const keySchema = Schema.Union([
        Schema.Null,
        Schema.BigInt,
        Schema.Finite,
        Schema.String,
        Schema.instanceOf(ArrayBuffer),
        Schema.Finite.pipe(Schema.Array, Schema.mutable),
        Schema.Struct({ a: Schema.Finite }),
      ]);
      const values: Array<typeof keySchema.Type> = [
        null,
        2n,
        2,
        "2",
        new Uint8Array([2]).buffer,
        [2],
        { a: 2 },
      ];
      for (const sortOrder of ["asc", "desc"] as const) {
        const sorted = sortOrder === "asc" ? values : Array.reverse(values);
        const valueQuery = Ref.make(
          "values",
          FunctionSpec.publicPaginatedQuery({
            name: "list",
            item: () => Schema.Struct({ key: keySchema }),
          }),
        );
        const nativeEntries = [
          {
            name: "values:list",
            args: { paginationOpts: { cursor: null, numItems: 10 } },
            value: {
              page: Array.map(sorted, (key) => ({ key })),
              isDone: true,
              continueCursor: "end",
            },
          },
        ];
        const { store, wire } = harness(nativeEntries);
        const key = [1, 9];
        insertAtPosition({
          paginatedQuery: valueQuery,
          localQueryStore: store,
          item: { key },
          sortOrder,
          sortKeyFromItem: (item) => item.key,
        });
        const output = Result.getOrThrow(
          Schema.decodeUnknownResult(
            Schema.Struct({
              page: Schema.Array(Schema.Struct({ key: keySchema })),
            }),
          )(Spy.args(wire.setQuery)[0]?.[2]),
        ).page;
        Assert.strictEquals(output.length, 8);
        for (let i = 1; i < output.length; i++) {
          const before = output[i - 1];
          const after = output[i];
          Assert.ok(before !== undefined && after !== undefined);
          Assert.lessThanOrEqualTo(
            compareValues(before.key, after.key) *
              (sortOrder === "asc" ? 1 : -1),
            0,
          );
        }
      }
    });
  });

  yield* Test.fn(
    "preserves generic refs, decoded return types, and optional argument modifiers",
  )(() => {
    expectTypeOf(generic<typeof query>).returns.toEqualTypeOf<void>();
    const check = (store: OptimisticLocalStore.OptimisticLocalStore) => {
      const result = optimisticallyUpdateValueInPaginatedQuery(
        store,
        query,
        args,
        (item) => {
          expectTypeOf(item).toEqualTypeOf<{
            readonly rank: number;
            readonly at: Date;
          }>();
          return item;
        },
      );
      expectTypeOf(result).toEqualTypeOf<void>();
      expectTypeOf(
        insertAtTop({
          paginatedQuery: noArgsQuery,
          localQueryStore: store,
          argsToMatch: {},
          item: 1,
        }),
      ).toEqualTypeOf<void>();
      expectTypeOf(
        insertAtBottomIfLoaded({
          paginatedQuery: query,
          localQueryStore: store,
          argsToMatch: { label: "tag" },
          item: makeItem(1),
        }),
      ).toEqualTypeOf<void>();
      expectTypeOf(
        insertAtPosition({
          paginatedQuery: query,
          localQueryStore: store,
          item: makeItem(1),
          sortOrder: "asc",
          sortKeyFromItem: (item) => {
            expectTypeOf(item.rank).toEqualTypeOf<number>();
            return [item.rank, item.at.getTime()];
          },
        }),
      ).toEqualTypeOf<void>();
      insertAtTop({
        // @ts-expect-error Helpers require a paginated public query.
        paginatedQuery: plainQuery,
        localQueryStore: store,
        item: 1,
      });
      insertAtTop({
        paginatedQuery: query,
        localQueryStore: store,
        // @ts-expect-error Items use decoded fields.
        item: { rank: "1", at },
      });
      insertAtTop({
        paginatedQuery: query,
        localQueryStore: store,
        // @ts-expect-error Matching uses decoded arguments.
        argsToMatch: { channel: "1" },
        item: makeItem(1),
      });
      optimisticallyUpdateValueInPaginatedQuery(
        store,
        query,
        // @ts-expect-error Pagination protocol fields are not user arguments.
        { ...args, paginationOpts: { cursor: null, numItems: 1 } },
        (item) => item,
      );
    };
    expectTypeOf(check).toBeFunction();
    expectTypeOf<PaginatedQueryArgs<typeof query>["label"]>().toEqualTypeOf<
      string | undefined
    >();
    Assert.strictEquals(
      OptimisticLocalStore.insertAtPosition,
      insertAtPosition,
    );
  });
});
