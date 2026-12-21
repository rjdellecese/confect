import type * as Document from "@confect/server/Document";
import type schema from "./schema";

/** Decoded document from commitLog, including its system fields. */
export type CommitLogDoc = Document.Document<typeof schema, "commitLog">;
/** Decoded document from httpVectors, including its system fields. */
export type HttpVectorsDoc = Document.Document<typeof schema, "httpVectors">;
/** Decoded document from pagedItems, including its system fields. */
export type PagedItemsDoc = Document.Document<typeof schema, "pagedItems">;
/** Decoded document from queryStreamNotes, including its system fields. */
export type QueryStreamNotesDoc = Document.Document<typeof schema, "queryStreamNotes">;
/** Decoded document from transactionNotes, including its system fields. */
export type TransactionNotesDoc = Document.Document<typeof schema, "transactionNotes">;

/** Decoded application documents indexed by table name. */
export interface Docs {
  commitLog: CommitLogDoc;
  httpVectors: HttpVectorsDoc;
  pagedItems: PagedItemsDoc;
  queryStreamNotes: QueryStreamNotesDoc;
  transactionNotes: TransactionNotesDoc;
}
