import type * as ProjectSlug from "@confect/platform/ProjectSlug";
import { expectTypeOf, it } from "@effect/vitest";

it("requires a project slug to be branded", () => {
  expectTypeOf<string>().not.toExtend<ProjectSlug.ProjectSlug>();
});
