import type { ManagementApi } from "@confect/platform";
import * as RegionName from "@confect/platform/RegionName";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

it("accepts the regions a deployment can be created in and rejects any other", () => {
  expectTypeOf<RegionName.RegionName>().toEqualTypeOf<
    NonNullable<ManagementApi.PlatformCreateDeploymentArgs["region"]>
  >();
  expect(Schema.is(RegionName.RegionName)("aws-us-east-1")).toBe(true);
  expect(Schema.is(RegionName.RegionName)("us-east-1")).toBe(false);
});
