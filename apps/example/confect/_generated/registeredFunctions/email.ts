import { RegisteredNodeFunction } from "@confect/server/node";
import type groupSpec from "../../email.spec";
import groupLayer from "../../email.impl";

export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer);
