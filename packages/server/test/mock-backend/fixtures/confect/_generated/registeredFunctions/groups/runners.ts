import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/runners.spec";
import groupLayer from "../../../groups/runners.impl";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>([], groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["insertNoteViaRunner"]: RegisteredConvexFunction.register({ ...definitions["insertNoteViaRunner"], handler: forward(definitions["insertNoteViaRunner"].handler) }),
  ["getNumberViaRunner"]: RegisteredConvexFunction.register({ ...definitions["getNumberViaRunner"], handler: forward(definitions["getNumberViaRunner"].handler) }),
  ["countNotesViaRunner"]: RegisteredConvexFunction.register({ ...definitions["countNotesViaRunner"], handler: forward(definitions["countNotesViaRunner"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
