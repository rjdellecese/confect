import type * as AccessTokenId from "@confect/platform/AccessTokenId";
import type * as CustomRoleId from "@confect/platform/CustomRoleId";
import type * as DeploymentId from "@confect/platform/DeploymentId";
import type * as MemberId from "@confect/platform/MemberId";
import { expectTypeOf, it } from "@effect/vitest";

it("brands a deployment ID apart from other numeric IDs", () => {
  expectTypeOf<DeploymentId.DeploymentId>().not.toExtend<
    MemberId.MemberId | CustomRoleId.CustomRoleId | AccessTokenId.AccessTokenId
  >();
});
