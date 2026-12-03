import type * as ProjectSlug from "@confect/platform/ProjectSlug";
import type * as TeamSlug from "@confect/platform/TeamSlug";
import { expectTypeOf, it } from "@effect/vitest";

it("brands a team slug apart from a project slug", () => {
  expectTypeOf<TeamSlug.TeamSlug>().not.toExtend<ProjectSlug.ProjectSlug>();
  expectTypeOf<string>().not.toExtend<TeamSlug.TeamSlug>();
});
