import * as PaginatedQueryResult from "@confect/react/PaginatedQueryResult";
import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";

const noop = (_numItems: number) => {};

export default Test.root("PaginatedQueryResult")(function* () {
  yield* Test.suite("constructors")(function* () {
    yield* Test.fn(
      "loadingFirstPage sets skipped, empty results, and isLoading",
    )(() => {
      const r = PaginatedQueryResult.loadingFirstPage({ skipped: true });

      Assert.strictEquals(r._tag, "LoadingFirstPage");
      Assert.isTrue(r.skipped);
      Assert.equals(r.results, []);
      Assert.isTrue(r.isLoading);
      Assert.isFalse("loadMore" in r);
      Assert.isTrue(PaginatedQueryResult.isLoadingFirstPage(r));
      Assert.isTrue(PaginatedQueryResult.isLoading(r));
      Assert.isFalse(PaginatedQueryResult.isFailure(r));
    });

    yield* Test.fn("loadingMore carries results and isLoading")(() => {
      const r = PaginatedQueryResult.loadingMore({ results: [1, 2] });

      Assert.strictEquals(r._tag, "LoadingMore");
      Assert.equals(r.results, [1, 2]);
      Assert.isTrue(r.isLoading);
      Assert.isFalse("loadMore" in r);
      Assert.isTrue(PaginatedQueryResult.isLoadingMore(r));
      Assert.isTrue(PaginatedQueryResult.isLoading(r));
    });

    yield* Test.fn("canLoadMore carries results and loadMore")(() => {
      const r = PaginatedQueryResult.canLoadMore({
        results: [1],
        loadMore: noop,
      });

      Assert.strictEquals(r._tag, "CanLoadMore");
      Assert.isFalse(r.isLoading);
      Assert.strictEquals(r.loadMore, noop);
      Assert.isTrue(PaginatedQueryResult.isCanLoadMore(r));
      Assert.isFalse(PaginatedQueryResult.isLoading(r));
    });

    yield* Test.fn("exhausted carries results")(() => {
      const r = PaginatedQueryResult.exhausted({ results: [1] });

      Assert.strictEquals(r._tag, "Exhausted");
      Assert.isFalse(r.isLoading);
      Assert.isFalse("loadMore" in r);
      Assert.isTrue(PaginatedQueryResult.isExhausted(r));
    });

    yield* Test.fn("failure carries the error and the pages loaded before it")(
      () => {
        const err = new Error("boom");
        const r = PaginatedQueryResult.failure({ error: err, results: [1, 2] });

        Assert.strictEquals(r._tag, "Failure");
        Assert.strictEquals(r.error, err);
        Assert.equals(r.results, [1, 2]);
        Assert.isTrue(PaginatedQueryResult.isFailure(r));
      },
    );
  });

  yield* Test.suite("isPaginatedQueryResult")(function* () {
    yield* Test.fn("is true for values from constructors and false otherwise")(
      () => {
        Assert.isTrue(
          PaginatedQueryResult.isPaginatedQueryResult(
            PaginatedQueryResult.failure({ error: "e", results: [] }),
          ),
        );
        Assert.isFalse(PaginatedQueryResult.isPaginatedQueryResult({}));
        Assert.isFalse(PaginatedQueryResult.isPaginatedQueryResult(null));
      },
    );
  });

  yield* Test.suite("Equal")(function* () {
    yield* Test.fn(
      "loaded variants compare by tag and results, ignoring loadMore identity",
    )(() => {
      const results = [1, 2];
      const a = PaginatedQueryResult.canLoadMore({ results, loadMore: noop });
      const b = PaginatedQueryResult.canLoadMore({
        results,
        loadMore: (_n) => {},
      });
      const c = PaginatedQueryResult.exhausted({ results });

      Assert.equals(a, b);
      Assert.notEquals<PaginatedQueryResult.PaginatedQueryResult<number>>(a, c);
    });

    yield* Test.fn("failures compare by error and results")(() => {
      const results = [1, 2];

      Assert.equals(
        PaginatedQueryResult.failure({ error: "e", results }),
        PaginatedQueryResult.failure({ error: "e", results }),
      );
      Assert.notEquals(
        PaginatedQueryResult.failure({ error: "e", results }),
        PaginatedQueryResult.failure({ error: "f", results }),
      );
      Assert.notEquals(
        PaginatedQueryResult.failure({ error: "e", results }),
        PaginatedQueryResult.failure({ error: "e", results: [3] }),
      );
    });

    yield* Test.fn("loadingFirstPage compares by skipped")(() => {
      Assert.equals(
        PaginatedQueryResult.loadingFirstPage({ skipped: true }),
        PaginatedQueryResult.loadingFirstPage({ skipped: true }),
      );
      Assert.notEquals(
        PaginatedQueryResult.loadingFirstPage({ skipped: true }),
        PaginatedQueryResult.loadingFirstPage({ skipped: false }),
      );
    });
  });

  yield* Test.suite("pipe")(function* () {
    yield* Test.fn("results are pipeable")(() => {
      const r = PaginatedQueryResult.exhausted({ results: [1] });

      Assert.isTrue(r.pipe(PaginatedQueryResult.isExhausted));
    });
  });

  yield* Test.suite("match")(function* () {
    const handlers = {
      onLoadingFirstPage: (skipped: boolean) => `loading-first:${skipped}`,
      onLoadingMore: (results: ReadonlyArray<number>) =>
        `loading-more:${results.length}`,
      onCanLoadMore: (
        results: ReadonlyArray<number>,
        _loadMore: (n: number) => void,
      ) => `can-load-more:${results.length}`,
      onExhausted: (results: ReadonlyArray<number>) =>
        `exhausted:${results.length}`,
    };

    yield* Test.fn("dispatches to the matching handler")(() => {
      Assert.strictEquals(
        PaginatedQueryResult.match(
          PaginatedQueryResult.loadingFirstPage<number>({ skipped: false }),
          handlers,
        ),
        "loading-first:false",
      );
      Assert.strictEquals(
        PaginatedQueryResult.match(
          PaginatedQueryResult.canLoadMore<number>({
            results: [1, 2],
            loadMore: noop,
          }),
          handlers,
        ),
        "can-load-more:2",
      );
    });

    yield* Test.fn("onFailure is required only when the result can fail")(
      () => {
        const failing: PaginatedQueryResult.PaginatedQueryResult<
          number,
          string
        > = PaginatedQueryResult.failure({ error: "boom", results: [1, 2] });

        Assert.strictEquals(
          PaginatedQueryResult.match(failing, {
            ...handlers,
            onFailure: (error, results) => `failure:${error}:${results.length}`,
          }),
          "failure:boom:2",
        );

        const infallible: PaginatedQueryResult.PaginatedQueryResult<number> =
          PaginatedQueryResult.exhausted({ results: [1] });

        // No onFailure needed when E = never.
        Assert.strictEquals(
          PaginatedQueryResult.match(infallible, handlers),
          "exhausted:1",
        );

        expectTypeOf(
          PaginatedQueryResult.match(infallible, handlers),
        ).toEqualTypeOf<string>();
      },
    );
  });
});
