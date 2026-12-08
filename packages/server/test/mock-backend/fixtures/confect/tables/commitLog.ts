import { CommitTimestamp, Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    label: Schema.String,
    committedAt: CommitTimestamp.CommitTimestamp,
  }),
).index("by_committedAt", ["committedAt"]);
