import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/httpVectors.spec";
import groupLayer from "../../../groups/httpVectors.impl";
import tableNames from "../../tableNames";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["seed"]: RegisteredConvexFunction.register({ ...definitions["seed"], handler: forward(definitions["seed"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
