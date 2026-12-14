import { Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    caseId: Schema.String,
    amount: Schema.FiniteFromString,
  }),
).index("by_caseId", ["caseId"]);
