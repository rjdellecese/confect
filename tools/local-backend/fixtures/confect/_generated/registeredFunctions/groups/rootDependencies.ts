import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/rootDependencies.spec";
import groupLayer from "../../../groups/rootDependencies.impl";
import tableNames from "../../tableNames";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { query, all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["greet"]: RegisteredConvexFunction.register({ ...definitions["greet"], handler: forward(definitions["greet"].handler) }),
  ["ask"]: RegisteredConvexFunction.register({ ...definitions["ask"], handler: forward(definitions["ask"].handler) }),
  ["greetAgain"]: RegisteredConvexFunction.register({ ...definitions["greetAgain"], handler: forward(definitions["greetAgain"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
