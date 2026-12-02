import * as DeploymentName from "@confect/platform/DeploymentName";
import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import type * as ProjectSlug from "@confect/platform/ProjectSlug";
import { expectTypeOf, it } from "@effect/vitest";

it("brands a deployment name apart from other strings that name things", () => {
  expectTypeOf(
    DeploymentName.DeploymentName.make("playful-otter-123"),
  ).toExtend<string>();
  expectTypeOf<DeploymentName.DeploymentName>().not.toExtend<
    DeploymentReference.DeploymentReference | ProjectSlug.ProjectSlug
  >();
});
