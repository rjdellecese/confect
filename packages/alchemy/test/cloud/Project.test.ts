import { Convex } from "@confect/alchemy";
import type * as Project from "@confect/alchemy/Project";
import type { ManagementApi } from "@confect/platform";
import * as TeamId from "@confect/platform/TeamId";
import { expect } from "@effect/vitest";
import { Unowned } from "alchemy/AdoptPolicy";
import * as Provider from "alchemy/Provider";
import { noopSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
import * as Network from "../fixtures/Network.js";
import * as Cloud from "./Cloud.js";

const { test, sandbox } = Cloud.make();

const resourceIdentity = {
  id: "Project",
  fqn: "Project",
  instanceId: "0123456789abcdef0123456789abcdef",
};

const unreachableTeamId = TeamId.TeamId.make(1);

const savedAttributes = (
  convexProject: ManagementApi.ProjectResponse,
): Project.ProjectAttributes => ({
  projectId: convexProject.id,
  teamId: convexProject.teamId,
  name: convexProject.name,
  slug: convexProject.slug,
});

const createProject = (cloudSandbox: Cloud.Sandbox, label: string) =>
  cloudSandbox.managementClient
    .createProject(cloudSandbox.teamId, {
      projectName: cloudSandbox.projectName(label),
    })
    .pipe(
      Effect.flatMap(({ projectId }) =>
        cloudSandbox.managementClient.getProject(projectId),
      ),
    );

test.provider(
  "finds nothing to recover from an interrupted create once its team is out of reach",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Project);
      const recovered = yield* Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: {
          teamId: unreachableTeamId,
          name: cloudSandbox.projectName("notes"),
        },
        output: undefined,
      });
      expect(recovered).toBeUndefined();
      expect(cloudSandbox.network.calls).toEqual(["listProjects"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "counts a saved project as deleted only when Convex says the project is not found",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Project);
      const notes = yield* createProject(cloudSandbox, "notes");
      const read = Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: { name: notes.name },
        output: savedAttributes(notes),
      });
      cloudSandbox.network.on("getProject", Network.respond(404));
      const unexplained = yield* Effect.flip(read);
      expect(unexplained).toMatchObject({
        _tag: "NotFound",
        operation: "getProject",
        status: 404,
      });
      expect(unexplained).not.toHaveProperty("code");
      cloudSandbox.network.on("getProject", undefined);
      yield* cloudSandbox.managementClient.deleteProject(notes.id);
      const deleted = yield* read;
      expect(deleted).toBeUndefined();
      expect(cloudSandbox.network.calls).toEqual(["getProject", "getProject"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "plans without calling Convex, reads an untagged project as unowned, and tags it once adopted",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Project);
      const notes = yield* createProject(cloudSandbox, "notes");
      const projectProps = { name: notes.name };
      const plan = (declaredProps: Project.ProjectProps) =>
        Cloud.diffThrough(provider)({
          ...resourceIdentity,
          olds: projectProps,
          news: declaredProps,
          output: savedAttributes(notes),
          oldBindings: [],
          newBindings: [],
        });
      const unchanged = yield* plan(projectProps);
      const sameTeam = yield* plan({ ...projectProps, teamId: notes.teamId });
      const otherTeam = yield* plan({
        ...projectProps,
        teamId: unreachableTeamId,
      });
      expect([unchanged, sameTeam, otherTeam]).toEqual([
        undefined,
        undefined,
        { action: "replace" },
      ]);
      expect(cloudSandbox.network.calls).toEqual([]);
      const read = Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: projectProps,
        output: undefined,
      });
      const untagged = yield* read;
      expect(Unowned.is(untagged)).toBe(true);
      expect(untagged).toMatchObject(savedAttributes(notes));
      yield* Cloud.reconcileThrough(provider)({
        ...resourceIdentity,
        news: projectProps,
        olds: projectProps,
        output: savedAttributes(notes),
        session: noopSession,
        bindings: [],
      });
      const tagged = yield* cloudSandbox.managementClient.getProject(notes.id);
      expect(tagged.tags).toEqual([
        expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
      ]);
      const owned = yield* read;
      expect(Unowned.is(owned)).toBe(false);
      expect(owned).toEqual(savedAttributes(notes));
      expect(cloudSandbox.network.calls).toEqual([
        "getTokenDetails",
        "listProjects",
        "getProject",
        "updateProject",
        "listProjects",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
