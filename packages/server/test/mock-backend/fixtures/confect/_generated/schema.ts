import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import table0 from "./tables/commitLog";
import table1 from "./tables/events";
import table2 from "./tables/notes";
import table3 from "./tables/parcels";
import table4 from "./tables/tags";
import table5 from "./tables/users";

/** All table handles. Import as a type, or import an individual handle at runtime. */
const schema: DatabaseSchema.DatabaseSchema<{
  readonly commitLog: typeof table0;
  readonly events: typeof table1;
  readonly notes: typeof table2;
  readonly parcels: typeof table3;
  readonly tags: typeof table4;
  readonly users: typeof table5;
}> = DatabaseSchema.make({
  commitLog: table0,
  events: table1,
  notes: table2,
  parcels: table3,
  tags: table4,
  users: table5,
});
export default schema;
