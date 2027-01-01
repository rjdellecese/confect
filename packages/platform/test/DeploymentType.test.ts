import type { ManagementApi } from "@confect/platform";
import * as DeploymentType from "@confect/platform/DeploymentType";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

it("accepts the types a deployment can be created with and rejects any other", () => {
  expectTypeOf<DeploymentType.DeploymentType>().toEqualTypeOf<ManagementApi.CreateDeploymentType>();
  expect(DeploymentType.DeploymentType.literals).toEqual([
    "dev",
    "prod",
    "preview",
    "custom",
  ]);
  expect(Schema.is(DeploymentType.DeploymentType)("prod")).toBe(true);
  expect(Schema.is(DeploymentType.DeploymentType)("local")).toBe(false);
});
