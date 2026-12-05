import * as Project from "@confect/alchemy/Project";
import * as ProjectModule from "../src/Project";
import * as OfflineProvider from "./fixtures/OfflineProvider";
import { stackContext } from "./fixtures/StackContext";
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
        fields: { tokenProjectId: 1 },
        wire: { _tag: "TeamIdRequired", tokenProjectId: 1 },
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

const savedProject = {
  projectId: ProjectId.ProjectId.make(42),
  teamId: TeamId.TeamId.make(7),
  name: "notes",
  slug: ProjectSlug.ProjectSlug.make("notes"),
} satisfies Project.ProjectAttributes;

it.effect(
  "replaces a project only when an explicit teamId changes, comparing the declaration with the saved state",
  () =>
    Effect.gen(function* () {
      const provider = yield* OfflineProvider.build(
        Project.Project.Provider,
        Project.ProjectProvider(),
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
