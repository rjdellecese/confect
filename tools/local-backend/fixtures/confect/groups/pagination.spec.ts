import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

const ranks = {
  caseId: Schema.String,
  ranks: Schema.Array(Schema.Finite),
};

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicPaginatedQuery({
      name: "list",
      args: () => ({ caseId: Schema.String }),
      item: () => Schema.Finite,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "seed",
      args: () => ranks,
      returns: () => Schema.Null,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "insert",
      args: () => ranks,
      returns: () => Schema.Null,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "remove",
      args: () => ranks,
      returns: () => Schema.Null,
    }),
  );
