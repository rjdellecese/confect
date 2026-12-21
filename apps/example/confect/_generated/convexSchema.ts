import { defineSchema } from "convex/server";
import * as Table from "@confect/server/Table";
import table0 from "./tables/notes";
import table1 from "./tables/tags";
import table2 from "./tables/users";

/** Convex validators and indexes for deployment and backend tests. Import individual table handles in handlers. */
export default defineSchema({
  notes: Table.tableDefinition(table0),
  tags: Table.tableDefinition(table1),
  users: Table.tableDefinition(table2),
});
