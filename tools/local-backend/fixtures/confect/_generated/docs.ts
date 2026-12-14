import type { Document } from "@confect/server";
import type schemaDefinition from "./schema";

/**
 * Decoded document from `commitLog`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type CommitLogDoc = Document.Document<typeof schemaDefinition, "commitLog">;
/**
 * Decoded document from `httpVectors`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type HttpVectorsDoc = Document.Document<typeof schemaDefinition, "httpVectors">;
/**
 * Decoded document from `pagedItems`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type PagedItemsDoc = Document.Document<typeof schemaDefinition, "pagedItems">;
/**
 * Decoded document from `queryStreamNotes`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type QueryStreamNotesDoc = Document.Document<typeof schemaDefinition, "queryStreamNotes">;
/**
 * Decoded document from `receipts`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type ReceiptsDoc = Document.Document<typeof schemaDefinition, "receipts">;
/**
 * Decoded document from `transactionNotes`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type TransactionNotesDoc = Document.Document<typeof schemaDefinition, "transactionNotes">;

/**
 * Map from application table names to the decoded document types returned by the
 * database services. System tables are not included.
 *
 * @category models
 */
export interface Docs {
  commitLog: CommitLogDoc;
  httpVectors: HttpVectorsDoc;
  pagedItems: PagedItemsDoc;
  queryStreamNotes: QueryStreamNotesDoc;
  receipts: ReceiptsDoc;
  transactionNotes: TransactionNotesDoc;
}
