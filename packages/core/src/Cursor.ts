/**
 * The branded type for Convex pagination cursors.
 *
 * @module
 */

import * as Schema from "effect/Schema";

/**
 * A position in a paginated query's results, as Convex reports it in a page's
 * `continueCursor`. A cursor is opaque and belongs to the query that produced
 * it.
 *
 * @category Models
 */
export type Cursor = typeof Cursor.Type;

/**
 * Schema for a {@link Cursor}: a string branded so that only a value obtained
 * as a cursor type-checks as one.
 *
 * **Details**
 *
 * Convex's own `Cursor` type is an alias for `string`, so it accepts any
 * string. The brand exists only in types; a cursor encodes as the string Convex
 * sent.
 *
 * @category Schemas
 */
export const Cursor = Schema.String.pipe(
  Schema.brand("~@confect/core/Cursor/Cursor"),
);
