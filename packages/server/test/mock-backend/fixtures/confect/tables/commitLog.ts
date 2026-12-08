import { CommitTs, Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    label: Schema.String,
    committedAt: CommitTs.CommitTs,
  }),
).index("by_committedAt", ["committedAt"]);
