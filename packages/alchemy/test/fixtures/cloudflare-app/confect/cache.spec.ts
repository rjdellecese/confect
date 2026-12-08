import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export default GroupSpec.makeNode().addFunction(
  FunctionSpec.publicNodeAction({
    name: "roundTrip",
    args: () => ({ key: Schema.String, value: Schema.String }),
    returns: () => Schema.NullOr(Schema.String),
  }),
);
