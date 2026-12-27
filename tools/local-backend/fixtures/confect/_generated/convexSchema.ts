import { defineSchema } from "convex/server";
import * as Table from "@confect/server/Table";
import table0 from "./tables/commitLog";
import table1 from "./tables/httpVectors";
import table2 from "./tables/pagedItems";
import table3 from "./tables/queryStreamNotes";
import table4 from "./tables/transactionNotes";

/** Convex validators and indexes for deployment and backend tests. Import individual table handles in handlers. */
export default defineSchema({
  commitLog: Table.tableDefinition(table0),
  httpVectors: Table.tableDefinition(table1),
  pagedItems: Table.tableDefinition(table2),
  queryStreamNotes: Table.tableDefinition(table3),
  transactionNotes: Table.tableDefinition(table4),
});
