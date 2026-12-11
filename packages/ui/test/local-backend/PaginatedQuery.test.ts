import * as PaginationError from "@confect/core/PaginationError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as TestQuery from "effect/ui/testing/TestQuery";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import refs from "confect-local-backend/refs";
import * as PaginatedQuery from "@confect/ui/PaginatedQuery";

const pagination = refs.public.groups.pagination;

export class Items extends PaginatedQuery.Service<Items>()(
  "pagination/items",
  pagination.list,
  { numItems: 2 },
) {}

export class BudgetedItems extends PaginatedQuery.Service<BudgetedItems>()(
  "pagination/budgetedItems",
  pagination.list,
  { numItems: 2, maximumRowsRead: 3 },
) {}

type Page = PaginatedQuery.Page<number>;

type Failure = PaginatedQuery.Error<typeof pagination.list>;

type Result = AsyncResult.Success<Page, Failure>;

interface PageQuery<R> {
  readonly changes: (
    args: PaginatedQuery.Args<typeof pagination.list>,
  ) => Stream.Stream<AsyncResult.AsyncResult<Page, Failure>, never, R>;
}

const clientLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { client } = yield* LocalBackend.LocalBackend;
    return WebSocketClient.layer(client.url, { logger: false });
  }),
);

const write =
  (mutation: "seed" | "insert" | "remove") =>
  (caseId: string, ...ranks: ReadonlyArray<number>) =>
    Effect.flatMap(WebSocketClient.WebSocketClient, (client) =>
      client.mutation(pagination[mutation], { caseId, ranks }),
    );

const seed = write("seed");
const insert = write("insert");
const remove = write("remove");

/**
 * Waits until the page query shows a settled page that satisfies `holds`,
 * failing with the last result it saw when none does in time.
 */
const settled = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
  holds: (items: ReadonlyArray<number>) => boolean,
) => {
  let last: unknown;
  return query
    .changes({ caseId, paginationOpts: PaginatedQuery.range(pager) })
    .pipe(
      Stream.tap((result) =>
        Effect.sync(() => {
          last = result;
        }),
      ),
      Stream.filter(
        (result): result is Result =>
          AsyncResult.isSuccess(result) &&
          !result.waiting &&
          holds(result.value.items),
      ),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () =>
          Effect.sync(() =>
            assert.fail(`No matching page; last saw ${Formatter.format(last)}`),
          ),
      }),
    );
};

const sameItems = Array.makeEquivalence(Number.Equivalence);

const shows = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
  items: ReadonlyArray<number>,
) => settled(query, caseId, pager, (shown) => sameItems(shown, items));

const nextOf = (pager: PaginatedQuery.Pager, result: Result) =>
  Option.getOrThrow(PaginatedQuery.next(pager, result));

/**
 * Follows `next` from `pager` to the last page and returns each page's items.
 */
const walk = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
) =>
  Effect.gen(function* () {
    const pages: Array<ReadonlyArray<number>> = [];
    let current = Option.some(pager);
    while (Option.isSome(current)) {
      const result = yield* settled(query, caseId, current.value, () => true);
      pages.push(result.value.items);
      current = PaginatedQuery.next(current.value, result);
    }
    return pages;
  });

const isPrefixOf =
  (all: ReadonlyArray<number>) => (items: ReadonlyArray<number>) =>
    items.length > 0 && sameItems(items, all.slice(0, items.length));

const queries = Layer.mergeAll(
  Items.layer,
  BudgetedItems.layer,
  TestQuery.layer(),
).pipe(Layer.provideMerge(clientLayer));

layer(LocalBackend.layer, {
  excludeTestServices: true,
  timeout: "120 seconds",
})("PaginatedQuery against Convex", (backendIt) => {
  backendIt.layer(queries, { buildPerTest: true })((it) => {
    it.effect("keeps live pages contiguous as items change", () =>
      Effect.gen(function* () {
        const caseId = "contiguous";
        yield* seed(caseId, 10, 20, 30, 40, 50, 60, 70);
        const first = PaginatedQuery.first;
        const firstPage = yield* shows(Items, caseId, first, [10, 20]);
        const second = nextOf(first, firstPage);
        yield* shows(Items, caseId, second, [30, 40]);

        yield* insert(caseId, 15, 25, 35, 45);

        const secondPage = yield* shows(
          Items,
          caseId,
          second,
          [25, 30, 35, 40],
        );
        const rest = yield* walk(Items, caseId, nextOf(second, secondPage));
        expect(Array.flatten(rest)).toEqual([45, 50, 60, 70]);

        const back = Option.getOrThrow(PaginatedQuery.prev(second));
        expect(PaginatedQuery.range(back)).toEqual({
          cursor: Option.none(),
          endCursor: firstPage.value.continueCursor,
        });
        yield* shows(Items, caseId, back, [10, 15, 20]);

        yield* remove(caseId, 20);

        const firstAgain = yield* shows(Items, caseId, back, [10, 15]);
        expect(nextOf(back, firstAgain)).toEqual(second);
      }),
    );

    it.effect("splits a page that grows past twice its size", () =>
      Effect.gen(function* () {
        const caseId = "split";
        const all = [10, 11, 12, 13, 14, 15, 16, 20, 30];
        yield* seed(caseId, 10, 20, 30);
        yield* shows(Items, caseId, PaginatedQuery.first, [10, 20]);

        yield* insert(caseId, 11, 12, 13, 14, 15, 16);

        const narrowed = yield* settled(
          Items,
          caseId,
          PaginatedQuery.first,
          (items) => items.length <= 4 && isPrefixOf(all)(items),
        );
        const pages = yield* walk(Items, caseId, PaginatedQuery.first);
        expect(pages[0]).toEqual(narrowed.value.items);
        expect(Array.flatten(pages)).toEqual(all);
      }),
    );

    it.effect(
      "splits a page when Convex reads more rows than maximumRowsRead",
      () =>
        Effect.gen(function* () {
          const caseId = "budget";
          const all = [10, 11, 12, 20, 30];
          yield* seed(caseId, 10, 20, 30);
          yield* shows(BudgetedItems, caseId, PaginatedQuery.first, [10, 20]);

          yield* insert(caseId, 11, 12);

          yield* settled(
            BudgetedItems,
            caseId,
            PaginatedQuery.first,
            (items) => items.length < 4 && isPrefixOf(all)(items),
          );
          const pages = yield* walk(
            BudgetedItems,
            caseId,
            PaginatedQuery.first,
          );
          expect(Array.flatten(pages)).toEqual(all);
        }),
    );

    it.effect("fails a page whose cursor is from another query", () =>
      Effect.gen(function* () {
        yield* seed("cursor-source", 1, 2, 3);
        yield* seed("cursor-target", 1, 2, 3);
        const source = yield* shows(
          Items,
          "cursor-source",
          PaginatedQuery.first,
          [1, 2],
        );

        const error = yield* Items.get({
          caseId: "cursor-target",
          paginationOpts: {
            cursor: source.value.continueCursor,
            endCursor: Option.none(),
          },
        }).pipe(Effect.flip);

        expect(PaginationError.InvalidCursor.is(error)).toBe(true);
      }),
    );
  });
});
