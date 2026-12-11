import * as Cursor from "@confect/core/Cursor";
import type * as PaginationOptions from "@confect/core/PaginationOptions";
import type * as PaginationResult from "@confect/core/PaginationResult";
import type {
  ExpressionOrValue,
  FilterBuilder,
  OrderedQuery as ConvexOrderedQuery,
} from "convex/server";
import { identity, pipe } from "effect/Function";
import type { Option } from "effect";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Mutable } from "effect/Types";
import * as Document from "./Document";
import type * as TableInfo from "./TableInfo";
import type * as Table from "./Table";

/**
 * Ordered reads from the standard index selected by
 * `reader.table(handle).index(...)` or the relevance-ranked results of
 * `.search(...)`. Each consumer decodes stored documents with the table codec.
 * Decoding can fail with `DocumentDecodeError`; native query failures are
 * defects.
 *
 * @category Models
 */
export type OrderedQuery<
  TableInfo_ extends TableInfo.AnyWithProps,
  Doc = TableInfo_["document"],
> = {
  /**
   * Reads the first match in query order, returning `None` when no document
   * matches. Decoding the stored document can fail with `DocumentDecodeError`.
   *
   * @category Reading
   */
  readonly first: () => Effect.Effect<
    Option.Option<Doc>,
    Document.DocumentDecodeError
  >;
  /**
   * Reads up to `n` matching documents in query order, possibly none. Convex
   * validates `n`, and a decoding failure fails the effect with
   * `DocumentDecodeError`.
   *
   * @category Reading
   */
  readonly take: (
    n: number,
  ) => Effect.Effect<ReadonlyArray<Doc>, Document.DocumentDecodeError>;
  /**
   * Reads and decodes every matching document in query order, failing with
   * `DocumentDecodeError` when a document cannot be decoded.
   *
   * **Gotchas**
   *
   * Collecting a large result can exceed Convex's transaction limits. Bound the
   * result with `take` or read one page at a time with `paginate`.
   *
   * @category Reading
   */
  readonly collect: () => Effect.Effect<
    ReadonlyArray<Doc>,
    Document.DocumentDecodeError
  >;
  /**
   * Returns a plain Effect `Stream` that decodes matching documents as they are
   * consumed, with `DocumentDecodeError` in its error channel.
   *
   * **When to use**
   *
   * Use to consume one ordered query with Effect's stream operators. For a
   * mergeable, paginable query stream, start from
   * `reader.table(handle).stream(index)` instead.
   *
   * @category Reading
   */
  readonly stream: () => Stream.Stream<Doc, Document.DocumentDecodeError>;
  /**
   * Reads one native Convex page and decodes its documents. Pass the handler's
   * `paginationOpts` through unchanged as `options` and return the whole result
   * so the client receives Convex's continuation and split information.
   *
   * **Details**
   *
   * In `options`, `cursor: null` starts a query and `numItems` requests the
   * page size; optional protocol fields are forwarded to Convex. The optional
   * `filter` is a native Convex filter builder over stored field values, for
   * example `q => q.eq(q.field("author"), author)`. The result holds the
   * decoded `page`, `isDone`, and `continueCursor`, plus `splitCursor` and
   * `pageStatus` when Convex supplies them. Decoding can fail with
   * `DocumentDecodeError`; native failures are defects.
   *
   * @category Reading
   */
  readonly paginate: (
    options: PaginationOptions.PaginationOptions,
    filter?: (
      q: FilterBuilder<TableInfo.ConvexTableInfo<TableInfo_>>,
    ) => ExpressionOrValue<boolean>,
  ) => Effect.Effect<PaginationResult.Type<Doc>, Document.DocumentDecodeError>;
};

/**
 * @internal
 */
export const make = <Table_ extends Table.AnyWithProps>(
  query: ConvexOrderedQuery<
    TableInfo.ConvexTableInfo<TableInfo.TableInfo<Table_>>
  >,
  table: Table_,
): OrderedQuery<TableInfo.TableInfo<Table_>> => {
  type TableInfo_ = TableInfo.TableInfo<Table_>;
  type OrderedQueryFunction<
    FunctionName extends keyof OrderedQuery<TableInfo_>,
  > = OrderedQuery<TableInfo_>[FunctionName];

  const streamEncoded = Stream.fromAsyncIterable(query, identity).pipe(
    Stream.orDie,
  );

  const stream: OrderedQueryFunction<"stream"> = () =>
    pipe(streamEncoded, Stream.mapEffect(Document.decode(table)));

  const collect: OrderedQueryFunction<"collect"> = () =>
    pipe(stream(), Stream.runCollect);

  const take: OrderedQueryFunction<"take"> = (n: number) =>
    pipe(
      Effect.promise(() => query.take(n)),
      Effect.flatMap((encoded) =>
        Effect.forEach(encoded, Document.decode(table), { concurrency: 1 }),
      ),
    );

  const first: OrderedQueryFunction<"first"> = () =>
    Effect.map(take(1), Array.head);

  const paginate: OrderedQueryFunction<"paginate"> = Effect.fn(
    "OrderedQuery.paginate",
  )(function* (options, filter) {
    const filteredQuery = filter !== undefined ? query.filter(filter) : query;

    const paginationResult = yield* Effect.promise(() =>
      filteredQuery.paginate(options),
    );

    const parsedPage = yield* Effect.forEach(
      paginationResult.page,
      Document.decode(table),
      { concurrency: 1 },
    );

    const result: Mutable<PaginationResult.Type<TableInfo_["document"]>> = {
      page: parsedPage,
      isDone: paginationResult.isDone,
      continueCursor: Cursor.Cursor.make(paginationResult.continueCursor),
    };
    /* v8 ignore start */
    if (
      paginationResult.splitCursor !== undefined &&
      paginationResult.splitCursor !== null &&
      paginationResult.splitCursor !== ""
    ) {
      result.splitCursor = Cursor.Cursor.make(paginationResult.splitCursor);
    }
    if (
      paginationResult.pageStatus !== undefined &&
      paginationResult.pageStatus !== null
    ) {
      result.pageStatus = paginationResult.pageStatus;
    }
    /* v8 ignore stop */
    return result;
  });

  return {
    first,
    take,
    collect,
    paginate,
    stream,
  };
};
