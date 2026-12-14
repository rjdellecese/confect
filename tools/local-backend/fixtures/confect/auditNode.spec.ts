import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export default GroupSpec.makeNode().addFunction(
  FunctionSpec.publicNodeAction({
    name: "double",
    args: () => ({ input: Schema.Finite }),
    returns: () =>
      Schema.Struct({ raw: Schema.String, decoded: Schema.Finite }),
  }),
);
