import * as Project from "@confect/alchemy/Project";
import * as Api from "@confect/alchemy/ConvexClient";
import { it, expect, expectTypeOf } from "@effect/vitest";
import * as Effect from "effect/Effect";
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
