import type * as Deployment from "@confect/alchemy/Deployment";
import type * as PlatformId from "@confect/platform/PlatformId";
import { expectTypeOf, it } from "@effect/vitest";

it("outputs a branded reference but accepts a chosen one as a string", () => {
  expectTypeOf<
    Deployment.DeploymentAttributes["reference"]
  >().toEqualTypeOf<PlatformId.DeploymentReference>();
  expectTypeOf<
    NonNullable<Deployment.DeploymentProps["reference"]>
  >().toEqualTypeOf<string>();
});
