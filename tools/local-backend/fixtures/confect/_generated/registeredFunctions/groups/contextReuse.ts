import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/contextReuse.spec";
import groupLayer from "../../../groups/contextReuse.impl";
import tableNames from "../../tableNames";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { query, all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["read"]: RegisteredConvexFunction.register({ ...definitions["read"], handler: forward(definitions["read"].handler) }),
  ["write"]: RegisteredConvexFunction.register({ ...definitions["write"], handler: forward(definitions["write"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
