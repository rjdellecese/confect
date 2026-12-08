import { FunctionSpec, GroupSpec } from "@confect/core";
import { settings } from "./groups/bound.spec";

export default GroupSpec.makeNode().addFunction(
  FunctionSpec.publicNodeAction({ name: "inNodeAction", ...settings }),
);
