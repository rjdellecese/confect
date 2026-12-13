import * as Schema from "effect/Schema";
import * as Cursor from "./Cursor";

/**
 * Options for reading one page: the decoded `paginationOpts` argument that a
 * paginated query receives and that `paginate` accepts.
 *
 * **Details**
 *
 * Start with `cursor: null`, then pass each page's `continueCursor` back as the
 * next `cursor`. A page holds up to `numItems` items unless `endCursor` fixes
 * its inclusive end. `maximumRowsRead` and `maximumBytesRead` set read budgets.
 * Convex can exceed them to finish a pinned range and recommend splitting it.
 * Convex's React client sets `id` to tell its paginated subscriptions apart.
 *
 * @category Models
 */
export type PaginationOptions = typeof PaginationOptions.Type;

/**
 * Schema for the `paginationOpts` argument that every paginated query receives.
 * Mirrors `paginationOptsValidator` from `convex/server`.
 *
 * Use this as the `paginationOpts` field of a paginated query's args schema.
 * Beyond `numItems` and `cursor`, Convex's pagination protocol sends the
 * optional fields (`endCursor`, `id`, `maximumRowsRead`, `maximumBytesRead`)
 * with real requests—most notably `usePaginatedQuery` from `convex/react`
 * always includes `id`, and includes `endCursor` when splitting pages.
 * Declaring them is required for the generated Convex argument validator to
 * accept those requests and for the fields to survive decoding and reach
 * `paginate`.
 *
 * @internal
 */
export const PaginationOptions = Schema.Struct({
  numItems: Schema.Finite,
  cursor: Schema.NullOr(Cursor.Cursor),
  endCursor: Cursor.Cursor.pipe(Schema.NullOr, Schema.optionalKey),
  id: Schema.optionalKey(Schema.Finite),
  maximumRowsRead: Schema.optionalKey(Schema.Finite),
  maximumBytesRead: Schema.optionalKey(Schema.Finite),
});
