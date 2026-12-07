import { FunctionSpec, GroupSpec } from "@confect/core";
import { greeting } from "./groups/rootDependencies.spec";

export default GroupSpec.makeNode()
  .addFunction(FunctionSpec.publicNodeAction({ name: "greet", ...greeting }))
  .addFunction(
    FunctionSpec.publicNodeAction({ name: "greetFromPlatform", ...greeting }),
  );
