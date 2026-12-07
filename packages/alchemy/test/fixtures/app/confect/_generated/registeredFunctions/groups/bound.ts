import { ConvexFunctionDefinitions, RegisteredConvexFunction, type RegisteredFunctions } from "@confect/server";
import tableNames from "../../tableNames";
import groupLayer from "../../../groups/bound.impl";
import rootDependencies from "../../../dependencies";

const forward = <Ctx, Args, Returns>(handler: (ctx: Ctx, args: Args) => Promise<Returns>) => (ctx: Ctx, args: Args) => handler(ctx, args);

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof import("../../../groups/bound.spec")["default"]>(tableNames, groupLayer, { all: rootDependencies });

/**
 * Registration tree consumed by the generated Convex entry point. Implement
 * handlers with `FunctionImpl.make` from `confect/_generated/server`. To invoke
 * a function, pass a leaf from `confect/_generated/refs` to a client or runner
 * rather than importing this tree.
 *
 * @internal
 */
export default {
["inQuery"]: RegisteredConvexFunction.register({ ...definitions["inQuery"], handler: forward(definitions["inQuery"].handler) }),
["inMutation"]: RegisteredConvexFunction.register({ ...definitions["inMutation"], handler: forward(definitions["inMutation"].handler) }),
["inAction"]: RegisteredConvexFunction.register({ ...definitions["inAction"], handler: forward(definitions["inAction"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof import("../../../groups/bound.spec")["default"]>;
