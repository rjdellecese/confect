import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/queryStream.spec";
import groupLayer from "../../../groups/queryStream.impl";
import tableNames from "../../tableNames";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { query, all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["seed"]: RegisteredConvexFunction.register({ ...definitions["seed"], handler: forward(definitions["seed"].handler) }),
  ["paginateByConstructor"]: RegisteredConvexFunction.register({ ...definitions["paginateByConstructor"], handler: forward(definitions["paginateByConstructor"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
