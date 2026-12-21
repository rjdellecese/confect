import { RegisteredNodeFunction } from "@confect/server/node";
import type groupSpec from "../../metadataNode.spec";
import groupLayer from "../../metadataNode.impl";
import nodeAction from "../../dependencies.nodeAction";
import all from "../../dependencies";

export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer, { nodeAction, all });
