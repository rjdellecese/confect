import { ConvexFunctionDefinitions, RegisteredConvexFunction, type RegisteredFunctions } from "@confect/server";
import tableNames from "../../tableNames";
import groupLayer from "../../../groups/queryStream.impl";
import rootDependencies from "../../../dependencies";
import queryDependencies from "../../../dependencies.query";

const forward = <Ctx, Args, Returns>(handler: (ctx: Ctx, args: Args) => Promise<Returns>) => (ctx: Ctx, args: Args) => handler(ctx, args);

const definitions = ConvexFunctionDefinitions.buildForGroup<typeof import("../../../groups/queryStream.spec")["default"]>(tableNames, groupLayer, { all: rootDependencies, query: queryDependencies });

/**
 * Registration tree consumed by the generated Convex entry point. Implement
 * handlers with `FunctionImpl.make` from `confect/_generated/server`. To invoke
 * a function, pass a leaf from `confect/_generated/refs` to a client or runner
 * rather than importing this tree.
 *
 * @internal
 */
export default {
["seed"]: RegisteredConvexFunction.register({ ...definitions["seed"], handler: forward(definitions["seed"].handler) }),
["paginateByConstructor"]: RegisteredConvexFunction.register({ ...definitions["paginateByConstructor"], handler: forward(definitions["paginateByConstructor"].handler) }),
} as RegisteredFunctions.FromGroupSpec<typeof import("../../../groups/queryStream.spec")["default"]>;
