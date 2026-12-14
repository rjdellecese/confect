import { DatabaseSchema as DatabaseSchema_ } from "@confect/server";

import commitLogTable from "./tables/commitLog";
import httpVectorsTable from "./tables/httpVectors";
import pagedItemsTable from "./tables/pagedItems";
import queryStreamNotesTable from "./tables/queryStreamNotes";
import receiptsTable from "./tables/receipts";
import transactionNotesTable from "./tables/transactionNotes";

/**
 * Registry of all application table handles. Import its type when a service or
 * helper needs the full database model.
 *
 * **Gotchas**
 *
 * A value import loads every table module. In handlers, import individual handles
 * from `_generated/tables` instead.
 *
 * @category schemas
 */
const databaseSchema: DatabaseSchema_.DatabaseSchema<{
  readonly commitLog: typeof commitLogTable;
  readonly httpVectors: typeof httpVectorsTable;
  readonly pagedItems: typeof pagedItemsTable;
  readonly queryStreamNotes: typeof queryStreamNotesTable;
  readonly receipts: typeof receiptsTable;
  readonly transactionNotes: typeof transactionNotesTable;
}> = DatabaseSchema_.make({
  commitLog: commitLogTable,
  httpVectors: httpVectorsTable,
  pagedItems: pagedItemsTable,
  queryStreamNotes: queryStreamNotesTable,
  receipts: receiptsTable,
  transactionNotes: transactionNotesTable,
});

export default databaseSchema;
