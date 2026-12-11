import * as Schema from "effect/Schema";
import * as Cursor from "./Cursor";

/**
 * The result codec type that paginated function declarations derive from their
 * `item` codec. Its `page` is a mutable array of decoded items; encoding the
 * page uses each item's Convex representation.
 *
 * **Details**
 *
 * `isDone` marks the last page; otherwise, pass `continueCursor` to resume the
 * query. The optional `splitCursor` (a `Cursor` or null) and `pageStatus`
 * (`"SplitRecommended"`, `"SplitRequired"`, or null) describe how the page may
 * be split.
 *
 * @category Schemas
 */
export type PaginationResult<Doc extends Schema.Codec<any, any>> = ReturnType<
  typeof PaginationResult<Doc>
>;

/**
 * A page result whose items are `Item`, as a paginated query's handler returns
 * it and its clients decode it: the `Type` side of {@link PaginationResult}.
 *
 * @category Models
 */
export interface Type<Item> {
  readonly page: Array<Item>;
  readonly isDone: boolean;
  readonly continueCursor: Cursor.Cursor;
  readonly splitCursor?: Cursor.Cursor | null;
  readonly pageStatus?: "SplitRecommended" | "SplitRequired" | null;
}

/**
 * @internal
 */
export const PaginationResult = <Doc extends Schema.Codec<any, any>>(
  Doc: Doc,
) =>
  Schema.Struct({
    page: Doc.pipe(Schema.Array, Schema.mutable),
    isDone: Schema.Boolean,
    continueCursor: Cursor.Cursor,
    splitCursor: Cursor.Cursor.pipe(Schema.NullOr, Schema.optionalKey),
    pageStatus: Schema.optionalKey(
      Schema.Union([
        Schema.Literal("SplitRecommended"),
        Schema.Literal("SplitRequired"),
        Schema.Null,
      ]),
    ),
  });
