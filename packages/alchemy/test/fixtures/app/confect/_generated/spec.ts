import { GroupSpec as GroupSpec_, Spec } from "@confect/core";
import boundNodeSpec from "../boundNode.spec";
import groups_boundSpec from "../groups/bound.spec";

/**
 * Function contract for the application, assembled from its group specs. Use it
 * to inspect the complete function tree without loading handler implementations
 * or evaluating the functions' schema factories.
 *
 * @category models
 */
const spec: Spec.Spec<{
  readonly boundNode: GroupSpec_.NamedAt<typeof boundNodeSpec, "boundNode">;
  readonly groups: GroupSpec_.NamedAt<GroupSpec_.GroupSpec<"Convex", "groups", never, GroupSpec_.NamedAt<typeof groups_boundSpec, "bound">>, "groups">;
}> = Spec.fromGroups({
  ["boundNode"]: boundNodeSpec,
  ["groups"]: GroupSpec_.addGroupsAt(GroupSpec_.make(), {
    ["bound"]: groups_boundSpec,
  }),
}) as typeof spec;

export default spec;
