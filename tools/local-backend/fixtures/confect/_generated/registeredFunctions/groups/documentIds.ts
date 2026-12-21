import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/documentIds.spec";
import groupLayer from "../../../groups/documentIds.impl";
import tableNames from "../../tableNames";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { query, all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["nativeSampleId"]: RegisteredConvexFunction.register({ ...definitions["nativeSampleId"], handler: forward(definitions["nativeSampleId"].handler) }),
  ["inspect"]: RegisteredConvexFunction.register({ ...definitions["inspect"], handler: forward(definitions["inspect"].handler) }),
  ["inspectFromMutation"]: RegisteredConvexFunction.register({ ...definitions["inspectFromMutation"], handler: forward(definitions["inspectFromMutation"].handler) }),
  ["createAndDelete"]: RegisteredConvexFunction.register({ ...definitions["createAndDelete"], handler: forward(definitions["createAndDelete"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
