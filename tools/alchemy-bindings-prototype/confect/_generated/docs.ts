import type { Document } from "@confect/server";
import type schemaDefinition from "./schema";

/**
 * Decoded document from `notes`, including the system fields `_id` and
 * `_creationTime`.
 *
 * @category models
 */
export type NotesDoc = Document.Document<typeof schemaDefinition, "notes">;

/**
 * Map from application table names to the decoded document types returned by the
 * database services. System tables are not included.
 *
 * @category models
 */
export interface Docs {
  notes: NotesDoc;
}
