import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "./_generated/id";

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicMutation({
      name: "append",
      args: () => ({ caseId: Schema.String, amount: Schema.FiniteFromString }),
      returns: () => Id("entries"),
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "list",
      args: () => ({ caseId: Schema.String }),
      returns: () => Schema.Array(Schema.FiniteFromString),
    }),
  );
