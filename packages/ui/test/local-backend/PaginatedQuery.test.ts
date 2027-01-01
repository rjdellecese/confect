import * as PaginationError from "@confect/core/PaginationError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { Assert, Test, TestServices } from "effect/testing";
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
 * Waits until the page query shows a settled page that satisfies
 * `matchesItems`, failing with the last result it saw when none does in time.
 */
const waitForPage = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
  matchesItems: (items: ReadonlyArray<number>) => boolean,
) => {
  let lastResult: unknown;
  return query
    .changes({ caseId, paginationOpts: PaginatedQuery.range(pager) })
    .pipe(
      Stream.tap((result) =>
        Effect.sync(() => {
          lastResult = result;
        }),
      ),
      Stream.filter(
        (result): result is Result =>
          AsyncResult.isSuccess(result) &&
          !result.waiting &&
          matchesItems(result.value.items),
      ),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () =>
          Effect.sync(() =>
            Assert.fail(
              `No matching page; last saw ${Formatter.format(lastResult)}`,
            ),
          ),
      }),
    );
};

const sameItems = Array.makeEquivalence(Number.Equivalence);

const waitForPageItems = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
  items: ReadonlyArray<number>,
) => waitForPage(query, caseId, pager, (shown) => sameItems(shown, items));

const requireNextPager = (pager: PaginatedQuery.Pager, result: Result) =>
  Option.getOrThrow(PaginatedQuery.next(pager, result));

/**
 * Follows `next` from `pager` to the last page and returns each page's items.
 */
const collectPages = <R>(
  query: PageQuery<R>,
  caseId: string,
  pager: PaginatedQuery.Pager,
) =>
  Effect.gen(function* () {
    const pages: Array<ReadonlyArray<number>> = [];
    let currentPager = Option.some(pager);
    while (Option.isSome(currentPager)) {
      const result = yield* waitForPage(
        query,
        caseId,
        currentPager.value,
        () => true,
      );
      pages.push(result.value.items);
      currentPager = PaginatedQuery.next(currentPager.value, result);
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

export default Test.root({ label: "PaginatedQuery", layer: TestServices.live })(
  function* () {
    yield* Test.suite({
      label: "PaginatedQuery against Convex",
      shared: LocalBackend.layer,
      layer: queries,
    })(function* () {
      yield* Test.test("keeps live pages contiguous as items change")(
        function* () {
          const caseId = "contiguous";
          yield* seed(caseId, 10, 20, 30, 40, 50, 60, 70);
          const firstPager = PaginatedQuery.first;
          const firstPage = yield* waitForPageItems(
            Items,
            caseId,
            firstPager,
            [10, 20],
          );
          const secondPager = requireNextPager(firstPager, firstPage);
          yield* waitForPageItems(Items, caseId, secondPager, [30, 40]);

          yield* insert(caseId, 15, 25, 35, 45);

          const secondPage = yield* waitForPageItems(
            Items,
            caseId,
            secondPager,
            [25, 30, 35, 40],
          );
          const remainingPages = yield* collectPages(
            Items,
            caseId,
            requireNextPager(secondPager, secondPage),
          );
          Assert.equals(Array.flatten(remainingPages), [45, 50, 60, 70]);

          const previousPager = Option.getOrThrow(
            PaginatedQuery.prev(secondPager),
          );
          Assert.equals(PaginatedQuery.range(previousPager), {
            cursor: Option.none(),
            endCursor: firstPage.value.continueCursor,
          });
          yield* waitForPageItems(Items, caseId, previousPager, [10, 15, 20]);

          yield* remove(caseId, 20);

          const firstPageAfterRemoval = yield* waitForPageItems(
            Items,
            caseId,
            previousPager,
            [10, 15],
          );
          Assert.equals(
            requireNextPager(previousPager, firstPageAfterRemoval),
            secondPager,
          );
        },
      );

      yield* Test.test("splits a page that grows past twice its size")(
        function* () {
          const caseId = "split";
          const all = [10, 11, 12, 13, 14, 15, 16, 20, 30];
          yield* seed(caseId, 10, 20, 30);
          yield* waitForPageItems(
            Items,
            caseId,
            PaginatedQuery.first,
            [10, 20],
          );

          yield* insert(caseId, 11, 12, 13, 14, 15, 16);

          const pageAfterSplit = yield* waitForPage(
            Items,
            caseId,
            PaginatedQuery.first,
            (items) => items.length <= 4 && isPrefixOf(all)(items),
          );
          const pages = yield* collectPages(
            Items,
            caseId,
            PaginatedQuery.first,
          );
          Assert.equals(pages[0], pageAfterSplit.value.items);
          Assert.equals(Array.flatten(pages), all);
        },
      );

      yield* Test.test(
        "splits a page when Convex reads more rows than maximumRowsRead",
      )(function* () {
        const caseId = "budget";
        const all = [10, 11, 12, 20, 30];
        yield* seed(caseId, 10, 20, 30);
        yield* waitForPageItems(
          BudgetedItems,
          caseId,
          PaginatedQuery.first,
          [10, 20],
        );

        yield* insert(caseId, 11, 12);

        yield* waitForPage(
          BudgetedItems,
          caseId,
          PaginatedQuery.first,
          (items) => items.length < 4 && isPrefixOf(all)(items),
        );
        const pages = yield* collectPages(
          BudgetedItems,
          caseId,
          PaginatedQuery.first,
        );
        Assert.equals(Array.flatten(pages), all);
      });

      yield* Test.test("fails a page whose cursor is from another query")(
        function* () {
          yield* seed("cursor-source", 1, 2, 3);
          yield* seed("cursor-target", 1, 2, 3);
          const sourcePage = yield* waitForPageItems(
            Items,
            "cursor-source",
            PaginatedQuery.first,
            [1, 2],
          );

          const error = yield* Items.get({
            caseId: "cursor-target",
            paginationOpts: {
              cursor: sourcePage.value.continueCursor,
              endCursor: Option.none(),
            },
          }).pipe(Effect.flip);

          Assert.isTrue(PaginationError.InvalidCursor.is(error));
        },
      );
    });
  },
);
