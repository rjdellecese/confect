import * as Schema from "effect/Schema";

/**
 * @internal
 */
export const ResourceName = Schema.String.pipe(
  Schema.brand("@confect/alchemy/ResourceName"),
);

/**
 * @internal
 */
export type ResourceName = typeof ResourceName.Type;
