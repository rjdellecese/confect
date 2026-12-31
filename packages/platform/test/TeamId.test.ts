import type * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

it.effect("reads a branded team ID from the environment", () =>
  Effect.gen(function* () {
    const teamId = yield* Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID").parse(
      ConfigProvider.fromEnv({ env: { CONVEX_TEAM_ID: "17" } }),
    );
    expect(teamId).toBe(17);
    expectTypeOf(teamId).toEqualTypeOf<TeamId.TeamId>();
    const invalid = yield* Effect.exit(
      Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID").parse(
        ConfigProvider.fromEnv({ env: { CONVEX_TEAM_ID: "-1" } }),
      ),
    );
    expect(Exit.isFailure(invalid)).toBe(true);
  }),
);

it("brands a team ID apart from other numbers", () => {
  const teamId = TeamId.TeamId.make(17);
  expect(teamId).toBe(17);
  expectTypeOf(teamId).toExtend<number>();
  expectTypeOf(teamId).not.toExtend<ProjectId.ProjectId>();
  expectTypeOf<number>().not.toExtend<TeamId.TeamId>();
});
