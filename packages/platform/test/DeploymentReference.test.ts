import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import { expectTypeOf, it } from "@effect/vitest";

it("requires a deployment reference to be branded", () => {
  expectTypeOf<string>().not.toExtend<DeploymentReference.DeploymentReference>();
});
