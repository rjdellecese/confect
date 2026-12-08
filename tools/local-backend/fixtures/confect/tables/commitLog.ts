import { CommitTimestamp, Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    caseId: Schema.String,
    label: Schema.String,
    committedAt: CommitTimestamp.CommitTimestamp,
  }),
).index("by_caseId_and_committedAt", ["caseId", "committedAt"]);
