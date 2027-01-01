import * as StreamPagination from "@confect/react/StreamPagination";
import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";

export default Test.root("StreamPagination")(function* () {
  yield* Test.fn("initializes page requests with optional read budgets")(() => {
    Assert.equals(StreamPagination.initial(2).pages, {
      "0": { numItems: 2, cursor: null },
    });
    const budget = { maximumRowsRead: 100 };
    Assert.equals(StreamPagination.initial(2, budget).pages, {
      "0": { numItems: 2, cursor: null, maximumRowsRead: 100 },
    });
    Assert.equals(budget, { maximumRowsRead: 100 });
  });

  yield* Test.fn("keeps pin, split, and load-more transitions immutable")(
    () => {
      const state = StreamPagination.initial(2);
      const pinned = StreamPagination.pin("0", "end")(state);
      const split = StreamPagination.split("0", "middle")(state);
      const more = StreamPagination.loadMore("end", 2)(state);
      Assert.equals(pinned.pages["1"], {
        numItems: 2,
        cursor: null,
        endCursor: "end",
      });
      Assert.equals(split.pages["1"], {
        numItems: 2,
        cursor: null,
        endCursor: "middle",
      });
      Assert.equals(split.pages["2"], { numItems: 2, cursor: "middle" });
      Assert.equals(more.pages["2"], { numItems: 2, cursor: "end" });
      Assert.equals(
        StreamPagination.loadMore("end", 2, { maximumBytesRead: 100 })(state)
          .pages["2"],
        { numItems: 2, cursor: "end", maximumBytesRead: 100 },
      );
      Assert.equals(state, StreamPagination.initial(2));
    },
  );

  yield* Test.fn("maps requests and interprets loaded page results")(() => {
    const state = StreamPagination.initial(2);
    const requests = StreamPagination.pageRequests(
      state,
      (page) => page.cursor,
    );
    expectTypeOf(requests).toEqualTypeOf<
      Readonly<Record<string, string | null>>
    >();
    Assert.equals(requests, { "0": null });
    const results: StreamPagination.Results = {
      "0": { page: [1, 2], isDone: true, continueCursor: "end" },
    };
    const options = { initialNumItems: 2, isInvalidCursorError: () => false };
    const interpreted = StreamPagination.interpret(state, results, options);
    Assert.ok(interpreted._tag === "Interpreted");
    Assert.equals(interpreted.items, [1, 2]);
    Assert.strictEquals(interpreted.transitions.length, 1);
  });
});
