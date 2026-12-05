import * as Project from "@confect/alchemy/Project";
import type { ManagementApi } from "@confect/platform";
import * as TeamId from "@confect/platform/TeamId";
import { expect, layer } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Network from "../fixtures/Network.js";
import { stackContext } from "../fixtures/StackContext.js";
import * as Cloud from "./Cloud.js";

const resourceIdentity = { id: "Project", fqn: "Project", instanceId: "01" };

const unreachableTeamId = TeamId.TeamId.make(1);

const savedAttributes = (
  convexProject: ManagementApi.ProjectResponse,
  teamId = convexProject.teamId,
): Project.ProjectAttributes => ({
  projectId: convexProject.id,
  teamId,
  name: convexProject.name,
  managedName: convexProject.name,
  slug: convexProject.slug,
});

const makeProvider = Effect.gen(function* () {
  const sandbox = yield* Cloud.sandbox;
  const services = yield* Layer.build(sandbox.layer);
  const provider = yield* Effect.provide(Project.provider, services);
  const createProject = (label: string) =>
    sandbox.managementClient
      .createProject(sandbox.teamId, {
        projectName: sandbox.projectName(label),
      })
      .pipe(
        Effect.flatMap(({ projectId }) =>
          sandbox.managementClient.getProject(projectId),
        ),
      );
  return { sandbox, provider, createProject };
});

layer(Cloud.layer, { excludeTestServices: true })(
  "Convex.Project against Convex",
  (it) => {
    it.effect(
      "finds nothing to recover from an interrupted create once its team is out of reach",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider } = yield* makeProvider;
          const recovered = yield* provider.read({
            ...resourceIdentity,
            olds: {
              teamId: unreachableTeamId,
              name: sandbox.projectName("notes"),
            },
            output: undefined,
          });
          expect(recovered).toBeUndefined();
          expect(sandbox.network.calls).toEqual(["listProjects"]);
        }).pipe(Effect.provide(stackContext)),
    );

    it.effect(
      "counts a saved project as deleted only when Convex says the project is not found",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, createProject } = yield* makeProvider;
          const notes = yield* createProject("notes");
          const read = provider.read({
            ...resourceIdentity,
            olds: { teamId: notes.teamId, name: notes.name },
            output: savedAttributes(notes),
          });
          sandbox.network.on("getProject", Network.respond(404));
          const unexplained = yield* Effect.flip(read);
          expect(unexplained).toMatchObject({
            _tag: "NotFound",
            operation: "getProject",
            status: 404,
          });
          expect(unexplained).not.toHaveProperty("code");
          sandbox.network.on("getProject", undefined);
          yield* sandbox.managementClient.deleteProject(notes.id);
          const deleted = yield* read;
          expect(deleted).toBeUndefined();
          expect(sandbox.network.calls).toEqual(["getProject", "getProject"]);
        }).pipe(Effect.provide(stackContext)),
    );

    it.effect("refuses to delete a project that moved to another team", () =>
      Effect.gen(function* () {
        const { sandbox, provider, createProject } = yield* makeProvider;
        const notes = yield* createProject("notes");
        const error = yield* provider
          .delete({
            ...resourceIdentity,
            olds: { teamId: unreachableTeamId, name: notes.name },
            output: savedAttributes(notes, unreachableTeamId),
            session: noopSession,
            bindings: [],
          })
          .pipe(Effect.flip);
        expect(error).toMatchObject({
          _tag: "ProjectTeamChange",
          projectId: notes.id,
          teamId: sandbox.teamId,
          requestedTeamId: unreachableTeamId,
        });
        expect(sandbox.network.calls).toEqual(["getProject"]);
        const remainingProject = yield* sandbox.managementClient.getProject(
          notes.id,
        );
        expect(remainingProject.id).toBe(notes.id);
      }).pipe(Effect.provide(stackContext)),
    );

    it.effect(
      "plans from the live project whether it lacks its ownership tag, is unchanged, is in another team, or was deleted",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, createProject } = yield* makeProvider;
          const notes = yield* createProject("notes");
          const projectProps = { teamId: notes.teamId, name: notes.name };
          const plan = (
            declaredProps: typeof projectProps,
            savedProjectAttributes: Project.ProjectAttributes,
          ) =>
            provider.diff({
              ...resourceIdentity,
              olds: declaredProps,
              news: declaredProps,
              output: savedProjectAttributes,
              oldBindings: [],
              newBindings: [],
            });
          const untagged = yield* plan(projectProps, savedAttributes(notes));
          yield* provider.reconcile({
            ...resourceIdentity,
            news: projectProps,
            olds: projectProps,
            output: savedAttributes(notes),
            session: noopSession,
            bindings: [],
          });
          const tagged = yield* sandbox.managementClient.getProject(notes.id);
          expect(tagged.tags).toEqual([
            expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
          ]);
          const unchanged = yield* plan(projectProps, savedAttributes(notes));
          const moved = yield* plan(
            { teamId: unreachableTeamId, name: notes.name },
            savedAttributes(notes, unreachableTeamId),
          ).pipe(Effect.flip);
          yield* sandbox.managementClient.deleteProject(notes.id);
          const deleted = yield* plan(projectProps, savedAttributes(notes));
          expect(untagged).toEqual({ action: "update" });
          expect(unchanged).toBeUndefined();
          expect(moved).toMatchObject({
            _tag: "ProjectTeamChange",
            teamId: sandbox.teamId,
            requestedTeamId: unreachableTeamId,
          });
          expect(deleted).toEqual({ action: "update" });
          expect(sandbox.network.calls).toEqual([
            "getProject",
            "getProject",
            "updateProject",
            "getProject",
            "getProject",
            "getProject",
          ]);
        }).pipe(Effect.provide(stackContext)),
    );
  },
);
