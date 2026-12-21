import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/cacheStubbed.spec";
import groupLayer from "../../../groups/cacheStubbed.impl";
import tableNames from "../../tableNames";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(tableNames, groupLayer, { query, all });

const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);

export default {
  ["confectWithSnapshot"]: RegisteredConvexFunction.register({ ...definitions["confectWithSnapshot"], handler: forward(definitions["confectWithSnapshot"].handler) }),
  ["confectNoTime"]: RegisteredConvexFunction.register({ ...definitions["confectNoTime"], handler: forward(definitions["confectNoTime"].handler) }),
  ["confectWithClock"]: RegisteredConvexFunction.register({ ...definitions["confectWithClock"], handler: forward(definitions["confectWithClock"].handler) }),
  ["confectWithRawDateNow"]: RegisteredConvexFunction.register({ ...definitions["confectWithRawDateNow"], handler: forward(definitions["confectWithRawDateNow"].handler) }),
  ["confectWithSpan"]: RegisteredConvexFunction.register({ ...definitions["confectWithSpan"], handler: forward(definitions["confectWithSpan"].handler) }),
  ["confectWithLog"]: RegisteredConvexFunction.register({ ...definitions["confectWithLog"], handler: forward(definitions["confectWithLog"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
