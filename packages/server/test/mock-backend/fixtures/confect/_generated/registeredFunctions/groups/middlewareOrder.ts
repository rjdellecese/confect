import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/middlewareOrder.spec";
import groupLayer from "../../../groups/middlewareOrder.impl";
import tableNames from "../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["record"]: RegisteredConvexFunction.register({ ...definitions["record"], handler: forward(definitions["record"].handler) }),
  ["recordPlain"]: RegisteredConvexFunction.register({ ...definitions["recordPlain"], handler: forward(definitions["recordPlain"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
