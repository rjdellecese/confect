import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../viewer.spec";
import groupLayer from "../../viewer.impl";
import tableNames from "../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["whoAmI"]: RegisteredConvexFunction.register({ ...definitions["whoAmI"], handler: forward(definitions["whoAmI"].handler) }),
  ["postNote"]: RegisteredConvexFunction.register({ ...definitions["postNote"], handler: forward(definitions["postNote"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
