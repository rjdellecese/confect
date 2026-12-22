import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/authentication.spec";
import groupLayer from "../../../groups/authentication.impl";
import tableNames from "../../tableNames";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["sign"]: RegisteredConvexFunction.register({ ...definitions["sign"], handler: forward(definitions["sign"].handler) }),
  ["signInMiddleware"]: RegisteredConvexFunction.register({ ...definitions["signInMiddleware"], handler: forward(definitions["signInMiddleware"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
