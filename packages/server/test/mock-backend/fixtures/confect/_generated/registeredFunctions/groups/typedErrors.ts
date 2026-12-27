import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/typedErrors.spec";
import groupLayer from "../../../groups/typedErrors.impl";
import tableNames from "../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["getNoteOrFail"]: RegisteredConvexFunction.register({ ...definitions["getNoteOrFail"], handler: forward(definitions["getNoteOrFail"].handler) }),
  ["deleteNoteOrFail"]: RegisteredConvexFunction.register({ ...definitions["deleteNoteOrFail"], handler: forward(definitions["deleteNoteOrFail"].handler) }),
  ["failingAction"]: RegisteredConvexFunction.register({ ...definitions["failingAction"], handler: forward(definitions["failingAction"].handler) }),
  ["insertThenFail"]: RegisteredConvexFunction.register({ ...definitions["insertThenFail"], handler: forward(definitions["insertThenFail"].handler) }),
  ["tryGetNote"]: RegisteredConvexFunction.register({ ...definitions["tryGetNote"], handler: forward(definitions["tryGetNote"].handler) }),
  ["tryDeleteNote"]: RegisteredConvexFunction.register({ ...definitions["tryDeleteNote"], handler: forward(definitions["tryDeleteNote"].handler) }),
  ["tryFailingAction"]: RegisteredConvexFunction.register({ ...definitions["tryFailingAction"], handler: forward(definitions["tryFailingAction"].handler) }),
  ["internalGetNoteOrFail"]: RegisteredConvexFunction.register({ ...definitions["internalGetNoteOrFail"], handler: forward(definitions["internalGetNoteOrFail"].handler) }),
  ["tryInternalGetNote"]: RegisteredConvexFunction.register({ ...definitions["tryInternalGetNote"], handler: forward(definitions["tryInternalGetNote"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
