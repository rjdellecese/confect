import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import queryStreamNotesTable from "../_generated/tables/queryStreamNotes";

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicMutation({
      name: "seed",
      args: () => ({
        caseId: Schema.String,
        notes: Schema.Array(
          Schema.Struct({
            label: Schema.String,
            constructor: Schema.optionalKey(Schema.Finite),
          }),
        ),
      }),
      returns: () => Schema.Null,
    }),
  )
  .addFunction(
    FunctionSpec.publicPaginatedQuery({
      name: "paginateByConstructor",
      args: () => ({ caseId: Schema.String }),
      item: () => queryStreamNotesTable.Doc,
    }),
  );
