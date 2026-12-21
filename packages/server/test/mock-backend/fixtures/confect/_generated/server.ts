import * as FunctionBuilder from "@confect/server/FunctionImpl";
import * as MiddlewareBuilder from "@confect/server/MiddlewareImpl";
import type schema from "./schema";
export * as GroupImpl from "@confect/server/GroupImpl";
/** Builds function layers with services for their function type. */
export const FunctionImpl = FunctionBuilder.builder<typeof schema>();
/** Builds middleware layers for this database. */
export const MiddlewareImpl = MiddlewareBuilder.builder<typeof schema>();
