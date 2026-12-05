import * as Project from "@confect/alchemy/Project";
import * as ProjectModule from "../src/Project";
import * as RuntimeMarker from "./RuntimeMarker";
import type { ManagementApi } from "@confect/platform";
import * as PlatformError from "@confect/platform/PlatformError";
import { it, expect, expectTypeOf } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";

const makeProjectDetails = (
  projectNumber: number,
  name: string,
  teamId = 7,
) => ({
  id: ProjectId.ProjectId.make(projectNumber),
  teamId: TeamId.TeamId.make(teamId),
  name,
  slug: ProjectSlug.ProjectSlug.make(`project-${projectNumber}`),
  teamSlug: TeamSlug.TeamSlug.make("team"),
  createTime: 1,
  tags: [],
});

it("outputs the project's branded slug", () => {
  expectTypeOf<
    Project.ProjectAttributes["slug"]
  >().toEqualTypeOf<ProjectSlug.ProjectSlug>();
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/Project"),
      );
      yield* RuntimeMarker.verify({
        original: ProjectModule.ProjectTeamChange,
        copy: copy.ProjectTeamChange,
        typeId: "~@confect/alchemy/Project/ProjectTeamChange",
        fields: { projectId: 1, teamId: 2, requestedTeamId: 3 },
        wire: {
          _tag: "ProjectTeamChange",
          projectId: 1,
          teamId: 2,
          requestedTeamId: 3,
        },
      });
      yield* RuntimeMarker.verify({
        original: ProjectModule.AmbiguousProject,
        copy: copy.AmbiguousProject,
        typeId: "~@confect/alchemy/Project/AmbiguousProject",
        fields: { teamId: 2, projectName: "notes", projectIds: [1, 4] },
        wire: {
          _tag: "AmbiguousProject",
          teamId: 2,
          projectName: "notes",
          projectIds: [1, 4],
        },
      });
    }),
);

const outcome = <A, E>(result: Result.Result<A, E>) =>
  Result.isSuccess(result) ? result.success : result.failure;

it("keeps, renames, tags, or creates a project, and refuses a hidden one, an untracked one, or another team's", () => {
  const { planProjectConvergence, ProjectObservation, ProjectPlan } = Project;
  const ownershipTag = "alchemy-0123456789abcdef01234567";
  const desired = {
    teamId: TeamId.TeamId.make(7),
    name: "Notes",
    ownershipTag,
  };
  const tagged = (convexProject: ManagementApi.ProjectResponse) => ({
    ...convexProject,
    tags: [ownershipTag],
  });
  const notes = tagged(makeProjectDetails(1, "Notes"));
  const hidden = PlatformError.NotFound.make({
    operation: "getProject",
    status: 404,
    code: "TeamNotFound",
    message: "TeamNotFound",
  });
  const plan = (projectObservation: Project.ProjectObservation) =>
    outcome(planProjectConvergence(desired, projectObservation));
  expect(plan(ProjectObservation.Tracked({ convexProject: notes }))).toEqual(
    ProjectPlan.Keep({ convexProject: notes }),
  );
  const renamed = tagged(makeProjectDetails(1, "Old"));
  expect(plan(ProjectObservation.Tracked({ convexProject: renamed }))).toEqual(
    ProjectPlan.Update({
      convexProject: renamed,
      projectUpdate: { name: "Notes" },
    }),
  );
  const untagged = {
    ...makeProjectDetails(1, "Notes"),
    tags: ["team-notes", "alchemy-fedcba9876543210fedcba98"],
  };
  expect(plan(ProjectObservation.Tracked({ convexProject: untagged }))).toEqual(
    ProjectPlan.Update({
      convexProject: untagged,
      projectUpdate: { tags: ["team-notes", ownershipTag] },
    }),
  );
  expect(
    plan(
      ProjectObservation.Tracked({
        convexProject: tagged(makeProjectDetails(1, "Notes", 8)),
      }),
    ),
  ).toMatchObject({ _tag: "ProjectTeamChange", teamId: 8, requestedTeamId: 7 });
  expect(
    plan(
      ProjectObservation.Untracked({ candidateProject: Option.some(notes) }),
    ),
  ).toMatchObject({
    _tag: "AdoptionRequired",
    resource: "Convex.Project",
    existingName: "Notes",
  });
  expect(
    plan(ProjectObservation.Untracked({ candidateProject: Option.none() })),
  ).toEqual(ProjectPlan.Create({ requestedName: "Notes" }));
  expect(plan(ProjectObservation.Hidden({ notFoundError: hidden }))).toBe(
    hidden,
  );
});
