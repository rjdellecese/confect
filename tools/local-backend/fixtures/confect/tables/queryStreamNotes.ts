import { Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    caseId: Schema.String,
    label: Schema.String,
    constructor: Schema.optionalKey(Schema.Finite),
  }),
).index("by_caseId_and_constructor", ["caseId", "constructor"]);
