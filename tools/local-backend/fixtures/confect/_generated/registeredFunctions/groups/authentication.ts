import { ConvexFunctionDefinitions, RegisteredConvexFunction, type RegisteredFunctions } from "@confect/server";
import tableNames from "../../tableNames";
import groupLayer from "../../../groups/authentication.impl";
import rootDependencies from "../../../dependencies";

const forward = <Ctx, Args, Returns>(handler: (ctx: Ctx, args: Args) => Promise<Returns>) => (ctx: Ctx, args: Args) => handler(ctx, args);

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof import("../../../groups/authentication.spec")["default"]>(tableNames, groupLayer, { shared: rootDependencies });

/**
 * Registration tree consumed by the generated Convex entry point. Implement
 * handlers with `FunctionImpl.make` from `confect/_generated/server`. To invoke
 * a function, pass a leaf from `confect/_generated/refs` to a client or runner
 * rather than importing this tree.
 *
 * @internal
 */
export default {
["sign"]: RegisteredConvexFunction.register({ ...definitions["sign"], handler: forward(definitions["sign"].handler) }),
["signInMiddleware"]: RegisteredConvexFunction.register({ ...definitions["signInMiddleware"], handler: forward(definitions["signInMiddleware"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof import("../../../groups/authentication.spec")["default"]>;
