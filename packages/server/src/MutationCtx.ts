import type { GenericDataModel, GenericMutationCtx } from "convex/server";
import * as Context from "effect/Context";
import type * as DatabaseSchema from "./DatabaseSchema";
import type { FromDatabaseSchema, ToConvexDataModel } from "./DataModel";
import type * as ComponentDatabase from "./internal/ComponentDatabase";

/**
 * Annotates the generated `MutationCtx` tag. For an Effect requirement, import
 * the type `MutationCtx` from `confect/_generated/services` instead of naming
 * this tag type.
 *
 * @internal
 */
export type MutationCtxTag<DataModel extends GenericDataModel> =
  Context.Service<GenericMutationCtx<DataModel>, GenericMutationCtx<DataModel>>;

/**
 * Constructs the schema-specific tag for generated services. Import
 * `MutationCtx` from `confect/_generated/services` and yield it rather than
 * calling this factory.
 *
 * @internal
 */
export const MutationCtx = <
  DataModel extends GenericDataModel,
>(): MutationCtxTag<DataModel> =>
  Context.Service<GenericMutationCtx<DataModel>>("@confect/server/MutationCtx");

/**
 * Native Convex context obtained by yielding the generated `MutationCtx` tag
 * inside a mutation.
 *
 * **When to use**
 *
 * Use with code that expects a Convex mutation context. Its database methods
 * work with encoded documents and native promises rather than Confect's decoded
 * values and Effects.
 *
 * @category Services
 */
export type MutationCtx<DataModel extends GenericDataModel> =
  GenericMutationCtx<DataModel>;

/**
 * Identifies the generated component `MutationCtx` without accepting an app
 * context.
 *
 * @internal
 */
export interface ComponentMutationCtx<
  Schema extends DatabaseSchema.AnyWithProps,
> {
  readonly "~@confect/server/ComponentMutationCtx": Schema;
}

/**
 * Annotates the generated component `MutationCtx` tag.
 *
 * @internal
 */
export type ComponentMutationCtxTag<
  Schema extends DatabaseSchema.AnyWithProps,
> = Context.Service<
  ComponentMutationCtx<Schema>,
  Omit<
    GenericMutationCtx<ToConvexDataModel<FromDatabaseSchema<Schema>>>,
    "auth" | "db"
  > & { db: ComponentDatabase.Writer<Schema> }
>;

/**
 * Creates the component's `MutationCtx` tag for `confect/_generated/services`.
 *
 * @internal
 */
export const ComponentMutationCtx = <
  Schema extends DatabaseSchema.AnyWithProps,
>(): ComponentMutationCtxTag<Schema> =>
  Context.Service("@confect/server/ComponentMutationCtx");
