import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import * as Context from "effect/Context";
import type * as DatabaseSchema from "./DatabaseSchema";
import type { FromDatabaseSchema, ToConvexDataModel } from "./DataModel";
import type * as ComponentDatabase from "./internal/ComponentDatabase";

/**
 * Annotates the generated `QueryCtx` tag. For an Effect requirement, import the
 * type `QueryCtx` from `confect/_generated/services` instead of naming this tag
 * type.
 *
 * @internal
 */
export type QueryCtxTag<DataModel extends GenericDataModel> = Context.Service<
  GenericQueryCtx<DataModel>,
  GenericQueryCtx<DataModel>
>;

/**
 * Constructs the schema-specific tag for generated services. Import `QueryCtx`
 * from `confect/_generated/services` and yield it rather than calling this
 * factory.
 *
 * @internal
 */
export const QueryCtx = <
  DataModel extends GenericDataModel,
>(): QueryCtxTag<DataModel> =>
  Context.Service<GenericQueryCtx<DataModel>>("@confect/server/QueryCtx");

/**
 * Native Convex context obtained by yielding the generated `QueryCtx` tag
 * inside a query.
 *
 * **When to use**
 *
 * Use with code that expects a Convex query context. Database reads expose
 * encoded values rather than Confect's decoded documents.
 *
 * @category Services
 */
export type QueryCtx<DataModel extends GenericDataModel> =
  GenericQueryCtx<DataModel>;

/**
 * Identifies the generated component `QueryCtx` without accepting an app
 * context.
 *
 * @internal
 */
export interface ComponentQueryCtx<Schema extends DatabaseSchema.AnyWithProps> {
  readonly "~@confect/server/ComponentQueryCtx": Schema;
}

/**
 * Annotates the generated component `QueryCtx` tag.
 *
 * @internal
 */
export type ComponentQueryCtxTag<Schema extends DatabaseSchema.AnyWithProps> =
  Context.Service<
    ComponentQueryCtx<Schema>,
    Omit<
      GenericQueryCtx<ToConvexDataModel<FromDatabaseSchema<Schema>>>,
      "auth" | "db"
    > & { db: ComponentDatabase.Reader<Schema> }
  >;

/**
 * Creates the component's `QueryCtx` tag for `confect/_generated/services`.
 *
 * @internal
 */
export const ComponentQueryCtx = <
  Schema extends DatabaseSchema.AnyWithProps,
>(): ComponentQueryCtxTag<Schema> =>
  Context.Service("@confect/server/ComponentQueryCtx");
