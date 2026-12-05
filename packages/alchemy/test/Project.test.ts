import * as Project from "@confect/alchemy/Project";
import * as ProjectModule from "../src/Project";
import * as RuntimeMarker from "./RuntimeMarker";
import type { ManagementApi } from "@confect/platform";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as PlatformError from "@confect/platform/PlatformError";
import { it, expect, expectTypeOf } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { httpClient } from "./fixtures/Fetch.js";
import { stackContext } from "./fixtures/StackContext.js";
import * as ConvexFake from "./fixtures/ConvexFake";
import { noopSession } from "alchemy/Report";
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

it.effect(
  "stops discovery at the second matching project without truncating streamProjects",
  () =>
    Effect.gen(function* () {
      const cursors: Array<string | null> = [];
      const token = { CONVEX_ACCESS_TOKEN: "test-token" };
      const cloud = Layer.mergeAll(
        ConfigProvider.layer(ConfigProvider.fromUnknown(token)),
        httpClient((requestInput, requestInit) => {
          const requestUrl = new URL(
            new Request(requestInput, requestInit).url,
          );
          expect(requestUrl.pathname).toBe("/v1/teams/7/projects");
          const cursor = requestUrl.searchParams.get("cursor");
          cursors.push(cursor);
          const page =
            cursor === null
              ? {
                  items: [
                    makeProjectDetails(1, "Notes", 8),
                    makeProjectDetails(2, "Notes"),
                  ],
                  pagination: { hasMore: true, nextCursor: "two" },
                }
              : cursor === "two"
                ? {
                    items: [
                      makeProjectDetails(3, "Other"),
                      makeProjectDetails(4, "Notes"),
                    ],
                    pagination: { hasMore: true, nextCursor: "three" },
                  }
                : {
                    items: [
                      makeProjectDetails(5, "Unique"),
                      makeProjectDetails(6, "Notes"),
                    ],
                    pagination: { hasMore: false },
                  };
          return Promise.resolve(Response.json(page));
        }),
      );
      const services = yield* Layer.build(cloud);
      const provider = yield* Project.provider.pipe(Effect.provide(services));
      const read = (name: string) =>
        provider.read({
          id: "Project",
          fqn: "Project",
          instanceId: "01",
          olds: { teamId: TeamId.TeamId.make(7), name },
          output: undefined,
        });
      const duplicate = yield* read("Notes").pipe(Effect.flip);
      expect(duplicate).toMatchObject({
        _tag: "AmbiguousProject",
        projectIds: [2, 4],
      });
      expect(cursors).toEqual([null, "two"]);
      cursors.length = 0;
      const unique = yield* read("Unique");
      expect(unique?.projectId).toBe(5);
      expect(cursors).toEqual([null, "two", "three"]);
      cursors.length = 0;
      const client = yield* ManagementClient.make(
        Redacted.make(token.CONVEX_ACCESS_TOKEN),
      ).pipe(Effect.provide(services));
      const streamedProjects = yield* Stream.runCollect(
        client.streamProjects(TeamId.TeamId.make(7)),
      );
      expect(streamedProjects).toHaveLength(6);
      expect(cursors).toEqual([null, "two", "three"]);
      cursors.length = 0;
      const custom = yield* Layer.build(
        httpClient(() =>
          Promise.resolve(
            Response.json({
              items: [makeProjectDetails(99, "Custom")],
              pagination: { hasMore: false },
            }),
          ),
        ),
      );
      const override = yield* Project.provider.pipe(
        Effect.provide(custom),
        Effect.provide(services),
      );
      expect(
        (yield* override.read({
          id: "Project",
          fqn: "Project",
          instanceId: "01",
          olds: { teamId: TeamId.TeamId.make(7), name: "Custom" },
          output: undefined,
        }))?.projectId,
      ).toBe(99);
      expect(cursors).toEqual([]);
    }).pipe(Effect.provide(stackContext)),
);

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

const resourceIdentity = { id: "Project", fqn: "Project", instanceId: "01" };

const tracked = (
  project: ManagementApi.ProjectResponse,
): Project.ProjectAttributes => ({
  projectId: project.id,
  teamId: project.teamId,
  name: project.name,
  managedName: project.name,
  slug: project.slug,
});

const movedToTeam = (fake: ConvexFake.ConvexFake, teamId: number) =>
  fake.on("getProject", (proceed) =>
    proceed.pipe(
      Effect.map((project) => ({
        ...project,
        teamId: TeamId.TeamId.make(teamId),
      })),
    ),
  );

it.effect(
  "finds nothing to recover from an interrupted create once its team is out of reach",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const notes = fake.addProject("Notes");
      fake.useTeam(6);
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(Project.provider, services);
      const recovered = yield* provider.read({
        ...resourceIdentity,
        olds: { teamId: notes.teamId, name: "Notes" },
        output: undefined,
      });
      expect(recovered).toBeUndefined();
      expect(fake.calls).toEqual(["streamProjects"]);
    }).pipe(Effect.provide(stackContext)),
);

it.effect(
  "counts a saved project as deleted only when Convex says the project is not found",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const notes = fake.addProject("Notes");
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(Project.provider, services);
      const read = provider.read({
        ...resourceIdentity,
        olds: { teamId: notes.teamId, name: "Notes" },
        output: tracked(notes),
      });
      fake.on("getProject", () => Effect.fail(ConvexFake.httpError(404)));
      const unexplained = yield* Effect.flip(read);
      expect(unexplained).toMatchObject({
        _tag: "NotFound",
        operation: "getProject",
        status: 404,
      });
      expect(unexplained).not.toHaveProperty("code");
      fake.on("getProject", undefined);
      fake.deleteProject(notes.id);
      const deleted = yield* read;
      expect(deleted).toBeUndefined();
      expect(fake.calls).toEqual(["getProject", "getProject"]);
    }).pipe(Effect.provide(stackContext)),
);

it.effect("refuses to delete a project that moved to another team", () =>
  Effect.gen(function* () {
    const fake = ConvexFake.make();
    const notes = fake.addProject("Notes");
    movedToTeam(fake, 6);
    const services = yield* Layer.build(fake.layer);
    const provider = yield* Effect.provide(Project.provider, services);
    const error = yield* provider
      .delete({
        ...resourceIdentity,
        olds: { teamId: notes.teamId, name: "Notes" },
        output: tracked(notes),
        session: noopSession,
        bindings: [],
      })
      .pipe(Effect.flip);
    expect(error).toMatchObject({
      _tag: "ProjectTeamChange",
      projectId: notes.id,
      teamId: 6,
      requestedTeamId: 5,
    });
    expect(fake.calls).toEqual(["getProject"]);
    expect(fake.projects()).toEqual([notes]);
  }),
);

it.effect(
  "plans from the live project whether it lacks its ownership tag, is unchanged, is in another team, or was deleted",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const notes = fake.addProject("Notes");
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(Project.provider, services);
      const projectProps = { teamId: notes.teamId, name: "Notes" };
      const plan = () =>
        provider.diff({
          ...resourceIdentity,
          olds: projectProps,
          news: projectProps,
          output: tracked(notes),
          oldBindings: [],
          newBindings: [],
        });
      const untagged = yield* plan();
      yield* provider.reconcile({
        ...resourceIdentity,
        news: projectProps,
        olds: projectProps,
        output: tracked(notes),
        session: noopSession,
        bindings: [],
      });
      const unchanged = yield* plan();
      movedToTeam(fake, 6);
      const moved = yield* plan().pipe(Effect.flip);
      fake.on("getProject", undefined);
      fake.deleteProject(notes.id);
      const deleted = yield* plan();
      expect(untagged).toEqual({ action: "update" });
      expect(unchanged).toBeUndefined();
      expect(moved).toMatchObject({
        _tag: "ProjectTeamChange",
        teamId: 6,
        requestedTeamId: 5,
      });
      expect(deleted).toEqual({ action: "update" });
      expect(fake.calls).toEqual([
        "getProject",
        "getProject",
        "updateProject",
        "getProject",
        "getProject",
        "getProject",
      ]);
    }).pipe(Effect.provide(stackContext)),
);
