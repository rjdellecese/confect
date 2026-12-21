import * as FunctionBuilder from "@confect/server/FunctionImpl";
import * as MiddlewareBuilder from "@confect/server/MiddlewareImpl";
import type schema from "./schema";
import * as GroupBuilder from "@confect/server/GroupImpl";
import type globalDependencies from "../dependencies";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type queryDependencies from "../dependencies.query";
/** Builds and finalizes a group with its shared root services. */
export const GroupImpl = GroupBuilder.builder<typeof globalDependencies, { readonly nodeAction: typeof nodeActionDependencies; readonly query: typeof queryDependencies; }>();
/** Builds function layers with services for their function type. */
export const FunctionImpl = FunctionBuilder.builder<typeof schema, { readonly nodeAction: typeof nodeActionDependencies; readonly query: typeof queryDependencies; }>();
/** Builds middleware layers for this database. */
export const MiddlewareImpl = MiddlewareBuilder.builder<typeof schema>();
