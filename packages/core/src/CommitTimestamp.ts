/**
 * The schema for fields that store the commit timestamp of the mutation that
 * wrote them.
 *
 * @module
 */

import { CommitTsPlaceholder } from "convex/values";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";

const ConvexCommitTimestamp = "~@confect/core/CommitTimestamp";

/**
 * Schema for a value that holds the commit timestamp of the mutation that wrote
 * it, in nanoseconds.
 *
 * **When to use**
 *
 * Use as a table field, function argument, or function return value that orders
 * records by when their mutation committed, such as the position of a queue
 * entry or an indexed `updatedAt` field.
 *
 * **Details**
 *
 * A committed value is a `bigint`. While the mutation that wrote it is still
 * running, the value is Convex's `CommitTsPlaceholder`, which Convex replaces
 * with the timestamp when the mutation commits. Both the decoded and encoded
 * types are `bigint | CommitTsPlaceholder`, and the schema compiles to Convex's
 * `v.commitTs()` validator. Get the placeholder to write from
 * `TransactionMetadata.commitTimestamp` in `confect/_generated/services`.
 *
 * **Gotchas**
 *
 * - A mutation that reads back its own write, or receives the value from a nested
 *   call, sees the placeholder. Narrow with `typeof value === "bigint"` before
 *   treating the value as a timestamp.
 * - The placeholder throws when coerced to a number or passed to
 *   `JSON.stringify`.
 *
 * **Example** (Indexing documents by commit order)
 *
 * ```ts
 * import { CommitTimestamp, Table } from "@confect/core";
 * import * as Schema from "effect/Schema";
 *
 * export default Table.make(() =>
 *   Schema.Struct({
 *     payload: Schema.String,
 *     updatedAt: CommitTimestamp.CommitTimestamp,
 *   }),
 * ).index("by_updatedAt", ["updatedAt"]);
 * ```
 *
 * @category Schemas
 */
export const CommitTimestamp = Schema.Union([
  Schema.BigInt,
  Schema.instanceOf<typeof CommitTsPlaceholder, CommitTsPlaceholder>(
    CommitTsPlaceholder,
  ),
]).annotate({ [ConvexCommitTimestamp]: true });

/**
 * @internal
 */
export const isCommitTimestamp = (ast: SchemaAST.AST): boolean =>
  (ast.annotations?.[ConvexCommitTimestamp] ??
    SchemaAST.resolveAt<unknown>(ConvexCommitTimestamp)(ast)) === true;
