import { CommitTs, FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "../_generated/id";
import commitLogTable from "../_generated/tables/commitLog";

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.internalMutation({
      name: "stamp",
      args: () => ({ label: Schema.String, at: CommitTs.CommitTs }),
      returns: () => CommitTs.CommitTs,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "record",
      args: () => ({ label: Schema.String }),
      returns: () =>
        Schema.Struct({
          id: Id("commitLog"),
          committedAt: CommitTs.CommitTs,
          nested: CommitTs.CommitTs,
          pendingWhileRunning: Schema.Boolean,
        }),
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "list",
      returns: () => Schema.Array(commitLogTable.Doc),
    }),
  );
