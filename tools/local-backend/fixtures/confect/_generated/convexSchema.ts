import { defineSchema as defineSchema_ } from "convex/server";
import { Table as Table_ } from "@confect/server";

import commitLogTable from "./tables/commitLog";
import httpVectorsTable from "./tables/httpVectors";
import pagedItemsTable from "./tables/pagedItems";
import queryStreamNotesTable from "./tables/queryStreamNotes";
import receiptsTable from "./tables/receipts";
import transactionNotesTable from "./tables/transactionNotes";

/**
 * Convex schema containing the validators and indexes for every application table.
 * Use it for deployment or pass it to the test backend.
 *
 * **Gotchas**
 *
 * Importing this module constructs every table's deployment definition. Import
 * individual handles from `_generated/tables` in function implementations.
 *
 * @category schemas
 */
export default defineSchema_({
  commitLog: Table_.tableDefinition(commitLogTable),
  httpVectors: Table_.tableDefinition(httpVectorsTable),
  pagedItems: Table_.tableDefinition(pagedItemsTable),
  queryStreamNotes: Table_.tableDefinition(queryStreamNotesTable),
  receipts: Table_.tableDefinition(receiptsTable),
  transactionNotes: Table_.tableDefinition(transactionNotesTable),
});
