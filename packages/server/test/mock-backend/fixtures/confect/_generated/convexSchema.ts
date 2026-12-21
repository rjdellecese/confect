import { defineSchema } from "convex/server";
import * as Table from "@confect/server/Table";
import table0 from "./tables/commitLog";
import table1 from "./tables/events";
import table2 from "./tables/notes";
import table3 from "./tables/parcels";
import table4 from "./tables/tags";
import table5 from "./tables/users";

/** Convex validators and indexes for deployment and backend tests. Import individual table handles in handlers. */
export default defineSchema({
  commitLog: Table.tableDefinition(table0),
  events: Table.tableDefinition(table1),
  notes: Table.tableDefinition(table2),
  parcels: Table.tableDefinition(table3),
  tags: Table.tableDefinition(table4),
  users: Table.tableDefinition(table5),
});
