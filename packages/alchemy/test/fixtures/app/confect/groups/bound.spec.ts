import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export const settings = {
  args: () => ({}),
  returns: () =>
    Schema.Struct({
      greeting: Schema.String,
      token: Schema.String,
      region: Schema.String,
    }),
};

export default GroupSpec.make()
  .addFunction(FunctionSpec.publicQuery({ name: "inQuery", ...settings }))
  .addFunction(FunctionSpec.publicMutation({ name: "inMutation", ...settings }))
  .addFunction(FunctionSpec.publicAction({ name: "inAction", ...settings }));
