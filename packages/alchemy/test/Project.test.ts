import * as Project from "@confect/alchemy/Project";
import * as ProjectModule from "../src/Project";
import * as OfflineProvider from "./fixtures/OfflineProvider";
import { stackContext } from "./fixtures/StackContext";
import { renderStackFailure, stackFixture } from "./fixtures/StackFixture";
import * as RuntimeMarker from "./RuntimeMarker";
import { it, expect, expectTypeOf } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";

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
        original: ProjectModule.TeamIdRequired,
        copy: copy.TeamIdRequired,
        typeId: "~@confect/alchemy/Project/TeamIdRequired",
        fields: { tokenProjectId: ProjectId.ProjectId.make(1) },
        wire: { _tag: "TeamIdRequired", tokenProjectId: 1 },
      });
      yield* RuntimeMarker.verify({
        original: ProjectModule.AmbiguousProject,
        copy: copy.AmbiguousProject,
        typeId: "~@confect/alchemy/Project/AmbiguousProject",
        fields: {
          teamId: TeamId.TeamId.make(2),
          projectName: "notes",
          projectIds: [
            ProjectId.ProjectId.make(1),
            ProjectId.ProjectId.make(4),
          ],
        },
        wire: {
          _tag: "AmbiguousProject",
          teamId: 2,
          projectName: "notes",
          projectIds: [1, 4],
        },
      });
      yield* RuntimeMarker.verify({
        original: ProjectModule.ProjectTeamChanged,
        copy: copy.ProjectTeamChanged,
        typeId: "~@confect/alchemy/Project/ProjectTeamChanged",
        fields: {
          projectId: ProjectId.ProjectId.make(1),
          current: TeamId.TeamId.make(2),
          requested: TeamId.TeamId.make(3),
        },
        wire: {
          _tag: "ProjectTeamChanged",
          projectId: 1,
          current: 2,
          requested: 3,
        },
      });
    }),
);

const savedProject = {
  projectId: ProjectId.ProjectId.make(42),
  teamId: TeamId.TeamId.make(7),
  name: "notes",
  slug: ProjectSlug.ProjectSlug.make("notes"),
} satisfies Project.ProjectAttributes;

it.effect(
  "replaces a project that Convex still has only when an explicit teamId changes, comparing the declaration with the saved state",
  () =>
    Effect.gen(function* () {
      const provider = yield* OfflineProvider.buildAnswering(
        Project.Project.Provider,
        Project.ProjectProvider(),
        () =>
          Response.json({
            id: savedProject.projectId,
            name: savedProject.name,
            slug: savedProject.slug,
            teamId: savedProject.teamId,
            teamSlug: "notes-team",
            createTime: 100,
            prodDeploymentName: null,
            devDeploymentName: null,
            prodDeploymentReference: null,
            devDeploymentReference: null,
            tags: [],
          }),
      );
      const diff = OfflineProvider.diffThrough<
        Project.ProjectProps,
        Project.ProjectAttributes
      >(provider);
      const actions = yield* Effect.forEach(
        [
          [{ teamId: savedProject.teamId }, { teamId: savedProject.teamId }],
          [{}, {}],
          [{ teamId: savedProject.teamId }, {}],
          [{}, { teamId: TeamId.TeamId.make(8) }],
          [
            { teamId: savedProject.teamId },
            { teamId: TeamId.TeamId.make(8), name: "notes" },
          ],
          [{ name: "notes" }, { name: "renamed" }],
          [
            {},
            {
              teamId: Output.fromEffect(Effect.succeed(TeamId.TeamId.make(8))),
            },
          ],
        ] as const,
        ([oldProjectProps, newProjectProps]) =>
          diff({
            olds: oldProjectProps,
            news: newProjectProps,
            output: savedProject,
          }).pipe(Effect.map((plannedDiff) => plannedDiff?.action)),
        { concurrency: 1 },
      );
      expect(actions).toEqual([
        undefined,
        undefined,
        undefined,
        "replace",
        "replace",
        undefined,
        undefined,
      ]);
    }).pipe(Effect.provide(stackContext)),
);

it.effect(
  "plans to recreate a saved project that Convex no longer has, with no stable output, and plans a changed team without asking Convex",
  () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const provider = yield* OfflineProvider.buildAnswering(
        Project.Project.Provider,
        Project.ProjectProvider(),
        (methodAndPath) => {
          requests.push(methodAndPath);
          return OfflineProvider.projectNotFound();
        },
      );
      const diff = OfflineProvider.diffThrough<
        Project.ProjectProps,
        Project.ProjectAttributes
      >(provider);
      const replaced = yield* diff({
        olds: {},
        news: { teamId: TeamId.TeamId.make(8) },
        output: savedProject,
      });
      const unsaved = yield* diff({ olds: {}, news: {}, output: undefined });
      expect([replaced, unsaved]).toEqual([{ action: "replace" }, undefined]);
      expect(requests).toEqual([]);
      const vanished = yield* diff({
        olds: {},
        news: {},
        output: savedProject,
      });
      expect(vanished).toEqual({ action: "update", stables: [] });
      expect(requests).toEqual(["GET /v1/projects/42"]);
    }).pipe(Effect.provide(stackContext)),
);

const tokenDetailsResponses = {
  teamToken: {
    id: 3,
    teamId: 7,
    name: "ci",
    createTime: 100,
    type: "teamToken",
  },
  projectToken: {
    id: 3,
    projectId: 12,
    name: "ci",
    createTime: 100,
    type: "projectToken",
  },
} as const;

const resolveProjectTeam = (
  tokenType: keyof typeof tokenDetailsResponses,
  teamId?: number,
) =>
  Effect.gen(function* () {
    const requests: Array<string> = [];
    const fixture = stackFixture({
      config: { CONVEX_ACCESS_TOKEN: "test-only-token" },
      fetch: (request) =>
        Effect.sync(() => {
          const requestPath = new URL(request.url).pathname;
          requests.push(`${request.method} ${requestPath}`);
          return requestPath === "/v1/token_details"
            ? Response.json(tokenDetailsResponses[tokenType])
            : Response.json(
                { code: "Forbidden", message: "Stop the test here" },
                { status: 403 },
              );
        }),
    });
    const failure = yield* renderStackFailure(
      fixture.deploy(
        Project.Project(
          "Project",
          teamId === undefined
            ? { name: "notes" }
            : { teamId: TeamId.TeamId.make(teamId), name: "notes" },
        ),
      ),
    );
    return { failure, requests };
  });

it.effect(
  "looks for the project in the access token's team unless teamId names one, and requires teamId for a project token",
  () =>
    Effect.gen(function* () {
      const fromTeamToken = yield* resolveProjectTeam("teamToken");
      const fromProjectToken = yield* resolveProjectTeam("projectToken");
      const explicitTeam = yield* resolveProjectTeam("projectToken", 9);
      expect(fromTeamToken.requests).toEqual([
        "GET /v1/token_details",
        "GET /v1/teams/7/projects",
      ]);
      expect(fromTeamToken.failure).toContain("Forbidden");
      expect(fromProjectToken.requests).toEqual(["GET /v1/token_details"]);
      expect(fromProjectToken.failure).toContain("TeamIdRequired");
      expect(fromProjectToken.failure).not.toContain("test-only-token");
      expect(explicitTeam.requests).toEqual(["GET /v1/teams/9/projects"]);
      expect(explicitTeam.failure).toContain("Forbidden");
    }),
);
