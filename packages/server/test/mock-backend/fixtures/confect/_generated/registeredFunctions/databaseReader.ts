import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../databaseReader.spec";
import groupLayer from "../../databaseReader.impl";
import tableNames from "../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["getNote"]: RegisteredConvexFunction.register({ ...definitions["getNote"], handler: forward(definitions["getNote"].handler) }),
  ["listNotes"]: RegisteredConvexFunction.register({ ...definitions["listNotes"], handler: forward(definitions["listNotes"].handler) }),
  ["paginateNotes"]: RegisteredConvexFunction.register({ ...definitions["paginateNotes"], handler: forward(definitions["paginateNotes"].handler) }),
  ["paginateNotesWithFilter"]: RegisteredConvexFunction.register({ ...definitions["paginateNotesWithFilter"], handler: forward(definitions["paginateNotesWithFilter"].handler) }),
  ["paginateNotesOrFail"]: RegisteredConvexFunction.register({ ...definitions["paginateNotesOrFail"], handler: forward(definitions["paginateNotesOrFail"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
