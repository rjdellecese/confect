import type { DeploymentApi, ManagementApi } from "@confect/platform";
import * as PlatformId from "@confect/platform/PlatformId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

it.effect("reads a branded team ID from the environment", () =>
  Effect.gen(function* () {
    const teamId = yield* Config.schema(
      PlatformId.TeamId,
      "CONVEX_TEAM_ID",
    ).parse(ConfigProvider.fromEnv({ env: { CONVEX_TEAM_ID: "17" } }));
    expect(teamId).toBe(17);
    expectTypeOf(teamId).toEqualTypeOf<PlatformId.TeamId>();
    const invalid = yield* Effect.exit(
      Config.schema(PlatformId.TeamId, "CONVEX_TEAM_ID").parse(
        ConfigProvider.fromEnv({ env: { CONVEX_TEAM_ID: "-1" } }),
      ),
    );
    expect(Exit.isFailure(invalid)).toBe(true);
  }),
);

it.each([-1, 1.5])("rejects %d as a numeric ID", (value) => {
  expect(() => PlatformId.ProjectId.make(value)).toThrow(
    "Schema validation failed",
  );
});

it("brands each kind of ID separately", () => {
  const teamId = PlatformId.TeamId.make(17);
  expect(teamId).toBe(17);
  expectTypeOf(teamId).toExtend<number>();
  expectTypeOf(teamId).not.toExtend<PlatformId.ProjectId>();
  expectTypeOf<number>().not.toExtend<PlatformId.TeamId>();
  expectTypeOf(
    PlatformId.DeploymentName.make("playful-otter-123"),
  ).toExtend<string>();
  expectTypeOf<PlatformId.DeploymentId>().not.toExtend<
    PlatformId.MemberId | PlatformId.CustomRoleId | PlatformId.AccessTokenId
  >();
  expectTypeOf<PlatformId.TeamSlug>().not.toExtend<PlatformId.ProjectSlug>();
  expectTypeOf<PlatformId.DeploymentName>().not.toExtend<
    PlatformId.DeploymentReference | PlatformId.ProjectSlug
  >();
  expectTypeOf<PlatformId.UsageLimitId>().not.toExtend<PlatformId.SyncId>();
  expectTypeOf<string>().not.toExtend<
    | PlatformId.TeamSlug
    | PlatformId.ProjectSlug
    | PlatformId.DeploymentReference
    | PlatformId.UsageLimitId
    | PlatformId.SyncId
  >();
});

it("brands each log stream type's ID separately", () => {
  const webhook = PlatformId.logStreamId("webhook").make("hook");
  expect(webhook).toBe("hook");
  expectTypeOf(webhook).toEqualTypeOf<PlatformId.LogStreamId<"webhook">>();
  expectTypeOf(webhook).toExtend<PlatformId.LogStreamId>();
  expectTypeOf(webhook).not.toExtend<PlatformId.LogStreamId<"datadog">>();
  expect(PlatformId.logStreamId("s3Export")).not.toBe(
    PlatformId.logStreamId("datadog"),
  );
});

it("matches the IDs that responses carry", () => {
  expectTypeOf<
    ManagementApi.ProjectResponse["teamId"]
  >().toEqualTypeOf<PlatformId.TeamId>();
  expectTypeOf<
    ManagementApi.ProjectResponse["prodDeploymentName"]
  >().toEqualTypeOf<PlatformId.DeploymentName | null | undefined>();
  expectTypeOf<
    ManagementApi.ProjectResponse["teamSlug"]
  >().toEqualTypeOf<PlatformId.TeamSlug>();
  expectTypeOf<
    Extract<
      DeploymentApi.DeploymentInfoResponse,
      { readonly kind: "cloud" }
    >["projectSlug"]
  >().toEqualTypeOf<PlatformId.ProjectSlug | null | undefined>();
  expectTypeOf<
    Extract<
      DeploymentApi.DeploymentInfoResponse,
      { readonly kind: "cloud" }
    >["reference"]
  >().toEqualTypeOf<PlatformId.DeploymentReference | null | undefined>();
  expectTypeOf<
    DeploymentApi.UsageLimitConfigResponse["id"]
  >().toEqualTypeOf<PlatformId.UsageLimitId>();
  expectTypeOf<
    DeploymentApi.ActiveDataSync["syncId"]
  >().toEqualTypeOf<PlatformId.SyncId>();
  expectTypeOf<
    Extract<
      DeploymentApi.CreateLogStreamResponse,
      { readonly logStreamType: "sentry" }
    >["id"]
  >().toEqualTypeOf<PlatformId.LogStreamId<"sentry">>();
});
