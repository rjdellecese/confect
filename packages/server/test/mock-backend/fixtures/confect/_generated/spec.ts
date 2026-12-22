import * as Spec from "@confect/core/Spec";
import * as GroupSpec from "@confect/core/GroupSpec";
import group0 from "../databaseReader.spec";
import group1 from "../groups/aliasImporter.spec";
import group2 from "../groups/cjsImporter.spec";
import group3 from "../groups/commitTimestamps.spec";
import group4 from "../groups/middleware.spec";
import group5 from "../groups/middlewareHelpers.spec";
import group6 from "../groups/middlewareOptions.spec";
import group7 from "../groups/middlewareOrder.spec";
import group8 from "../groups/notes.spec";
import group9 from "../groups/random.spec";
import group10 from "../groups/random/stats.spec";
import group11 from "../groups/runners.spec";
import group12 from "../groups/scheduling.spec";
import group13 from "../groups/typedErrors.spec";
import group14 from "../typedErrorsNode.spec";

/** The complete application contract without implementations or eager codecs. */
const spec = Spec.fromGroups({
  ["databaseReader"]: group0,
  ["groups"]: GroupSpec.addGroupsAt(GroupSpec.make(), {
  ["aliasImporter"]: group1,
  ["cjsImporter"]: group2,
  ["commitTimestamps"]: group3,
  ["middleware"]: group4,
  ["middlewareHelpers"]: group5,
  ["middlewareOptions"]: group6,
  ["middlewareOrder"]: group7,
  ["notes"]: group8,
  ["random"]: GroupSpec.addGroupsAt(group9, {
  ["stats"]: group10,
}),
  ["runners"]: group11,
  ["scheduling"]: group12,
  ["typedErrors"]: group13,
}),
  ["typedErrorsNode"]: group14,
}) as Spec.Spec<{
  readonly databaseReader: GroupSpec.NamedAt<typeof group0, "databaseReader">;
  readonly groups: GroupSpec.NamedAt<GroupSpec.GroupSpec<"Convex", "groups", never, GroupSpec.NamedAt<typeof group1, "aliasImporter"> | GroupSpec.NamedAt<typeof group2, "cjsImporter"> | GroupSpec.NamedAt<typeof group3, "commitTimestamps"> | GroupSpec.NamedAt<typeof group4, "middleware"> | GroupSpec.NamedAt<typeof group5, "middlewareHelpers"> | GroupSpec.NamedAt<typeof group6, "middlewareOptions"> | GroupSpec.NamedAt<typeof group7, "middlewareOrder"> | GroupSpec.NamedAt<typeof group8, "notes"> | GroupSpec.NamedAt<GroupSpec.AddGroups<typeof group9, GroupSpec.NamedAt<typeof group10, "stats">>, "random"> | GroupSpec.NamedAt<typeof group11, "runners"> | GroupSpec.NamedAt<typeof group12, "scheduling"> | GroupSpec.NamedAt<typeof group13, "typedErrors">>, "groups">;
  readonly typedErrorsNode: GroupSpec.NamedAt<typeof group14, "typedErrorsNode">;
}>;
export default spec;
