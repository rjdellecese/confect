import * as Chunk from "effect/Chunk";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import type * as QueryStreamKey from "./QueryStreamKey";
import * as QueryStreamKeyValues from "./QueryStreamKeyValues";

const NumberValue = Schema.declare<number>(
  (value): value is number => typeof value === "number",
);

const PageSize = Schema.Natural.pipe(
  Schema.brand("~@confect/server/QueryStreamPagination/PageSize"),
);
type PageSize = typeof PageSize.Type;

const InvalidPageSizeErrorTypeId =
  "~@confect/server/QueryStreamPagination/InvalidPageSizeError";

/**
 * Defect from `QueryStream.paginate` when `numItems` is not a nonnegative
 * integer. The payload records the rejected number.
 *
 * @category Errors
 *
 * @experimental
 */
export class InvalidPageSizeError extends Schema.TaggedError<InvalidPageSizeError>()(
  "InvalidPageSizeError",
  {
    /**
     * Page size rejected by `QueryStream.paginate`.
     *
     * @category Getters
     */
    numItems: NumberValue,
  },
) {
  /**
   * Marks this value as an invalid page size error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidPageSizeErrorTypeId] = InvalidPageSizeErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidPageSizeError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidPageSizeError {
    return Predicate.hasProperty(u, InvalidPageSizeErrorTypeId);
  }

  /**
   * Returns a message identifying the rejected page size and the integer
   * requirement.
   *
   * @category Getters
   */
  override get message(): string {
    return `QueryStream.paginate: numItems must be a nonnegative integer (received ${this.numItems})`;
  }
}

const EmptyInitialPageErrorTypeId =
  "~@confect/server/QueryStreamPagination/EmptyInitialPageError";

/**
 * Defect from `QueryStream.paginate` when `numItems` is zero and `cursor` is
 * null. The first page needs a positive size to establish a boundary; a resumed
 * request can use zero to keep its cursor unchanged.
 *
 * @category Errors
 *
 * @experimental
 */
export class EmptyInitialPageError extends Schema.TaggedError<EmptyInitialPageError>()(
  "EmptyInitialPageError",
  {},
) {
  /**
   * Marks this value as an empty initial page error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EmptyInitialPageErrorTypeId] = EmptyInitialPageErrorTypeId;

  /**
   * Returns `true` when the value is an `EmptyInitialPageError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EmptyInitialPageError {
    return Predicate.hasProperty(u, EmptyInitialPageErrorTypeId);
  }

  /**
   * Returns a message explaining why the first page cannot have size zero.
   *
   * @category Getters
   */
  override get message(): string {
    return "QueryStream.paginate: numItems of 0 with a null cursor is not supported";
  }
}

/**
 * @experimental
 *
 * @internal
 */
export type Range = Data.TaggedEnum<{
  Unpinned: Record<never, never>;
  ThroughKey: { readonly key: QueryStreamKey.Complete };
  ThroughEnd: Record<never, never>;
}>;
/**
 * @experimental
 *
 * @internal
 */
export const Range = Data.taggedEnum<Range>();

/**
 * @experimental
 *
 * @internal
 */
export type Start = Data.TaggedEnum<{
  Beginning: Record<never, never>;
  After: {
    readonly key: QueryStreamKey.Complete;
    readonly cursor: string;
  };
}>;
/**
 * @experimental
 *
 * @internal
 */
export const Start = Data.taggedEnum<Start>();

/**
 * @experimental
 *
 * @internal
 */
export interface ScanRequest {
  readonly numItems: PageSize;
  readonly after: Option.Option<QueryStreamKey.Complete>;
  readonly range: Range;
}

/**
 * @experimental
 *
 * @internal
 */
export type Request = Data.TaggedEnum<{
  Unchanged: { readonly cursor: string };
  Scan: ScanRequest;
}>;
const Request = Data.taggedEnum<Request>();

/**
 * @experimental
 *
 * @internal
 */
export const parseRequest = (
  numItems: number,
  start: Start,
  range: Range,
): Result.Result<Request, InvalidPageSizeError | EmptyInitialPageError> =>
  Result.flatMap(
    Schema.decodeResult(PageSize)(numItems).pipe(
      Result.mapError(() => InvalidPageSizeError.make({ numItems })),
    ),
    (size): Result.Result<Request, EmptyInitialPageError> =>
      size === 0
        ? Start.$match(start, {
            Beginning: () => Result.fail(EmptyInitialPageError.make({})),
            After: ({ cursor }) =>
              Result.succeed(Request.Unchanged({ cursor })),
          })
        : Result.succeed(
            Request.Scan({
              numItems: size,
              after: Start.$match(start, {
                Beginning: () => Option.none(),
                After: ({ key }) => Option.some(key),
              }),
              range,
            }),
          ),
  );

/**
 * A nonempty scan, including filtered markers.
 */
type Progress = Chunk.NonEmptyChunk<QueryStreamKey.Complete>;
const append = (
  progress: Option.Option<Progress>,
  key: QueryStreamKey.Complete,
): Progress =>
  Option.match(progress, {
    onNone: () => Chunk.of(key),
    onSome: (keys) => Chunk.append(keys, key),
  });
const midpoint = (progress: Progress): QueryStreamKey.Complete =>
  progress.pipe(
    Chunk.get(Math.floor((Chunk.size(progress) - 1) / 2)),
    Option.getOrElse(() => Chunk.headNonEmpty(progress)),
  );

interface Stopped<Doc> {
  readonly page: Chunk.Chunk<Doc>;
  readonly progress: Progress;
}

/**
 * @experimental
 *
 * @internal
 */
export type QueryStreamPagination<Doc> = Data.TaggedEnum<{
  Reading: {
    readonly page: Chunk.Chunk<Doc>;
    readonly progress: Option.Option<Progress>;
  };
  ItemLimit: Stopped<Doc>;
  ReadLimit: Stopped<Doc>;
}>;
interface PaginationDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: QueryStreamPagination<this["A"]>;
}
const QueryStreamPagination = Data.taggedEnum<PaginationDefinition>();

/**
 * @experimental
 *
 * @internal
 */
export const initial = <Doc>(): QueryStreamPagination<Doc> =>
  QueryStreamPagination.Reading({
    page: Chunk.empty<Doc>(),
    progress: Option.none(),
  });

/**
 * @experimental
 *
 * @internal
 */
export const record = <Doc>(
  request: ScanRequest,
  self: QueryStreamPagination<Doc>,
  doc: Option.Option<Doc>,
  key: QueryStreamKey.Complete,
  readLimit: boolean,
): QueryStreamPagination<Doc> =>
  Match.value(self).pipe(
    Match.tagsExhaustive({
      Reading: (reading) => {
        const progress = append(reading.progress, key);
        const page = Option.match(doc, {
          onNone: () => reading.page,
          onSome: (value) => Chunk.append(reading.page, value),
        });
        const continueReading = () =>
          QueryStreamPagination.Reading({
            page,
            progress: Option.some(progress),
          });
        return readLimit
          ? QueryStreamPagination.ReadLimit({ page, progress })
          : Range.$match(request.range, {
              Unpinned: () =>
                Chunk.size(page) >= request.numItems
                  ? QueryStreamPagination.ItemLimit({ page, progress })
                  : continueReading(),
              ThroughKey: continueReading,
              ThroughEnd: continueReading,
            });
      },
      ItemLimit: () => self,
      ReadLimit: () => self,
    }),
  );

/**
 * @experimental
 *
 * @internal
 */
export type Continuation = Data.TaggedEnum<{
  End: Record<never, never>;
  Key: { readonly key: QueryStreamKey.Complete };
}>;
const Continuation = Data.taggedEnum<Continuation>();

interface Split<Doc> {
  readonly page: ReadonlyArray<Doc>;
  readonly continuation: Continuation;
  readonly splitKey: QueryStreamKey.Complete;
}

/**
 * @experimental
 *
 * @internal
 */
export type Outcome<Doc> = Data.TaggedEnum<{
  Done: { readonly page: ReadonlyArray<Doc> };
  Continue: {
    readonly page: ReadonlyArray<Doc>;
    readonly key: QueryStreamKey.Complete;
  };
  SplitRequired: Split<Doc>;
  SplitRecommended: Split<Doc>;
}>;

const UnsafePageBoundaryErrorTypeId =
  "~@confect/server/QueryStreamPagination/UnsafePageBoundaryError";

/**
 * @experimental
 *
 * @internal
 */
export class UnsafePageBoundaryError extends Schema.TaggedError<UnsafePageBoundaryError>()(
  "UnsafePageBoundaryError",
  {
    reason: Schema.Literals(["NoProgress", "NoInteriorSplit"]),
  },
) {
  /**
   * Marks this value as an unsafe page boundary error for runtime guards.
   */
  readonly [UnsafePageBoundaryErrorTypeId] = UnsafePageBoundaryErrorTypeId;

  /**
   * Returns `true` when the value is an `UnsafePageBoundaryError`.
   */
  static is(u: unknown): u is UnsafePageBoundaryError {
    return Predicate.hasProperty(u, UnsafePageBoundaryErrorTypeId);
  }

  override get message(): string {
    return Match.value(this.reason).pipe(
      Match.literalsExhaustive({
        NoProgress: () =>
          "The read budget stopped the page before any key was scanned",
        NoInteriorSplit: () =>
          "The read budget stopped the page without an interior split key",
      }),
    );
  }
}

const SOFT_MAX_SCAN_LENGTH = 16_000;

/**
 * Decide the page result without reading a stream or serializing a cursor.
 *
 * @experimental
 *
 * @internal
 */
export const finish = <Doc>(
  request: ScanRequest,
  self: QueryStreamPagination<Doc>,
  upstreamStopped: boolean,
): Result.Result<Outcome<Doc>, UnsafePageBoundaryError> => {
  const page = Chunk.toArray(self.page);
  const stopped = (
    progress: Option.Option<Progress>,
    readLimit: boolean,
  ): Result.Result<Outcome<Doc>, UnsafePageBoundaryError> =>
    progress.pipe(
      Result.fromOption(() =>
        UnsafePageBoundaryError.make({ reason: "NoProgress" }),
      ),
      Result.flatMap(
        (scanned): Result.Result<Outcome<Doc>, UnsafePageBoundaryError> => {
          const splitKey = midpoint(scanned);
          const atEnd = Range.$match(request.range, {
            Unpinned: () => false,
            ThroughEnd: () => false,
            ThroughKey: ({ key }) =>
              QueryStreamKeyValues.Order("asc")(splitKey.values, key.values) ===
              0,
          });
          if (readLimit && atEnd) {
            return Result.fail(
              UnsafePageBoundaryError.make({ reason: "NoInteriorSplit" }),
            );
          }
          const key = Chunk.lastNonEmpty(scanned);
          if (readLimit) {
            return Result.succeed({
              _tag: "SplitRequired",
              page,
              continuation: Continuation.Key({ key }),
              splitKey,
            });
          }
          return Result.succeed(
            Chunk.size(scanned) >= SOFT_MAX_SCAN_LENGTH
              ? {
                  _tag: "SplitRecommended",
                  page,
                  continuation: Continuation.Key({ key }),
                  splitKey,
                }
              : { _tag: "Continue", page, key },
          );
        },
      ),
    );
  const exhausted = (progress: Option.Option<Progress>): Outcome<Doc> => {
    const finishRange = (
      continuation: Continuation,
      pinned: boolean,
    ): Outcome<Doc> => {
      const split = Option.filter(
        progress,
        (scanned) =>
          pinned &&
          (Chunk.size(scanned) >= SOFT_MAX_SCAN_LENGTH ||
            page.length > request.numItems + 1),
      );
      return Option.match(split, {
        onSome: (scanned): Outcome<Doc> => ({
          _tag: "SplitRecommended",
          page,
          continuation,
          splitKey: midpoint(scanned),
        }),
        onNone: () =>
          Continuation.$match(continuation, {
            End: (): Outcome<Doc> => ({ _tag: "Done", page }),
            Key: ({ key }): Outcome<Doc> => ({
              _tag: "Continue",
              page,
              key,
            }),
          }),
      });
    };
    return Range.$match(request.range, {
      Unpinned: () => finishRange(Continuation.End(), false),
      ThroughEnd: () => finishRange(Continuation.End(), true),
      ThroughKey: ({ key }) => finishRange(Continuation.Key({ key }), true),
    });
  };
  return Match.value(self).pipe(
    Match.tagsExhaustive({
      Reading: ({ progress }) =>
        upstreamStopped
          ? stopped(progress, true)
          : progress.pipe(exhausted, Result.succeed),
      ItemLimit: ({ progress }) =>
        progress.pipe(Option.some, (scanned) =>
          stopped(scanned, upstreamStopped),
        ),
      ReadLimit: ({ progress }) =>
        progress.pipe(Option.some, (scanned) => stopped(scanned, true)),
    }),
  );
};
