import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../workpool.spec";
import groupLayer from "../../workpool.impl";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>([], groupLayer);

export default {
  ["enqueue"]: definitions["enqueue"].handler,
  ["status"]: definitions["status"].handler,
  ["backgroundWork"]: definitions["backgroundWork"].handler,
  ["onComplete"]: definitions["onComplete"].handler,
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
