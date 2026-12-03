import * as Project from "@confect/alchemy/Project";
import * as ProjectModule from "../src/Project";
import * as RuntimeMarker from "./RuntimeMarker";
import * as Api from "@confect/alchemy/ConvexClient";
import { it, expect, expectTypeOf } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { httpClient } from "./fixtures/Fetch.js";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";

const item = (id: number, name: string, teamId = 7) => ({
  id: ProjectId.ProjectId.make(id),
  teamId: TeamId.TeamId.make(teamId),
  name,
  slug: ProjectSlug.ProjectSlug.make(`project-${id}`),
  teamSlug: TeamSlug.TeamSlug.make("team"),
  createTime: 1,
  tags: [],
});

it.effect(
  "stops discovery at the second matching project without truncating streamProjects",
  () =>
    Effect.gen(function* () {
      const cursors: Array<string | null> = [];
      const cloud = Api.layer({ token: Redacted.make("test-token") }).pipe(
        Layer.provide(
          httpClient((input, init) => {
            const url = new URL(new Request(input, init).url);
            expect(url.pathname).toBe("/v1/teams/7/projects");
            const cursor = url.searchParams.get("cursor");
            cursors.push(cursor);
            const page =
              cursor === null
                ? {
                    items: [item(1, "Notes", 8), item(2, "Notes")],
                    pagination: { hasMore: true, nextCursor: "two" },
                  }
                : cursor === "two"
                  ? {
                      items: [item(3, "Other"), item(4, "Notes")],
                      pagination: { hasMore: true, nextCursor: "three" },
                    }
                  : {
                      items: [item(5, "Unique"), item(6, "Notes")],
                      pagination: { hasMore: false },
                    };
            return Promise.resolve(Response.json(page));
          }),
        ),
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
      const client = yield* Api.ConvexClient.pipe(Effect.provide(services));
      const all = yield* Stream.runCollect(
        client.streamProjects(TeamId.TeamId.make(7)),
      );
      expect(all).toHaveLength(6);
      expect(cursors).toEqual([null, "two", "three"]);
      cursors.length = 0;
      const override = yield* Project.provider.pipe(
        Effect.provideService(Api.ConvexClient, {
          ...client,
          streamProjects: () => Stream.fromIterable([item(99, "Custom")]),
        }),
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
    }),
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

it("keeps, renames, adopts, or creates a project, and refuses a hidden one or another team's", () => {
  const { decide, Observation, Plan } = Project;
  const desired = { teamId: TeamId.TeamId.make(7), name: "Notes" };
  const notes = item(1, "Notes");
  const hidden = Api.ConvexNotFound.make({
    operation: "getProject",
    convexCode: "TeamNotFound",
  });
  expect(
    outcome(decide(desired, Observation.Tracked({ project: notes }))),
  ).toEqual(Plan.Keep({ project: notes }));
  expect(
    outcome(decide(desired, Observation.Tracked({ project: item(1, "Old") }))),
  ).toEqual(Plan.Rename({ project: item(1, "Old"), name: "Notes" }));
  expect(
    outcome(
      decide(desired, Observation.Tracked({ project: item(1, "Notes", 8) })),
    ),
  ).toMatchObject({ _tag: "ProjectTeamChange", teamId: 8, requestedTeamId: 7 });
  expect(
    outcome(
      decide(desired, Observation.Untracked({ candidate: Option.some(notes) })),
    ),
  ).toEqual(Plan.Adopt({ project: notes }));
  expect(
    outcome(
      decide(desired, Observation.Untracked({ candidate: Option.none() })),
    ),
  ).toEqual(Plan.Create({ name: "Notes" }));
  expect(outcome(decide(desired, Observation.Hidden({ error: hidden })))).toBe(
    hidden,
  );
});
