import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../../groups/cacheControl.spec";
import groupLayer from "../../../groups/cacheControl.impl";
import query from "../../../dependencies.query";
import all from "../../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>([], groupLayer, { query, all });

export default {
  ["control"]: definitions["control"].handler,
  ["snapshot"]: definitions["snapshot"].handler,
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
