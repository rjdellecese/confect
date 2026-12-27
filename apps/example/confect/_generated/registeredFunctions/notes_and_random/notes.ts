import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../notes_and_random/notes.spec";
import groupLayer from "../../../notes_and_random/notes.impl";
import tableNames from "../../tableNames";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer);

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["insert"]: RegisteredConvexFunction.register({ ...definitions["insert"], handler: forward(definitions["insert"].handler) }),
  ["list"]: RegisteredConvexFunction.register({ ...definitions["list"], handler: forward(definitions["list"].handler) }),
  ["delete_"]: RegisteredConvexFunction.register({ ...definitions["delete_"], handler: forward(definitions["delete_"].handler) }),
  ["listPaginated"]: RegisteredConvexFunction.register({ ...definitions["listPaginated"], handler: forward(definitions["listPaginated"].handler) }),
  ["insertAuthored"]: RegisteredConvexFunction.register({ ...definitions["insertAuthored"], handler: forward(definitions["insertAuthored"].handler) }),
  ["feed"]: RegisteredConvexFunction.register({ ...definitions["feed"], handler: forward(definitions["feed"].handler) }),
  ["getOrFail"]: RegisteredConvexFunction.register({ ...definitions["getOrFail"], handler: forward(definitions["getOrFail"].handler) }),
  ["getFirst"]: RegisteredConvexFunction.register({ ...definitions["getFirst"], handler: forward(definitions["getFirst"].handler) }),
  ["internalGetFirst"]: RegisteredConvexFunction.register({ ...definitions["internalGetFirst"], handler: forward(definitions["internalGetFirst"].handler) }),
  ["clearAll"]: RegisteredConvexFunction.register({ ...definitions["clearAll"], handler: forward(definitions["clearAll"].handler) }),
  ["insertDefault"]: RegisteredConvexFunction.register({ ...definitions["insertDefault"], handler: forward(definitions["insertDefault"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
