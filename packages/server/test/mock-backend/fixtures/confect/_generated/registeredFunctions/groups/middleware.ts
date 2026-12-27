import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/middleware.spec";
import groupLayer from "../../../groups/middleware.impl";
import tableNames from "../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["viewerName"]: RegisteredConvexFunction.register({ ...definitions["viewerName"], handler: forward(definitions["viewerName"].handler) }),
  ["viewerNameMutation"]: RegisteredConvexFunction.register({ ...definitions["viewerNameMutation"], handler: forward(definitions["viewerNameMutation"].handler) }),
  ["viewerNameAction"]: RegisteredConvexFunction.register({ ...definitions["viewerNameAction"], handler: forward(definitions["viewerNameAction"].handler) }),
  ["firstNoteForViewer"]: RegisteredConvexFunction.register({ ...definitions["firstNoteForViewer"], handler: forward(definitions["firstNoteForViewer"].handler) }),
  ["shoutName"]: RegisteredConvexFunction.register({ ...definitions["shoutName"], handler: forward(definitions["shoutName"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
