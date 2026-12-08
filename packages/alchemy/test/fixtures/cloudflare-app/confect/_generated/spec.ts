import { GroupSpec as GroupSpec_, Spec } from "@confect/core";
import cacheSpec from "../cache.spec";

/**
 * Function contract for the application, assembled from its group specs. Use it
 * to inspect the complete function tree without loading handler implementations
 * or evaluating the functions' schema factories.
 *
 * @category models
 */
const spec: Spec.Spec<{
  readonly cache: GroupSpec_.NamedAt<typeof cacheSpec, "cache">;
}> = Spec.fromGroups({
  ["cache"]: cacheSpec,
}) as typeof spec;

export default spec;
