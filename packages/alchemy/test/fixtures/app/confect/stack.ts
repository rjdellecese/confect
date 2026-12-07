import * as Functions from "@confect/alchemy/Functions";
import { settings } from "./Settings";

/**
 * The functions of the stack that deploys this application. Function code names
 * its type alone, so the stack stays out of the functions' bundles.
 */
export const AppFunctions = Functions.make(settings);
