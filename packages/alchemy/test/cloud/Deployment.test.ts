import * as Convex from "@confect/alchemy/Convex";
import * as Deployment from "@confect/alchemy/Deployment";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect } from "@effect/vitest";
import * as Provider from "alchemy/Provider";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import { noopSession } from "alchemy/Report";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

const resourceIdentity = {
  id: "Deployment",
  fqn: "Deployment",
  instanceId: "0123456789abcdef0123456789abcdef",
};

const notesReference = DeploymentReference.DeploymentReference.make("notes");

const probeBatchSize = 25;

const probeBatchLimit = 40;

/**
 * Returns whether Convex answers `TeamNotFound` for `candidateProjectId`, as it
 * does for a project of another team. The team's own projects, deleted
 * projects, and failed requests don't qualify.
 */
const belongsToAnotherTeam = (
  cloudSandbox: Cloud.Sandbox,
  candidateProjectId: ProjectId.ProjectId,
) =>
  cloudSandbox.managementClient.getProject(candidateProjectId).pipe(
    Effect.as(false),
    Effect.catchTag("NotFound", (notFoundError) =>
      Effect.succeed(notFoundError.code === "TeamNotFound"),
    ),
    Effect.orElseSucceed(() => false),
  );

/**
 * Finds a project of another team below `projectId`. Project IDs are global,
 * but concurrent runs fill the IDs just below a new project with the team's own
 * projects, live or deleted, so the search probes ever lower batches of IDs
 * concurrently until one answers `TeamNotFound`.
 */
const findUnreachableProjectId = (
  cloudSandbox: Cloud.Sandbox,
  projectId: ProjectId.ProjectId,
) =>
  Effect.gen(function* () {
    for (let batch = 0; batch < probeBatchLimit; batch += 1) {
      const candidateProjectIds = Array.filter(
        Array.makeBy(probeBatchSize, (offset) =>
          ProjectId.ProjectId.make(
            projectId - batch * probeBatchSize - offset - 1,
          ),
        ),
        (candidateProjectId) => candidateProjectId > 0,
      );
      const verdicts = yield* Effect.forEach(
        candidateProjectIds,
        (candidateProjectId) =>
          belongsToAnotherTeam(cloudSandbox, candidateProjectId),
        { concurrency: probeBatchSize },
      );
      const unreachableProjectId = Array.findFirst(
        Array.zip(candidateProjectIds, verdicts),
        ([, isUnreachable]) => isUnreachable,
      );
      if (Option.isSome(unreachableProjectId)) {
        return unreachableProjectId.value[0];
      }
    }
    return yield* Effect.die(
      "No project of another team is among the IDs below the test's project",
    );
  });

const deploymentHelpers = (cloudSandbox: Cloud.Sandbox) => ({
  createProject: (label: string) =>
    OutOfBand.createProject(cloudSandbox, label),
  createNotesDeployment: (projectId: ProjectId.ProjectId) =>
    Effect.gen(function* () {
      const deploymentProps = {
        projectId,
        type: "prod",
        reference: notesReference,
      } as const;
      const liveDeployment =
        yield* cloudSandbox.managementClient.createDeployment(projectId, {
          type: "prod",
          reference: notesReference,
        });
      if (liveDeployment.kind !== "cloud") {
        return yield* Effect.die("Expected a cloud deployment");
      }
      const savedAttributes: Convex.DeploymentAttributes = {
        projectId,
        name: liveDeployment.name,
        reference: liveDeployment.reference,
        type: liveDeployment.deploymentType,
        url: liveDeployment.deploymentUrl,
        region: liveDeployment.region,
      };
      return { liveDeployment, deploymentProps, savedAttributes };
    }),
});

test.provider(
  "counts a deployment as deleted only when its project confirms it",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { createProject } = deploymentHelpers(cloudSandbox);
      const projectId = yield* createProject("notes");
      const lookup = (
        deploymentName: DeploymentName.DeploymentName,
        savedProjectId = projectId,
      ) =>
        Deployment.lookupDeployment(cloudSandbox.interceptedManagementClient, {
          name: deploymentName,
          projectId: savedProjectId,
        }).pipe(Effect.map((deploymentLookup) => deploymentLookup._tag));
      const first = yield* cloudSandbox.managementClient.createDeployment(
        projectId,
        { type: "dev", reference: "first" },
      );
      const found = yield* lookup(first.name);
      yield* cloudSandbox.managementClient.deleteDeployment(first.name);
      const deleted = yield* lookup(first.name);
      const unreachableProjectId = yield* findUnreachableProjectId(
        cloudSandbox,
        projectId,
      );
      const hidden = yield* lookup(first.name, unreachableProjectId);
      const second = yield* cloudSandbox.managementClient.createDeployment(
        projectId,
        { type: "dev", reference: "second" },
      );
      cloudSandbox.network.on("getDeployment", Network.respond(404));
      const listed = yield* lookup(second.name);
      cloudSandbox.network.on("listDeployments", Network.respond(404));
      const unexplained = yield* lookup(second.name);
      cloudSandbox.network.on("getDeployment", undefined);
      cloudSandbox.network.on("listDeployments", undefined);
      yield* cloudSandbox.managementClient.deleteProject(projectId);
      const cascaded = yield* lookup(second.name);
      expect([found, deleted, hidden, listed, unexplained, cascaded]).toEqual([
        "Found",
        "Missing",
        "Inaccessible",
        "Found",
        "Inaccessible",
        "Missing",
      ]);
      expect(cloudSandbox.network.calls).toEqual([
        "getDeployment",
        ...Array.flatten(
          Array.replicate(["getDeployment", "listDeployments"] as const, 5),
        ),
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "finds nothing to recover from an interrupted create once its project is deleted",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Deployment);
      const { createProject, createNotesDeployment } =
        deploymentHelpers(cloudSandbox);
      const projectId = yield* createProject("notes");
      const { deploymentProps } = yield* createNotesDeployment(projectId);
      yield* cloudSandbox.managementClient.deleteProject(projectId);
      const recovered = yield* Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: deploymentProps,
        output: undefined,
      });
      expect(recovered).toBeUndefined();
      expect(cloudSandbox.network.calls).toEqual(["getProjectDeployment"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "refuses to delete a deployment that moved to another project",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Deployment);
      const { createProject, createNotesDeployment } =
        deploymentHelpers(cloudSandbox);
      const projectId = yield* createProject("notes");
      const otherProjectId = yield* createProject("other");
      const { liveDeployment, deploymentProps, savedAttributes } =
        yield* createNotesDeployment(projectId);
      yield* cloudSandbox.managementClient.transferDeployment(
        liveDeployment.name,
        { destinationProjectId: otherProjectId },
      );
      const error = yield* Cloud.deleteThrough(provider)({
        ...resourceIdentity,
        olds: deploymentProps,
        output: savedAttributes,
        session: noopSession,
        bindings: [],
      }).pipe(Effect.flip);
      expect(error).toMatchObject({
        _tag: "DeploymentIdentityChanged",
        deploymentName: liveDeployment.name,
        field: "projectId",
        current: `${otherProjectId}`,
        requested: `${projectId}`,
      });
      expect(cloudSandbox.network.calls).toEqual(["getDeployment"]);
      const remainingDeployment =
        yield* cloudSandbox.managementClient.getDeployment(liveDeployment.name);
      expect(remainingDeployment.projectId).toBe(otherProjectId);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "plans a moved deployment without calling Convex and otherwise asks only whether it still exists, and reads a moved deployment as an identity change and a deleted one as missing",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const provider = yield* Provider.findProvider(Convex.Deployment);
      const { createProject, createNotesDeployment } =
        deploymentHelpers(cloudSandbox);
      const projectId = yield* createProject("notes");
      const otherProjectId = yield* createProject("other");
      const { liveDeployment, deploymentProps, savedAttributes } =
        yield* createNotesDeployment(projectId);
      const plan = (declaredProps: Convex.DeploymentProps) =>
        Cloud.diffThrough(provider)({
          ...resourceIdentity,
          olds: deploymentProps,
          news: declaredProps,
          output: savedAttributes,
          oldBindings: [],
          newBindings: [],
        });
      const unchanged = yield* plan(deploymentProps);
      const moved = yield* plan({
        ...deploymentProps,
        projectId: otherProjectId,
      });
      expect([unchanged, moved]).toEqual([
        undefined,
        { action: "replace", deleteFirst: false },
      ]);
      expect(cloudSandbox.network.calls).toEqual(["getDeployment"]);
      cloudSandbox.network.reset();
      const read = Cloud.readThrough(provider)({
        ...resourceIdentity,
        olds: deploymentProps,
        output: savedAttributes,
      });
      const observed = yield* read;
      expect(observed).toEqual(savedAttributes);
      yield* cloudSandbox.managementClient.transferDeployment(
        liveDeployment.name,
        { destinationProjectId: otherProjectId },
      );
      const transferred = yield* Effect.flip(read);
      expect(transferred).toMatchObject({
        _tag: "DeploymentIdentityChanged",
        field: "projectId",
        current: `${otherProjectId}`,
        requested: `${projectId}`,
      });
      yield* cloudSandbox.managementClient.deleteDeployment(
        liveDeployment.name,
      );
      const deleted = yield* read;
      expect(deleted).toBeUndefined();
      expect(cloudSandbox.network.calls).toEqual([
        "getDeployment",
        "getDeployment",
        "getDeployment",
        "listDeployments",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

/**
 * Two projects with generated names and a deployment in one of them, all
 * deleted when removed. When `secondMoved` is true, the second project moves to
 * a new logical ID, which renames it to the name generated for that ID.
 */
const declareProjectsAndDeployment = (options: {
  readonly deploymentProject: "First" | "Second";
  readonly secondName?: string;
  readonly secondMoved?: boolean;
}) =>
  Effect.gen(function* () {
    const first = yield* Convex.Project("First", {}).pipe(
      RemovalPolicy.destroy(),
    );
    const second = yield* Convex.Project(
      options.secondMoved === true ? "MovedSecond" : "Second",
      options.secondName === undefined ? {} : { name: options.secondName },
    ).pipe(
      options.secondMoved === true ? Rename.renamedFrom("Second") : identity,
      RemovalPolicy.destroy(),
    );
    const deployment = yield* Convex.Deployment("Deployment", {
      projectId:
        options.deploymentProject === "First"
          ? first.projectId
          : second.projectId,
      type: "prod",
      reference: "notes",
    }).pipe(RemovalPolicy.destroy());
    return {
      firstProjectId: first.projectId,
      secondProjectId: second.projectId,
      deploymentName: deployment.name,
    };
  });

for (const change of ["rename", "move"] as const) {
  test.provider(
    `keeps the deployment of a project whose ${change === "rename" ? "rename" : "move to a new logical ID"} Convex refused on every attempt, planning ${change === "rename" ? "no change" : "an update"} for it on the next deploy`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const changed =
          change === "rename"
            ? declareProjectsAndDeployment({
                deploymentProject: "Second",
                secondName: cloudSandbox.projectName("renamed"),
              })
            : declareProjectsAndDeployment({
                deploymentProject: "Second",
                secondMoved: true,
              });
        const created = yield* stack.deploy(
          declareProjectsAndDeployment({ deploymentProject: "Second" }),
        );
        cloudSandbox.network.on(
          "updateProject",
          Network.respond(500, "Internal"),
        );
        const refusedChange = yield* renderStackFailure(stack.deploy(changed));
        expect(refusedChange).toContain("InternalServerError");
        cloudSandbox.network.on("updateProject", undefined);
        const resumed = yield* stack.plan(changed);
        expect(Cloud.plannedActions(resumed)).toMatchObject({
          Deployment: change === "rename" ? "noop" : "update",
        });
        const deployed = yield* stack.deploy(changed);
        expect(deployed).toEqual(created);
        const deployments =
          yield* cloudSandbox.managementClient.listDeployments(
            created.secondProjectId,
          );
        expect(Array.map(deployments, (deployment) => deployment.name)).toEqual(
          [created.deploymentName],
        );
        expect([
          Cloud.countCalls(cloudSandbox.network.calls, "createDeployment"),
          Cloud.countCalls(cloudSandbox.network.calls, "deleteDeployment"),
        ]).toEqual([1, 0]);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "fails with DeploymentIdentityChanged when a project ID unresolved at planning names another project, and replaces the deployment on the next deploy",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const created = yield* stack.deploy(
        declareProjectsAndDeployment({ deploymentProject: "First" }),
      );
      cloudSandbox.network.on(
        "updateProject",
        Network.respond(500, "Internal"),
      );
      const refusedMove = yield* renderStackFailure(
        stack.deploy(
          declareProjectsAndDeployment({
            deploymentProject: "First",
            secondMoved: true,
          }),
        ),
      );
      expect(refusedMove).toContain("InternalServerError");
      cloudSandbox.network.on("updateProject", undefined);
      const transferred = declareProjectsAndDeployment({
        deploymentProject: "Second",
        secondMoved: true,
      });
      const unresolved = yield* stack.plan(transferred);
      expect(Cloud.plannedActions(unresolved)).toMatchObject({
        Deployment: "update",
      });
      const identityChanged = yield* renderStackFailure(
        stack.deploy(transferred),
      );
      expect(identityChanged).toContain("DeploymentIdentityChanged");
      const keptDeployment = yield* cloudSandbox.managementClient.getDeployment(
        created.deploymentName,
      );
      expect(keptDeployment.projectId).toBe(created.firstProjectId);
      const resolved = yield* stack.plan(transferred);
      expect(Cloud.plannedActions(resolved)).toMatchObject({
        Deployment: "replace",
      });
      const replaced = yield* stack.deploy(transferred);
      expect(replaced.deploymentName).not.toBe(created.deploymentName);
      const secondProjectDeployments =
        yield* cloudSandbox.managementClient.listDeployments(
          created.secondProjectId,
        );
      expect(
        Array.map(secondProjectDeployments, (deployment) => deployment.name),
      ).toEqual([replaced.deploymentName]);
      expect([
        Cloud.countCalls(cloudSandbox.network.calls, "createDeployment"),
        Cloud.countCalls(cloudSandbox.network.calls, "deleteDeployment"),
      ]).toEqual([2, 1]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
