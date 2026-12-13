/**
 * Effect UI page queries backed by paginated Confect queries, with next and
 * previous navigation.
 *
 * A page query shows one page of a paginated query at a time. The page to show
 * is a {@link Pager}, a small value kept in the component's Model; `update`
 * moves it with {@link next}, {@link prev}, and {@link first}, and the page
 * query's args read its {@link range}. Each page stays live: Convex pushes
 * changes to the items it holds.
 */
import * as Cursor from "@confect/core/Cursor";
import * as PaginationError from "@confect/core/PaginationError";
import type * as PaginationOptions_ from "@confect/core/PaginationOptions";
import type * as PaginationResult_ from "@confect/core/PaginationResult";
import * as Ref from "@confect/core/Ref";
import type * as CodecError from "@confect/js/CodecError";
import * as OptimisticUpdate from "@confect/js/OptimisticUpdate";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Query from "effect/ui/Query";
import type { Options as QueryOptions } from "./Query";
import * as refSchemas from "./internal/refSchemas";

/**
 * The range of a paginated query that one page covers.
 *
 * @category Models
 */
export interface Range {
  /**
   * Cursor before the page's first item, or `None` for the beginning of the
   * query.
   *
   * @category Models
   */
  readonly cursor: Option.Option<Cursor.Cursor>;
  /**
   * Cursor after the page's last item for a pinned page, or `None` for a page
   * that takes `numItems` items.
   *
   * @category Models
   */
  readonly endCursor: Option.Option<Cursor.Cursor>;
}

/**
 * Schema for a {@link Range}. A `None` cursor encodes as `null`.
 *
 * @category Schemas
 */
export const Range = Schema.Struct({
  cursor: Schema.OptionFromNullOr(Cursor.Cursor),
  endCursor: Schema.OptionFromNullOr(Cursor.Cursor),
});

/**
 * The page a component shows and how it got there. Keep it in the Model, pass
 * its {@link range} to the page query as `paginationOpts`, and move it with
 * {@link next}, {@link prev}, and {@link first}.
 *
 * @category Models
 */
export interface Pager {
  /**
   * Where each page after the first starts, in page order. The current page
   * starts at the last one, or at the beginning of the query when there are
   * none, and each earlier page ends where the one after it starts.
   *
   * @category Models
   */
  readonly cursors: ReadonlyArray<Cursor.Cursor>;
  /**
   * Where the current page ends once {@link prev} has pinned it to the range it
   * covered, or `None` while it takes `numItems` items.
   *
   * @category Models
   */
  readonly endCursor: Option.Option<Cursor.Cursor>;
}

/**
 * Schema for a {@link Pager}, for the Model schema of a component that keeps
 * one.
 *
 * @category Schemas
 */
export const Pager = Schema.Struct({
  cursors: Schema.Array(Cursor.Cursor),
  endCursor: Schema.OptionFromNullOr(Cursor.Cursor),
});

/**
 * A {@link Pager} at the first page with no history. Use it as the initial
 * value, and to go back to the first page.
 *
 * @category Constructors
 */
export const first: Pager = { cursors: [], endCursor: Option.none() };

/**
 * Returns the {@link Range} of a {@link Pager}'s current page, for the page
 * query's `paginationOpts`.
 *
 * @category Getters
 */
export const range = (pager: Pager): Range => ({
  cursor: Array.last(pager.cursors),
  endCursor: pager.endCursor,
});

/**
 * Moves a {@link Pager} to the page after the current one, once the page query
 * has shown the current page. The page it leaves ends where the new page
 * starts, so {@link prev} returns to the same items rather than counting
 * `numItems` again.
 *
 * **Details**
 *
 * `result` is the page query's result for the pager's {@link range}, as
 * `$.queries` opens it. `next` returns `None` unless `result` is a `Success`
 * that is not `waiting` and whose page has a `continueCursor`, so it never
 * moves past the last page or from a page that is still loading. A view can use
 * the same check to disable a Next button.
 *
 * @category Combinators
 *
 * @see {@link prev} returns to the page before
 */
export const next = <Item_, E>(
  pager: Pager,
  result: AsyncResult.AsyncResult<Page<Item_>, E>,
): Option.Option<Pager> =>
  AsyncResult.isSuccess(result) && !result.waiting
    ? Option.map(result.value.continueCursor, (cursor) => ({
        cursors: Array.append(pager.cursors, cursor),
        endCursor: Option.none(),
      }))
    : Option.none();

/**
 * Moves a {@link Pager} back to the page before the current one, pinned to end
 * where the current page starts. Returns `None` on the first page.
 *
 * @category Combinators
 *
 * @see {@link next} moves to the page after
 */
export const prev = (pager: Pager): Option.Option<Pager> =>
  Option.map(Array.last(pager.cursors), (cursor) => ({
    cursors: Array.dropRight(pager.cursors, 1),
    endCursor: Option.some(cursor),
  }));

/**
 * Returns the one-based number of the current page.
 *
 * @category Getters
 */
export const pageNumber = (pager: Pager): number => pager.cursors.length + 1;

/**
 * One page of a paginated query, as a page query holds it.
 *
 * @category Models
 */
export interface Page<Item_> {
  /**
   * The items in the page's range, in the query's order.
   *
   * @category Models
   */
  readonly items: ReadonlyArray<Item_>;
  /**
   * Cursor after the page's last item, where {@link next} starts the following
   * page, or `None` on the last page and while the current page is splitting.
   *
   * @category Models
   */
  readonly continueCursor: Option.Option<Cursor.Cursor>;
}

/**
 * The decoded item type of a paginated query ref.
 *
 * @category Utility Types
 */
export type Item<Query_ extends Ref.AnyConfectPublicPaginatedQuery> =
  Ref.PaginatedQueryItem<Query_>;

/**
 * Arguments of a page query: the paginated query's own arguments and the
 * {@link Range} of the page as `paginationOpts`.
 *
 * @category Utility Types
 */
export type Args<Query_ extends Ref.AnyConfectPublicPaginatedQuery> = Omit<
  Ref.Args<Query_>,
  "paginationOpts"
> & { readonly paginationOpts: Range };

/**
 * Failures a page query stores for an entry: an error declared by the ref or
 * its middleware, an `InvalidCursor` when Convex rejects the page's cursor, a
 * `WebSocketClientError` for any other failure of the subscription,
 * `CodecError.ArgsEncodingError` when the arguments do not encode, or
 * `CodecError.ReturnsDecodingError` when a result does not decode.
 *
 * @category Errors
 */
export type Error<Query_ extends Ref.AnyConfectPublicPaginatedQuery> =
  | Ref.Error<Query_>
  | PaginationError.InvalidCursor
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

/**
 * The class type {@link Service} returns for a paginated query ref, with its
 * {@link Args}, {@link Item}, and {@link Error}.
 *
 * @category Utility Types
 */
export interface FromRef<
  Self,
  Name extends string,
  Query_ extends Ref.AnyConfectPublicPaginatedQuery,
> extends Service<Self, Name, Args<Query_>, Item<Query_>, Error<Query_>> {
  /**
   * Describes an optimistic change to the items in every loaded range of the
   * ref, including overlapping pages. The callback receives the ref's decoded
   * arguments with the actual Convex pagination options. Return the original
   * items to skip a range. Cursors and split information stay unchanged.
   *
   * @category Optimistic updates
   */
  patchItems(
    update: (
      items: ReadonlyArray<Item<Query_>>,
      args: Ref.Args<Query_>,
    ) => ReadonlyArray<Item<Query_>>,
  ): OptimisticUpdate.Patch;
}

/**
 * Page size and read budgets sent to Convex, plus Effect UI's query cache
 * options. Each page has its own cache entry and idle timer.
 *
 * @category Configuration
 */
export interface Options extends QueryOptions {
  /**
   * How many items a page takes when it opens, a positive integer. A page then
   * keeps its range, so it can grow or shrink as items change.
   *
   * @category Configuration
   */
  readonly numItems: number;
  /**
   * Row budget sent as `paginationOpts.maximumRowsRead`. Convex can exceed it
   * to finish a pinned range and recommend splitting the page.
   *
   * @category Configuration
   */
  readonly maximumRowsRead?: number | undefined;
  /**
   * Byte budget sent as `paginationOpts.maximumBytesRead`. Like the row budget,
   * it is not a hard cap on reads for pinned ranges.
   *
   * @category Configuration
   */
  readonly maximumBytesRead?: number | undefined;
}

/**
 * Effect UI stream query class for a Confect paginated query ref, as returned
 * by the {@link Service} constructor. Its args are the ref's {@link Args}, and
 * its value is a {@link Page} of the ref's items.
 *
 * @category Models
 */
export interface Service<
  Self,
  Name extends string,
  Args_,
  Item_,
  Failure,
> extends Query.StreamService<
  Self,
  Name,
  Schema.Codec<Args_, unknown>,
  Schema.Codec<Page<Item_>, unknown>,
  Schema.Codec<Failure, unknown>
> {
  /**
   * Layer that subscribes to the page through the shared WebSocket client.
   *
   * @category Layers
   */
  readonly layer: Layer.Layer<Self, never, WebSocketClient.WebSocketClient>;
}

type PaginationOptions = typeof PaginationOptions_.PaginationOptions.Type;

type PaginationResult<Item_> = PaginationResult_.PaginationResult<
  Schema.Codec<Item_>
>["Type"];

type ReadBudget = Pick<
  PaginationOptions,
  "maximumRowsRead" | "maximumBytesRead"
>;

const makeReadBudget = (
  maximumRowsRead: number | undefined,
  maximumBytesRead: number | undefined,
): ReadBudget => ({
  ...(maximumRowsRead !== undefined && { maximumRowsRead }),
  ...(maximumBytesRead !== undefined && { maximumBytesRead }),
});

const selectSplitCursor = <Item_>(
  result: PaginationResult<Item_>,
  numItems: number,
): Option.Option<Cursor.Cursor> =>
  typeof result.splitCursor === "string" &&
  (result.pageStatus === "SplitRecommended" ||
    result.pageStatus === "SplitRequired" ||
    result.page.length > 2 * numItems)
    ? Option.some(Cursor.Cursor.make(result.splitCursor))
    : Option.none();

const toPage = <Item_>(result: PaginationResult<Item_>): Page<Item_> => ({
  items: result.page,
  continueCursor: result.isDone
    ? Option.none()
    : Option.some(Cursor.Cursor.make(result.continueCursor)),
});

const streamPageUpdates = <Item_, E>(
  subscribe: (
    endCursor: Option.Option<Cursor.Cursor>,
  ) => Stream.Stream<PaginationResult<Item_>, E>,
  pageRange: Range,
  numItems: number,
): Stream.Stream<Page<Item_>, E> => {
  const pageUpdate = (result: PaginationResult<Item_>) => ({
    result,
    splitCursor: selectSplitCursor(result, numItems),
  });
  const subscribeToPinnedPage = (
    endCursor: Cursor.Cursor,
  ): Stream.Stream<ReturnType<typeof pageUpdate>, E> =>
    Deferred.make<Cursor.Cursor>().pipe(
      Effect.map((deferredSplitCursor) =>
        subscribe(Option.some(endCursor)).pipe(
          Stream.map(pageUpdate),
          Stream.takeUntilEffect(({ splitCursor }) =>
            Option.match(splitCursor, {
              onNone: () => Effect.succeed(false),
              onSome: (cursor) => Deferred.succeed(deferredSplitCursor, cursor),
            }),
          ),
          Stream.concat(
            deferredSplitCursor.pipe(
              Deferred.poll,
              Effect.map(
                Option.match({
                  onNone: () => Stream.empty,
                  onSome: (readSplitCursor) =>
                    readSplitCursor.pipe(
                      Effect.map(subscribeToPinnedPage),
                      Stream.unwrap,
                    ),
                }),
              ),
              Stream.unwrap,
            ),
          ),
        ),
      ),
      Stream.unwrap,
    );
  const openPage = (pin: typeof subscribeToPinnedPage) =>
    subscribe(Option.none()).pipe(
      Stream.runHead,
      Effect.map(
        Option.match({
          onNone: () => Stream.empty,
          onSome: (initialResult) => {
            const update = pageUpdate(initialResult);
            return Stream.concat(
              Stream.make(update),
              pin(
                update.splitCursor.pipe(
                  Option.getOrElse(() =>
                    Cursor.Cursor.make(initialResult.continueCursor),
                  ),
                ),
              ),
            );
          },
        }),
      ),
      Stream.unwrap,
    );
  const pinFirstPage = (endCursor: Cursor.Cursor) =>
    subscribeToPinnedPage(endCursor).pipe(
      Stream.catchIf(
        (error) => PaginationError.InvalidCursor.is(error),
        () => openPage(subscribeToPinnedPage),
      ),
    );
  return Option.match(pageRange.endCursor, {
    onSome: subscribeToPinnedPage,
    onNone: () =>
      openPage(
        Option.isNone(pageRange.cursor) ? pinFirstPage : subscribeToPinnedPage,
      ),
  }).pipe(
    Stream.mapAccum(
      () => Option.none<Page<Item_>>(),
      (previous, { result, splitCursor }) => {
        const page = Option.isSome(splitCursor)
          ? Option.map(previous, ({ items }) => ({
              items,
              continueCursor: Option.none<Cursor.Cursor>(),
            }))
          : Option.some(toPage(result));
        return [page, Option.toArray(page)];
      },
    ),
  );
};

const refineInvalidCursor = <E>(error: E): E | PaginationError.InvalidCursor =>
  WebSocketClient.WebSocketClientError.is(error)
    ? Option.getOrElse(
        PaginationError.fromConvexQueryError(error.cause),
        () => error,
      )
    : error;

/**
 * Defines an Effect UI page query for a public Confect paginated query ref.
 * Each set of args holds one live page, and the class's `layer` subscribes to
 * it through `WebSocketClient`.
 *
 * **When to use**
 *
 * Use to show a paginated Convex query one page at a time, with next and
 * previous navigation kept in a {@link Pager}.
 *
 * **Details**
 *
 * A page that opens without an `endCursor` loads `numItems` items and then pins
 * itself to the range they cover, so inserts and deletes inside it change its
 * size rather than moving items between pages. A page that grows past twice
 * `numItems`, or that Convex asks to split, shrinks to its first part, and the
 * rest moves to the page after it. Until the narrower page arrives, the query
 * keeps the previous items but {@link next} returns `None`. Pages are shared
 * through the query cache like any other query.
 *
 * `name` names the query in the cache, the message log, and hydrated state, so
 * it must be unique among the application's queries. `Service` returns a class
 * to extend, with the extending class as `Self`.
 *
 * **Gotchas**
 *
 * - Effect UI builds the cache key before subscribing. Validate user input with
 *   `Schema.encodeResult(NotesPage.args)` before requesting a page; unencodable
 *   args can throw before the client runs.
 * - If Convex rejects the first page's own pin, the query reopens that page once
 *   without the pin. A second rejection or a rejected cursor from the pager
 *   fails with `InvalidCursor`. Go back to {@link first} to clear the pager's
 *   cursors, as the example does.
 * - When the last page holds exactly `numItems` items, Convex cannot yet tell
 *   that it is the last, so {@link next} moves on to an empty page.
 * - Defining the class reads the ref's argument, item, and error schemas, which
 *   builds them. It throws for a ref that was not built with
 *   `FunctionSpec.publicPaginatedQuery`.
 *
 * **Example** (Paging through notes)
 *
 * ```ts
 * import * as PaginationError from "@confect/core/PaginationError";
 * import * as PaginatedQuery from "@confect/ui/PaginatedQuery";
 * import refs from "confect/_generated/refs";
 * import * as Option from "effect/Option";
 * import * as AsyncResult from "effect/reactivity/AsyncResult";
 * import * as Component from "effect/ui/Component";
 * import * as UiSchema from "effect/ui/UiSchema";
 *
 * class NotesPage extends PaginatedQuery.Service<NotesPage>()(
 *   "notes/page",
 *   refs.public.notes_and_random.notes.listPaginated,
 *   { numItems: 20 },
 * ) {}
 *
 * const Message = UiSchema.TaggedEnum({
 *   ClickedNext: {},
 *   ClickedPrev: {},
 *   ClickedFirst: {},
 * });
 *
 * export const Notes = Component.define({
 *   name: "Notes",
 *   model: PaginatedQuery.Pager,
 *   message: Message,
 *   queries: {
 *     notes: {
 *       query: NotesPage,
 *       args: ({ model }) => ({
 *         paginationOpts: PaginatedQuery.range(model),
 *       }),
 *       // A cursor Convex no longer accepts sends the pager back to page 1.
 *       onChange: (result) =>
 *         Option.exists(
 *           AsyncResult.error(result),
 *           PaginationError.InvalidCursor.is,
 *         )
 *           ? Message.ClickedFirst()
 *           : undefined,
 *     },
 *   },
 * }).make({
 *   init: () => PaginatedQuery.first,
 *   update: ($, message) =>
 *     Message.match(message, {
 *       ClickedNext: () =>
 *         Option.getOrElse(
 *           PaginatedQuery.next($.model, $.queries.notes),
 *           () => $.model,
 *         ),
 *       ClickedPrev: () =>
 *         Option.getOrElse(PaginatedQuery.prev($.model), () => $.model),
 *       ClickedFirst: () => PaginatedQuery.first,
 *     }),
 *   view: (h, pager) =>
 *     h.el("div").children(
 *       AsyncResult.match(h.queries.notes, {
 *         onInitial: () => "Loading",
 *         onFailure: () => "Could not load notes",
 *         onSuccess: ({ value }) =>
 *           value.items.map((note) => note.text).join(", "),
 *       }),
 *       h
 *         .el("button")
 *         .on("click", Message.ClickedPrev())
 *         .children("Previous"),
 *       `Page ${PaginatedQuery.pageNumber(pager)}`,
 *       h.el("button").on("click", Message.ClickedNext()).children("Next"),
 *     ),
 * });
 * ```
 *
 * @category Constructors
 */
export const Service =
  <Self>() =>
  <
    const Name extends string,
    Query_ extends Ref.AnyConfectPublicPaginatedQuery,
  >(
    name: Name,
    ref: Query_,
    options: Options,
  ): FromRef<Self, Name, Query_> => {
    const paginatedDeclaration = Ref.getPaginatedKindOrThrow(ref);
    const { numItems, maximumRowsRead, maximumBytesRead } = options;
    const readBudget = makeReadBudget(maximumRowsRead, maximumBytesRead);
    const makePaginationOpts = (
      cursor: Option.Option<Cursor.Cursor>,
      endCursor: Option.Option<Cursor.Cursor>,
    ): PaginationOptions => ({
      numItems,
      cursor: Option.getOrNull(cursor),
      endCursor: Option.getOrNull(endCursor),
      ...readBudget,
    });
    // oxlint-disable-next-line quality/no-chained-type-assertions -- The struct is built from the ref's own user-args codecs; TypeScript cannot relate its type to `Args` of a generic ref.
    const args = Schema.Struct({
      ...paginatedDeclaration.userArgs.fields,
      paginationOpts: Range,
    }) as unknown as Schema.Codec<Args<Query_>, unknown>;
    // oxlint-disable-next-line quality/no-chained-type-assertions -- The struct is built from the ref's own item codec; TypeScript cannot relate its type to `Page` of a generic ref's item.
    const success = Schema.Struct({
      items: paginatedDeclaration.page,
      continueCursor: Schema.OptionFromNullOr(Cursor.Cursor),
    }) as unknown as Schema.Codec<Page<Item<Query_>>, unknown>;
    const error = Schema.Union([
      refSchemas.failure(ref),
      PaginationError.InvalidCursor,
    ]) as Schema.Codec<Error<Query_>, unknown>;
    const Base = Query.StreamService<Self>()(name, {
      idleTimeToLive: options.idleTimeToLive,
      args: refSchemas.queryArgs(args),
      success,
      error,
    });
    return Object.assign(Base, {
      patchItems: (
        update: Parameters<FromRef<Self, Name, Query_>["patchItems"]>[0],
      ) =>
        OptimisticUpdate.patchAll(ref, (result, queryArgs) => {
          const items = update(result.page, queryArgs);
          return items === result.page ? result : { ...result, page: items };
        }),
      layer: Base.toLayer(
        Effect.map(
          WebSocketClient.WebSocketClient,
          (client) =>
            ({ paginationOpts: pageRange, ...userArgs }: Args<Query_>) =>
              streamPageUpdates(
                (endCursor) =>
                  (
                    client.reactiveQuery(ref, {
                      ...userArgs,
                      paginationOpts: makePaginationOpts(
                        pageRange.cursor,
                        endCursor,
                      ),
                    } as Ref.Args<Query_>) as Stream.Stream<
                      PaginationResult<Item<Query_>>,
                      refSchemas.Failure<Query_>
                    >
                  ).pipe(Stream.mapError(refineInvalidCursor)),
                pageRange,
                numItems,
              ),
        ),
      ),
    });
  };
