import * as Spec from "@confect/core/Spec";
import * as GroupSpec from "@confect/core/GroupSpec";
import group0 from "../email.spec";
import group1 from "../env.spec";
import group2 from "../notes_and_random/notes.spec";
import group3 from "../notes_and_random/random.spec";
import group4 from "../users.spec";
import group5 from "../viewer.spec";
import group6 from "../workpool.spec";

/** The complete application contract without implementations or eager codecs. */
const spec = Spec.fromGroups({
  ["email"]: group0,
  ["env"]: group1,
  ["notes_and_random"]: GroupSpec.addGroupsAt(GroupSpec.make(), {
  ["notes"]: group2,
  ["random"]: group3,
}),
  ["users"]: group4,
  ["viewer"]: group5,
  ["workpool"]: group6,
}) as Spec.Spec<{
  readonly email: GroupSpec.NamedAt<typeof group0, "email">;
  readonly env: GroupSpec.NamedAt<typeof group1, "env">;
  readonly notes_and_random: GroupSpec.NamedAt<GroupSpec.GroupSpec<"Convex", "notes_and_random", never, GroupSpec.NamedAt<typeof group2, "notes"> | GroupSpec.NamedAt<typeof group3, "random">>, "notes_and_random">;
  readonly users: GroupSpec.NamedAt<typeof group4, "users">;
  readonly viewer: GroupSpec.NamedAt<typeof group5, "viewer">;
  readonly workpool: GroupSpec.NamedAt<typeof group6, "workpool">;
}>;
export default spec;
