import { RegisteredNodeFunction } from "@confect/server/node";
import type groupSpec from "../../typedErrorsNode.spec";
import groupLayer from "../../typedErrorsNode.impl";

export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer);
