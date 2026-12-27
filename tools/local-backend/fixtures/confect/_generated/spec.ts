import * as Spec from "@confect/core/Spec";
import * as GroupSpec from "@confect/core/GroupSpec";
import group0 from "../clients.spec";
import group1 from "../groups/authentication.spec";
import group2 from "../groups/cacheControl.spec";
import group3 from "../groups/cacheStubbed.spec";
import group4 from "../groups/contextReuse.spec";
import group5 from "../groups/documentIds.spec";
import group6 from "../groups/environment.spec";
import group7 from "../groups/httpVectors.spec";
import group8 from "../groups/metadata.spec";
import group9 from "../groups/pagination.spec";
import group10 from "../groups/queryStream.spec";
import group11 from "../groups/rootDependencies.spec";
import group12 from "../groups/scheduling.spec";
import group13 from "../groups/storage.spec";
import group14 from "../groups/transactions.spec";
import group15 from "../metadataNode.spec";
import group16 from "../rootDependenciesNode.spec";

/** The complete application contract without implementations or eager codecs. */
const spec = Spec.fromGroups({
  ["clients"]: group0,
  ["groups"]: GroupSpec.addGroupsAt(GroupSpec.make(), {
  ["authentication"]: group1,
  ["cacheControl"]: group2,
  ["cacheStubbed"]: group3,
  ["contextReuse"]: group4,
  ["documentIds"]: group5,
  ["environment"]: group6,
  ["httpVectors"]: group7,
  ["metadata"]: group8,
  ["pagination"]: group9,
  ["queryStream"]: group10,
  ["rootDependencies"]: group11,
  ["scheduling"]: group12,
  ["storage"]: group13,
  ["transactions"]: group14,
}),
  ["metadataNode"]: group15,
  ["rootDependenciesNode"]: group16,
}) as Spec.Spec<{
  readonly clients: GroupSpec.NamedAt<typeof group0, "clients">;
  readonly groups: GroupSpec.NamedAt<GroupSpec.GroupSpec<"Convex", "groups", never, GroupSpec.NamedAt<typeof group1, "authentication"> | GroupSpec.NamedAt<typeof group2, "cacheControl"> | GroupSpec.NamedAt<typeof group3, "cacheStubbed"> | GroupSpec.NamedAt<typeof group4, "contextReuse"> | GroupSpec.NamedAt<typeof group5, "documentIds"> | GroupSpec.NamedAt<typeof group6, "environment"> | GroupSpec.NamedAt<typeof group7, "httpVectors"> | GroupSpec.NamedAt<typeof group8, "metadata"> | GroupSpec.NamedAt<typeof group9, "pagination"> | GroupSpec.NamedAt<typeof group10, "queryStream"> | GroupSpec.NamedAt<typeof group11, "rootDependencies"> | GroupSpec.NamedAt<typeof group12, "scheduling"> | GroupSpec.NamedAt<typeof group13, "storage"> | GroupSpec.NamedAt<typeof group14, "transactions">>, "groups">;
  readonly metadataNode: GroupSpec.NamedAt<typeof group15, "metadataNode">;
  readonly rootDependenciesNode: GroupSpec.NamedAt<typeof group16, "rootDependenciesNode">;
}>;
export default spec;
