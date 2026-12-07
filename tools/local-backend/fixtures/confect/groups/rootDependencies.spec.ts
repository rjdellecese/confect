import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export const greeting = {
  args: () => ({ name: Schema.String }),
  returns: () => Schema.String,
};

export default GroupSpec.make()
  .addFunction(FunctionSpec.publicQuery({ name: "greet", ...greeting }))
  .addFunction(FunctionSpec.publicQuery({ name: "ask", ...greeting }))
  .addFunction(
    FunctionSpec.publicMutation({ name: "greetAgain", ...greeting }),
  );
