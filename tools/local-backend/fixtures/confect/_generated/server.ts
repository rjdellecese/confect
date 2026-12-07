import * as FunctionImpl_ from "@confect/server/FunctionImpl";
import * as GroupImpl_ from "@confect/server/GroupImpl";
import * as MiddlewareImpl_ from "@confect/server/MiddlewareImpl";
import type rootDependencies from "../dependencies";
import type queryDependencies from "../dependencies.query";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type schema from "./schema";

/**
 * Builders for a group's implementation layer. Start with
 * `GroupImpl.make(groupSpec)`, provide the function and middleware layers, then
 * call `GroupImpl.finalize` to check completeness. A group may leave unprovided
 * the services of the root dependencies: the default export of
 * `confect/dependencies.ts`, and those every function in the group gets from
 * `confect/dependencies.query.ts` or `confect/dependencies.nodeAction.ts`.
 *
 * @category constructors
 */
export const GroupImpl = GroupImpl_.builder<typeof rootDependencies, { readonly query: typeof queryDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();
/**
 * Builder for a function implementation layer. Pass the group spec, function name,
 * and handler to `FunctionImpl.make`. The handler receives decoded arguments and
 * services typed to this application's database. It may also use the services
 * of the root dependencies for its own function type, the default export of
 * `confect/dependencies.query.ts` or `confect/dependencies.nodeAction.ts`.
 *
 * @category constructors
 */
export const FunctionImpl = FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();
/**
 * Builders for middleware implementation layers typed to this application's
 * database. Use `make` to share an implementation, `makeByFunctionType` for
 * distinct handlers, or `provides` to supply the service declared by the
 * middleware spec.
 *
 * @category constructors
 */
export const MiddlewareImpl = MiddlewareImpl_.builder<typeof schema>();
