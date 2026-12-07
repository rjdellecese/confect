import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export default GroupSpec.make().addFunction(
  FunctionSpec.publicQuery({
    name: "read",
    args: () => ({ name: Schema.String }),
    returns: () => Schema.NullOr(Schema.String),
  }),
);
