import { Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    caseId: Schema.String,
    rank: Schema.Finite,
  }),
).index("by_caseId_rank", ["caseId", "rank"]);
