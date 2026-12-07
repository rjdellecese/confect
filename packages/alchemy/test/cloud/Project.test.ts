import * as Convex from "@confect/alchemy/Convex";
import type * as Project from "@confect/alchemy/Project";
import type { ManagementApi } from "@confect/platform";
import * as TeamId from "@confect/platform/TeamId";
import { expect } from "@effect/vitest";
import { Unowned } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import { noopSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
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

const declareProjects = (
  cloudSandbox: Cloud.Sandbox,
  options: { readonly renamed: boolean; readonly notesTeamMoved: boolean },
) =>
  Effect.gen(function* () {
    const upstream = yield* Convex.Project("Upstream", {
      name: cloudSandbox.projectName(
        options.renamed ? "upstream-renamed" : "upstream",
      ),
    });
    const notesName = cloudSandbox.projectName("notes");
    const notes = yield* options.notesTeamMoved
      ? Convex.Project("Notes", {
          name: notesName,
          teamId: upstream.name.pipe(Output.map(() => unreachableTeamId)),
        })
      : Convex.Project("Notes", { name: notesName });
    return { notesProjectId: notes.projectId };
  });

test.provider(
  "fails with ProjectTeamChanged when a teamId unresolved at planning names another team, and keeps the project",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const created = yield* stack.deploy(
        declareProjects(cloudSandbox, {
          renamed: false,
          notesTeamMoved: false,
        }),
      );
      const moved = declareProjects(cloudSandbox, {
        renamed: true,
        notesTeamMoved: true,
      });
      const unresolved = yield* stack.plan(moved);
      expect(Cloud.plannedActions(unresolved)).toMatchObject({
        Notes: "update",
      });
      const teamChanged = yield* renderStackFailure(stack.deploy(moved));
      expect(teamChanged).toContain("ProjectTeamChanged");
      const keptProject = yield* cloudSandbox.managementClient.getProject(
        created.notesProjectId,
      );
      expect(keptProject.teamId).toBe(cloudSandbox.teamId);
      expect(
        Cloud.countCalls(cloudSandbox.network.calls, "createProject"),
      ).toBe(2);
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
  "plans a changed team without calling Convex and otherwise asks only whether the project still exists, reads a project found only by its name as unowned, and manages it only by its saved ID",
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
      expect(cloudSandbox.network.calls).toEqual(["getProject", "getProject"]);
      cloudSandbox.network.reset();
      const read = Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: projectProps,
        output: undefined,
      });
      const found = yield* read;
      expect(Unowned.is(found)).toBe(true);
      expect(found).toMatchObject(savedAttributes(notes));
      const reconcile = (output: Project.ProjectAttributes | undefined) =>
        Cloud.reconcileThrough(provider)({
          ...resourceIdentity,
          news: projectProps,
          olds: projectProps,
          output,
          session: noopSession,
          bindings: [],
        });
      const refused = yield* Effect.flip(reconcile(undefined));
      expect(refused).toMatchObject({
        _tag: "OwnedBySomeoneElse",
        physicalName: notes.name,
      });
      const adopted = yield* reconcile(savedAttributes(notes));
      expect(adopted).toEqual(savedAttributes(notes));
      const foundAgain = yield* read;
      expect(Unowned.is(foundAgain)).toBe(true);
      const untouchedProject = yield* cloudSandbox.managementClient.getProject(
        notes.id,
      );
      expect(untouchedProject.tags).toEqual(notes.tags);
      expect(cloudSandbox.network.calls).toEqual([
        "getTokenDetails",
        "listProjects",
        "listProjects",
        "getProject",
        "listProjects",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
