import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import table0 from "./tables/notes";
import table1 from "./tables/tags";
import table2 from "./tables/users";

/** All table handles. Import as a type, or import an individual handle at runtime. */
const schema: DatabaseSchema.DatabaseSchema<{
  readonly notes: typeof table0;
  readonly tags: typeof table1;
  readonly users: typeof table2;
}> = DatabaseSchema.make({
  notes: table0,
  tags: table1,
  users: table2,
});
export default schema;
