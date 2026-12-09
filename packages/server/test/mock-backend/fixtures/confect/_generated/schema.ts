import { DatabaseSchema as DatabaseSchema_ } from "@confect/server";

import commitLogTable from "./tables/commitLog";
import eventsTable from "./tables/events";
import notesTable from "./tables/notes";
import parcelsTable from "./tables/parcels";
import tagsTable from "./tables/tags";
import usersTable from "./tables/users";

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
  readonly events: typeof eventsTable;
  readonly notes: typeof notesTable;
  readonly parcels: typeof parcelsTable;
  readonly tags: typeof tagsTable;
  readonly users: typeof usersTable;
}> = DatabaseSchema_.make({
  commitLog: commitLogTable,
  events: eventsTable,
  notes: notesTable,
  parcels: parcelsTable,
  tags: tagsTable,
  users: usersTable,
});

export default databaseSchema;
