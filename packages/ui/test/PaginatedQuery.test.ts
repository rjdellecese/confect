import { FunctionSpec, Ref } from "@confect/core";
import * as Cursor from "@confect/core/Cursor";
import * as PaginationError from "@confect/core/PaginationError";
import * as PaginationOptions from "@confect/core/PaginationOptions";
import * as PaginationResult from "@confect/core/PaginationResult";
import type * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { expect, expectTypeOf, layer, test } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import type * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Locator from "effect/ui/testing/Locator";
import * as Play from "effect/ui/testing/Play";
import * as TestHost from "effect/ui/testing/TestHost";
import * as TestQuery from "effect/ui/testing/TestQuery";
import * as PaginatedQuery from "@confect/ui/PaginatedQuery";
import { flush } from "./TestClient";

const listRef = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "list",
    args: () => ({ folder: Schema.String }),
    item: () => Schema.FiniteFromString,
  }),
);

export class NotesPage extends PaginatedQuery.Service<NotesPage>()(
  "notes/page",
  listRef,
  { numItems: 2 },
) {}

export class BudgetedNotesPage extends PaginatedQuery.Service<BudgetedNotesPage>()(
  "notes/budgetedPage",
  listRef,
  { numItems: 2, maximumRowsRead: 3 },
) {}

const END = "[]";

interface Request {
  readonly folder: string;
  readonly cursor: string | null;
  readonly endCursor?: string | null;
  readonly numItems: number;
  readonly maximumRowsRead?: number;
}

/**
 * A stand-in for one Convex paginated query over numbers. A cursor is the last
 * number before a page, and a page with an end cursor covers the numbers up to
 * it, as Convex's pinned pages do.
 */
class Server extends Context.Service<
  Server,
  {
    readonly items: SubscriptionRef.SubscriptionRef<ReadonlyArray<number>>;
    readonly rejectCursors: SubscriptionRef.SubscriptionRef<
      (request: Request) => boolean
    >;
    readonly newSubscriptions: Latch.Latch;
    readonly subscriptionRequests: Effect.Effect<ReadonlyArray<Request>>;
    readonly activeSubscriptionCount: Effect.Effect<number>;
  }
>()("@confect/ui/test/PaginatedQuery.test/Server") {}

const midpointCursor = (items: ReadonlyArray<number>) =>
  String(items[Math.floor(items.length / 2) - 1]);

const respond = (all: ReadonlyArray<number>, request: Request) => {
  const itemsAfterCursor = Array.filter(
    all,
    (n) => request.cursor === null || n > globalThis.Number(request.cursor),
  );
  if (request.endCursor === undefined || request.endCursor === null) {
    const page = Array.take(itemsAfterCursor, request.numItems);
    const isDone = page.length === itemsAfterCursor.length;
    return {
      page: Array.map(page, String),
      isDone,
      continueCursor: isDone ? END : String(page.at(-1)),
    };
  }
  const endCursor = request.endCursor;
  const page =
    endCursor === END
      ? itemsAfterCursor
      : Array.filter(
          itemsAfterCursor,
          (n) => n <= globalThis.Number(endCursor),
        );
  if (
    request.maximumRowsRead !== undefined &&
    page.length > request.maximumRowsRead
  ) {
    const partialPage = Array.take(page, request.maximumRowsRead);
    return {
      page: Array.map(partialPage, String),
      isDone: false,
      continueCursor: String(partialPage.at(-1)),
      splitCursor: midpointCursor(partialPage),
      pageStatus: "SplitRequired" as const,
    };
  }
  if (endCursor === END && page.length > request.numItems + 1) {
    return {
      page: Array.map(page, String),
      isDone: false,
      continueCursor: END,
      splitCursor: midpointCursor(page),
      pageStatus: "SplitRecommended" as const,
    };
  }
  return {
    page: Array.map(page, String),
    isDone: endCursor === END,
    continueCursor: endCursor,
    splitCursor: page.length < 2 ? null : midpointCursor(page),
  };
};

const unused = () => Effect.die("unused in these tests");

const serverLayer = Layer.effectContext(
  Effect.gen(function* () {
    const items = yield* SubscriptionRef.make<ReadonlyArray<number>>([
      1, 2, 3, 4, 5,
    ]);
    const rejectCursors = yield* SubscriptionRef.make<
      (request: Request) => boolean
    >(() => false);
    const newSubscriptions = yield* Latch.make(true);
    const subscriptionRequests: Array<Request> = [];
    let activeSubscriptionCount = 0;

    const subscribe = (request: Request) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              subscriptionRequests.push(request);
              activeSubscriptionCount += 1;
            }),
            () =>
              Effect.sync(() => {
                activeSubscriptionCount -= 1;
              }),
          );
          yield* newSubscriptions.await;
          return items.pipe(
            SubscriptionRef.get,
            Stream.fromEffect,
            Stream.concat(SubscriptionRef.changes(items)),
            Stream.mapEffect((all) =>
              Effect.gen(function* () {
                const reject = yield* SubscriptionRef.get(rejectCursors);
                if (reject(request)) {
                  return yield* WebSocketClient.WebSocketClientError.make({
                    cause: new Error(
                      "[CONVEX Q(notes:list)] InvalidCursor: the cursor is from another query",
                    ),
                  });
                }
                return yield* Ref.decodeReturns(listRef, respond(all, request));
              }),
            ),
          );
        }),
      );

    const webSocketClient: WebSocketClient.WebSocketClient = {
      url: "https://test.convex.cloud",
      setAuth: () => Effect.void,
      query: unused,
      mutation: unused,
      action: unused,
      reactiveQuery: (_ref, ...rest) => {
        const { folder, paginationOpts } = rest[0] as {
          readonly folder: string;
          readonly paginationOpts: typeof PaginationOptions.PaginationOptions.Type;
        };
        return subscribe({ folder, ...paginationOpts }) as never;
      },
      reactiveQueryResult: () => Stream.die("unused in these tests"),
    };

    return Context.make(Server, {
      items,
      rejectCursors,
      newSubscriptions,
      subscriptionRequests: Effect.sync(() => [...subscriptionRequests]),
      activeSubscriptionCount: Effect.sync(() => activeSubscriptionCount),
    }).pipe(Context.add(WebSocketClient.WebSocketClient, webSocketClient));
  }),
);

const queries = Layer.merge(NotesPage.layer, BudgetedNotesPage.layer).pipe(
  Layer.provideMerge(serverLayer),
);

const insert = (...added: ReadonlyArray<number>) =>
  Effect.flatMap(Server, ({ items }) =>
    SubscriptionRef.update(items, (all) =>
      Array.sort([...all, ...added], Number.Order),
    ),
  );

const remove = (...removed: ReadonlyArray<number>) =>
  Effect.flatMap(Server, ({ items }) =>
    SubscriptionRef.update(items, (all) =>
      Array.filter(all, (n) => !Array.contains(removed, n)),
    ),
  );

const firstPageArgs = {
  folder: "inbox",
  paginationOpts: PaginatedQuery.range(PaginatedQuery.first),
};

const readFirstPage = Effect.andThen(flush, NotesPage.get(firstPageArgs));

type Failure =
  | PaginationError.InvalidCursor
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

test("Service takes its item and error types from the ref", () => {
  expectTypeOf<PaginatedQuery.Item<typeof listRef>>().toEqualTypeOf<number>();
  expectTypeOf<PaginatedQuery.Error<typeof listRef>>().toEqualTypeOf<Failure>();
  expectTypeOf<ReturnType<typeof NotesPage.get>>().toEqualTypeOf<
    Effect.Effect<PaginatedQuery.Page<number>, Failure, NotesPage | Query.Cache>
  >();
  expectTypeOf<typeof NotesPage.layer>().toEqualTypeOf<
    Layer.Layer<NotesPage, never, WebSocketClient.WebSocketClient>
  >();
});

test("Service accepts only public Confect paginated query refs", () => {
  expectTypeOf(PaginatedQuery.Service<unknown>())
    .parameter(1)
    .toEqualTypeOf<Ref.AnyConfectPublicPaginatedQuery>();
});

test("Service adds page size and read budgets to the cache options", () => {
  expectTypeOf<keyof PaginatedQuery.Options>().toEqualTypeOf<
    | "idleTimeToLive"
    | "persist"
    | "numItems"
    | "maximumRowsRead"
    | "maximumBytesRead"
  >();
});

test("Service rejects a query that was not declared as paginated", () => {
  const standardQueryRef = Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "listByHand",
      args: () => ({ paginationOpts: PaginationOptions.PaginationOptions }),
      returns: () => PaginationResult.PaginationResult(Schema.String),
    }),
  );

  expect(() =>
    PaginatedQuery.Service<unknown>()("notes/byHand", standardQueryRef, {
      numItems: 2,
    }),
  ).toThrow("FunctionSpec.publicPaginatedQuery");
});

const cursor = (value: string) => Cursor.Cursor.make(value);

const middlePage: PaginatedQuery.Page<number> = {
  items: [1, 2],
  continueCursor: Option.some(cursor("2")),
};

const lastPage: PaginatedQuery.Page<number> = {
  items: [1, 2],
  continueCursor: Option.none(),
};

const secondPager: PaginatedQuery.Pager = {
  cursors: [cursor("2")],
  endCursor: Option.none(),
};

test("Service keeps string and bigint revisions distinct in page keys", () => {
  const page = PaginatedQuery.Service<unknown>()(
    "notes/byRevision",
    Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "byRevision",
        args: () => ({
          revision: Schema.Union([Schema.String, Schema.BigInt]),
        }),
        item: () => Schema.String,
      }),
    ),
    { numItems: 2 },
  );
  const codec = Schema.toCodecJson(page.args);
  const paginationOpts = PaginatedQuery.range(secondPager);
  const text = { revision: "1", paginationOpts };
  const integer = { revision: 1n, paginationOpts };
  const encodedText = Schema.encodeResult(codec)(text).pipe(Result.getOrThrow);
  const encodedInteger = Schema.encodeResult(codec)(integer).pipe(
    Result.getOrThrow,
  );

  expect(encodedText).toEqual({
    revision: "1",
    paginationOpts: { cursor: "2", endCursor: null },
  });
  expect(encodedInteger).toEqual({
    revision: { $integer: "AQAAAAAAAAA=" },
    paginationOpts: { cursor: "2", endCursor: null },
  });
  expect(Schema.decodeResult(codec)(encodedText)).toEqual(Result.succeed(text));
  expect(Schema.decodeResult(codec)(encodedInteger)).toEqual(
    Result.succeed(integer),
  );
});

test("Service round-trips binary arguments in page keys", () => {
  const page = PaginatedQuery.Service<unknown>()(
    "notes/byDigest",
    Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "byDigest",
        args: () => ({ digest: Schema.instanceOf(ArrayBuffer) }),
        item: () => Schema.String,
      }),
    ),
    { numItems: 2 },
  );
  const codec = Schema.toCodecJson(page.args);
  const args = {
    digest: new Uint8Array([1, 2]).buffer,
    paginationOpts: {
      cursor: Option.none(),
      endCursor: Option.some(cursor("2")),
    },
  };
  const encoded = Schema.encodeResult(codec)(args).pipe(Result.getOrThrow);

  expect(encoded).toEqual({
    digest: { $bytes: "AQI=" },
    paginationOpts: { cursor: null, endCursor: "2" },
  });
  expect(Schema.decodeResult(codec)(encoded)).toEqual(Result.succeed(args));
});

test("next moves only from a settled page that is not the last", () => {
  expect(
    PaginatedQuery.next(PaginatedQuery.first, AsyncResult.initial(true)),
  ).toEqual(Option.none());
  expect(
    PaginatedQuery.next(
      PaginatedQuery.first,
      AsyncResult.success(middlePage, { waiting: true }),
    ),
  ).toEqual(Option.none());
  expect(
    PaginatedQuery.next(PaginatedQuery.first, AsyncResult.success(lastPage)),
  ).toEqual(Option.none());
  expect(
    PaginatedQuery.next(PaginatedQuery.first, AsyncResult.success(middlePage)),
  ).toEqual(Option.some(secondPager));
});

test("prev returns to the pinned page before, and pageNumber counts pages", () => {
  expect(PaginatedQuery.prev(PaginatedQuery.first)).toEqual(Option.none());
  expect(PaginatedQuery.prev(secondPager)).toEqual(
    Option.some({ cursors: [], endCursor: Option.some(cursor("2")) }),
  );
  expect(PaginatedQuery.pageNumber(PaginatedQuery.first)).toBe(1);
  expect(PaginatedQuery.pageNumber(secondPager)).toBe(2);
});

test("range reads the current page's range from a pager", () => {
  expect(PaginatedQuery.range(PaginatedQuery.first)).toEqual({
    cursor: Option.none(),
    endCursor: Option.none(),
  });
  expect(PaginatedQuery.range(secondPager)).toEqual({
    cursor: Option.some(cursor("2")),
    endCursor: Option.none(),
  });
  expect(
    PaginatedQuery.range({
      cursors: [cursor("2"), cursor("4")],
      endCursor: Option.some(cursor("6")),
    }),
  ).toEqual({
    cursor: Option.some(cursor("4")),
    endCursor: Option.some(cursor("6")),
  });
});

layer(Layer.merge(queries, TestQuery.layer()), { buildPerTest: true })(
  "Service",
  (it) => {
    it.effect("pins a new page to the range its first result covers", () =>
      Effect.gen(function* () {
        const server = yield* Server;

        const page = yield* readFirstPage;
        yield* flush;
        const subscriptionRequests = yield* server.subscriptionRequests;
        const activeSubscriptionCount = yield* server.activeSubscriptionCount;

        expect(page).toEqual({
          items: [1, 2],
          continueCursor: Option.some(cursor("2")),
        });
        expect(subscriptionRequests).toEqual([
          { folder: "inbox", numItems: 2, cursor: null, endCursor: null },
          { folder: "inbox", numItems: 2, cursor: null, endCursor: "2" },
        ]);
        expect(activeSubscriptionCount).toBe(1);
      }),
    );

    it.effect("keeps a page's range as items inside it change", () =>
      Effect.gen(function* () {
        yield* readFirstPage;

        yield* insert(1.5);
        const pageAfterInsert = yield* readFirstPage;
        yield* remove(1, 2);
        const pageAfterRemoval = yield* readFirstPage;

        expect(pageAfterInsert.items).toEqual([1, 1.5, 2]);
        expect(pageAfterRemoval).toEqual({
          items: [1.5],
          continueCursor: Option.some(cursor("2")),
        });
      }),
    );

    it.effect("narrows a page that grows past twice numItems", () =>
      Effect.gen(function* () {
        const server = yield* Server;
        yield* readFirstPage;

        yield* insert(1.1, 1.2, 1.3);
        const pageAfterSplit = yield* readFirstPage;
        const subscriptionRequests = yield* server.subscriptionRequests;
        const activeSubscriptionCount = yield* server.activeSubscriptionCount;

        expect(pageAfterSplit).toEqual({
          items: [1, 1.1],
          continueCursor: Option.some(cursor("1.1")),
        });
        expect(subscriptionRequests.at(-1)).toEqual({
          folder: "inbox",
          numItems: 2,
          cursor: null,
          endCursor: "1.1",
        });
        expect(activeSubscriptionCount).toBe(1);
      }),
    );

    it.effect("withholds a page Convex could not finish reading", () =>
      Effect.gen(function* () {
        const server = yield* Server;
        const readBudgetedPage = Effect.andThen(
          flush,
          BudgetedNotesPage.get(firstPageArgs),
        );
        yield* readBudgetedPage;

        yield* insert(1.1, 1.2);
        const pageAfterSplit = yield* readBudgetedPage;
        const subscriptionRequests = yield* server.subscriptionRequests;

        expect(pageAfterSplit.items).toEqual([1]);
        expect(subscriptionRequests).toEqual([
          {
            folder: "inbox",
            numItems: 2,
            cursor: null,
            endCursor: null,
            maximumRowsRead: 3,
          },
          {
            folder: "inbox",
            numItems: 2,
            cursor: null,
            endCursor: "2",
            maximumRowsRead: 3,
          },
          {
            folder: "inbox",
            numItems: 2,
            cursor: null,
            endCursor: "1",
            maximumRowsRead: 3,
          },
        ]);
      }),
    );

    it.effect("fails with InvalidCursor when Convex rejects the cursor", () =>
      Effect.gen(function* () {
        const server = yield* Server;
        yield* SubscriptionRef.set(
          server.rejectCursors,
          (request) => request.cursor !== null,
        );

        const error = yield* NotesPage.get({
          folder: "inbox",
          paginationOpts: {
            cursor: Option.some(cursor("2")),
            endCursor: Option.none(),
          },
        }).pipe(Effect.flip);

        const requests = yield* server.subscriptionRequests;
        expect(PaginationError.InvalidCursor.is(error)).toBe(true);
        expect(requests).toHaveLength(1);
      }),
    );

    it.effect(
      "does not discard a rejected end cursor supplied by the pager",
      () =>
        Effect.gen(function* () {
          const server = yield* Server;
          yield* SubscriptionRef.set(
            server.rejectCursors,
            ({ endCursor }) => endCursor === "2",
          );

          const previous = Option.getOrThrow(PaginatedQuery.prev(secondPager));
          const error = yield* NotesPage.get({
            folder: "inbox",
            paginationOpts: PaginatedQuery.range(previous),
          }).pipe(Effect.flip);

          const requests = yield* server.subscriptionRequests;
          expect(PaginationError.InvalidCursor.is(error)).toBe(true);
          expect(requests).toHaveLength(1);
        }),
    );
  },
);

const Message = UiSchema.TaggedEnum({
  ClickedNext: {},
  ClickedPrev: {},
  ClickedFirst: {},
});

const Notes = Component.define({
  name: "Notes",
  model: PaginatedQuery.Pager,
  message: Message,
  queries: {
    notes: {
      query: NotesPage,
      args: ({ model }) => ({
        folder: "inbox",
        paginationOpts: PaginatedQuery.range(model),
      }),
      onChange: (result) =>
        result.pipe(
          AsyncResult.error,
          Option.exists((error) => PaginationError.InvalidCursor.is(error)),
        )
          ? Message.ClickedFirst()
          : undefined,
    },
  },
}).make({
  init: () => PaginatedQuery.first,
  update: ($, message) =>
    Message.match(message, {
      ClickedNext: () =>
        Option.getOrElse(
          PaginatedQuery.next($.model, $.queries.notes),
          () => $.model,
        ),
      ClickedPrev: () =>
        Option.getOrElse(PaginatedQuery.prev($.model), () => $.model),
      ClickedFirst: () => PaginatedQuery.first,
    }),
  view: (h, pager) =>
    h.el("div").children(
      h.el("button").on("click", Message.ClickedPrev()).children("Prev"),
      h.el("button").on("click", Message.ClickedNext()).children("Next"),
      h.el("p").children(
        AsyncResult.match(h.queries.notes, {
          onInitial: () => "loading",
          onFailure: () => "failed",
          onSuccess: ({ value, waiting }) =>
            Array.join(
              [
                Array.join(Array.map(value.items, String), ","),
                `p${PaginatedQuery.pageNumber(pager)}`,
                ...(waiting ? ["waiting"] : []),
                ...(Option.isSome(PaginatedQuery.next(pager, h.queries.notes))
                  ? ["more"]
                  : []),
              ],
              " ",
            ),
        }),
      ),
    ),
});

layer(queries.pipe(Layer.provideMerge(TestHost.layer())), {
  buildPerTest: true,
})("Pager", (it) => {
  it.effect("encodes cursors as strings and an open end as null", () =>
    Effect.gen(function* () {
      const encoded = yield* Schema.encodeEffect(PaginatedQuery.Pager)(
        secondPager,
      );
      const decoded = yield* Schema.decodeEffect(PaginatedQuery.Pager)({
        cursors: [],
        endCursor: "2",
      });

      expect(encoded).toEqual({ cursors: ["2"], endCursor: null });
      expect(decoded).toEqual({
        cursors: [],
        endCursor: Option.some(cursor("2")),
      });
    }),
  );

  it.effect("moves between live pages and returns to the ranges it left", () =>
    Effect.gen(function* () {
      const server = yield* Server;
      const play = yield* Play.make(Notes, {});
      const text = play.expect(Locator.tag("p"));
      yield* text.toHaveText("1,2 p1 more");

      yield* play.click("Next");
      yield* text.toHaveText("3,4 p2 more");

      yield* insert(2.5);
      yield* text.toHaveText("2.5,3,4 p2 more");

      yield* play.click("Prev");
      yield* text.toHaveText("1,2 p1 more");

      yield* insert(1.5);
      yield* text.toHaveText("1,1.5,2 p1 more");

      yield* play.click("Next");
      yield* text.toHaveText("2.5,3,4 p2 more");

      yield* play.click("Next");
      yield* text.toHaveText("5 p3");

      yield* play.click("Next");
      yield* text.toHaveText("5 p3");

      const subscriptionRequests = yield* server.subscriptionRequests;
      expect(subscriptionRequests).toEqual([
        { folder: "inbox", numItems: 2, cursor: null, endCursor: null },
        { folder: "inbox", numItems: 2, cursor: null, endCursor: "2" },
        { folder: "inbox", numItems: 2, cursor: "2", endCursor: null },
        { folder: "inbox", numItems: 2, cursor: "2", endCursor: "4" },
        { folder: "inbox", numItems: 2, cursor: null, endCursor: "2" },
        { folder: "inbox", numItems: 2, cursor: "4", endCursor: null },
        { folder: "inbox", numItems: 2, cursor: "4", endCursor: END },
      ]);
    }),
  );

  it.effect("never advances with a through-end split's end-only cursor", () =>
    Effect.gen(function* () {
      const server = yield* Server;
      yield* remove(2, 3, 4, 5);
      const play = yield* Play.make(Notes, {});
      const text = play.expect(Locator.tag("p"));
      yield* text.toHaveText("1 p1");

      yield* server.newSubscriptions.close;
      yield* insert(2, 3, 4);
      yield* text.toHaveText("1 p1");
      yield* play.click("Next");
      yield* text.toHaveText("1 p1");
      const requests = yield* server.subscriptionRequests;
      const active = yield* server.activeSubscriptionCount;
      expect(Array.map(requests, (request) => request.endCursor)).toEqual([
        null,
        END,
        "2",
      ]);
      expect(active).toBe(1);

      yield* server.newSubscriptions.open;
      yield* text.toHaveText("1,2 p1 more");
      yield* play.click("Next");
      yield* text.toHaveText("3,4 p2");
    }),
  );

  it.effect(
    "disables a previously available Next until the narrower page arrives",
    () =>
      Effect.gen(function* () {
        const server = yield* Server;
        const play = yield* Play.make(Notes, {});
        const text = play.expect(Locator.tag("p"));
        yield* text.toHaveText("1,2 p1 more");

        yield* server.newSubscriptions.close;
        yield* insert(1.1, 1.2, 1.3);
        yield* text.toHaveText("1,2 p1");
        yield* play.click("Next");
        yield* text.toHaveText("1,2 p1");

        yield* server.newSubscriptions.open;
        yield* text.toHaveText("1,1.1 p1 more");
        yield* play.click("Next");
        yield* text.toHaveText("1.2,1.3 p2 more");
      }),
  );

  it.effect("goes back to the first page when a cursor is rejected", () =>
    Effect.gen(function* () {
      const server = yield* Server;
      const play = yield* Play.make(Notes, {});
      const text = play.expect(Locator.tag("p"));
      yield* text.toHaveText("1,2 p1 more");

      yield* SubscriptionRef.set(
        server.rejectCursors,
        (request) => request.cursor !== null,
      );
      yield* play.click("Next");

      yield* text.toHaveText("1,2 p1 more");
    }),
  );

  it.effect("reopens the first page when its internal pin expires", () =>
    Effect.gen(function* () {
      const server = yield* Server;
      const play = yield* Play.make(Notes, {});
      const text = play.expect(Locator.tag("p"));
      yield* text.toHaveText("1,2 p1 more");

      yield* SubscriptionRef.set(
        server.rejectCursors,
        ({ endCursor }) => endCursor === "2",
      );
      yield* remove(2);
      yield* text.toHaveText("1,3 p1 more");
      yield* insert(2);
      yield* text.toHaveText("1,2,3 p1 more");

      const requests = yield* server.subscriptionRequests;
      const active = yield* server.activeSubscriptionCount;
      expect(Array.map(requests, (request) => request.endCursor)).toEqual([
        null,
        "2",
        null,
        "3",
      ]);
      expect(active).toBe(1);
    }),
  );

  it.effect("reports a second rejected pin instead of retrying forever", () =>
    Effect.gen(function* () {
      const server = yield* Server;
      const play = yield* Play.make(Notes, {});
      const text = play.expect(Locator.tag("p"));
      yield* text.toHaveText("1,2 p1 more");

      yield* SubscriptionRef.set(
        server.rejectCursors,
        ({ endCursor }) => endCursor !== null,
      );
      yield* remove(2);
      yield* text.toHaveText("failed");

      const requests = yield* server.subscriptionRequests;
      const active = yield* server.activeSubscriptionCount;
      expect(Array.map(requests, (request) => request.endCursor)).toEqual([
        null,
        "2",
        null,
        "3",
      ]);
      expect(active).toBe(0);
    }),
  );
});
