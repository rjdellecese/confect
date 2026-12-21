import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../../groups/random/stats.spec";
import groupLayer from "../../../../groups/random/stats.impl";
import tableNames from "../../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["count"]: RegisteredConvexFunction.register({ ...definitions["count"], handler: forward(definitions["count"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
