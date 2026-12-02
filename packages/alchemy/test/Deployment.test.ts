import type * as Deployment from "@confect/alchemy/Deployment";
import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import { expectTypeOf, it } from "@effect/vitest";

it("outputs a branded reference but accepts a chosen one as a string", () => {
  expectTypeOf<
    Deployment.DeploymentAttributes["reference"]
  >().toEqualTypeOf<DeploymentReference.DeploymentReference>();
  expectTypeOf<
    NonNullable<Deployment.DeploymentProps["reference"]>
  >().toEqualTypeOf<string>();
});
