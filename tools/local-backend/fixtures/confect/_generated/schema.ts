import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import table0 from "./tables/commitLog";
import table1 from "./tables/httpVectors";
import table2 from "./tables/pagedItems";
import table3 from "./tables/queryStreamNotes";
import table4 from "./tables/transactionNotes";

/** All table handles. Import as a type, or import an individual handle at runtime. */
const schema: DatabaseSchema.DatabaseSchema<{
  readonly commitLog: typeof table0;
  readonly httpVectors: typeof table1;
  readonly pagedItems: typeof table2;
  readonly queryStreamNotes: typeof table3;
  readonly transactionNotes: typeof table4;
}> = DatabaseSchema.make({
  commitLog: table0,
  httpVectors: table1,
  pagedItems: table2,
  queryStreamNotes: table3,
  transactionNotes: table4,
});
export default schema;
