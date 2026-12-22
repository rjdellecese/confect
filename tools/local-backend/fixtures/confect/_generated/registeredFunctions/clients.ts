import * as ConvexFunctionDefinitions from "@confect/server/ConvexFunctionDefinitions";
import type * as RegisteredFunctions from "@confect/server/RegisteredFunctions";
import type groupSpec from "../../clients.spec";
import groupLayer from "../../clients.impl";
import query from "../../dependencies.query";
import all from "../../dependencies";

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>([], groupLayer, { query, all });

export default {
  ["echoQuery"]: definitions["echoQuery"].handler,
  ["echoMutation"]: definitions["echoMutation"].handler,
  ["echoAction"]: definitions["echoAction"].handler,
  ["read"]: definitions["read"].handler,
  ["write"]: definitions["write"].handler,
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;
