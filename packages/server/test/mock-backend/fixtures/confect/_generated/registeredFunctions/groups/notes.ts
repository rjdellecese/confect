import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/notes.spec";
import groupLayer from "../../../groups/notes.impl";
import tableNames from "../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["insert"]: RegisteredConvexFunction.register({ ...definitions["insert"], handler: forward(definitions["insert"].handler) }),
  ["list"]: RegisteredConvexFunction.register({ ...definitions["list"], handler: forward(definitions["list"].handler) }),
  ["delete_"]: RegisteredConvexFunction.register({ ...definitions["delete_"], handler: forward(definitions["delete_"].handler) }),
  ["getFirst"]: RegisteredConvexFunction.register({ ...definitions["getFirst"], handler: forward(definitions["getFirst"].handler) }),
  ["internalGetFirst"]: RegisteredConvexFunction.register({ ...definitions["internalGetFirst"], handler: forward(definitions["internalGetFirst"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
