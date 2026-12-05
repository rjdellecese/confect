import { Convex } from "@confect/alchemy";
import type * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import { assert, expect } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import { createPhysicalName } from "alchemy/PhysicalName";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import { State } from "alchemy/State";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Stream from "effect/Stream";
import * as Network from "../fixtures/Network.js";
import { vi } from "vitest";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

const unreachableTeamId = TeamId.TeamId.make(1);

const teamProjects = (
  cloudSandbox: Cloud.Sandbox,
  projectIds: ReadonlyArray<ProjectId.ProjectId>,
) =>
  cloudSandbox.managementClient.streamProjects(cloudSandbox.teamId).pipe(
    Stream.filter((project) => Array.contains(projectIds, project.id)),
    Stream.runCollect,
  );

const createNamedProject = (cloudSandbox: Cloud.Sandbox, projectName: string) =>
  cloudSandbox.managementClient
    .createProject(cloudSandbox.teamId, { projectName })
    .pipe(Effect.map((createdProject) => createdProject.projectId));

/**
 * The name that Convex.Project generates for a resource with `logicalId` and
 * `instanceId` in the scratch stack.
 */
const generatedProjectName = (logicalId: string, instanceId: string) =>
  createPhysicalName({
    id: logicalId,
    instanceId,
    maxLength: 64,
    lowercase: true,
  });

/**
 * The reference that Convex.Deployment generates for a resource with
 * `logicalId` and `instanceId` in the scratch stack.
 */
const generatedDeploymentReference = (logicalId: string, instanceId: string) =>
  createPhysicalName({
    id: logicalId,
    instanceId,
    maxLength: 100,
    lowercase: true,
    forbiddenPrefixes: ["local-"],
  });

/**
 * The instance ID that the scratch stack persists for `fullyQualifiedName`.
 */
const persistedInstanceId = (
  stack: Parameters<typeof Cloud.persisted>[0],
  fullyQualifiedName: string,
) =>
  Cloud.persisted(stack, fullyQualifiedName).pipe(
    Effect.flatMap((resourceState) =>
      resourceState !== undefined && "instanceId" in resourceState
        ? Effect.succeed(resourceState.instanceId)
        : Effect.die(`Expected a persisted ${fullyQualifiedName}`),
    ),
  );

test.provider(
  "provisions linked cloud resources in the access token's team, revokes the key, retains data, and refuses to take it back without adoption",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const provision = (destroy = false) =>
        Effect.gen(function* () {
          const removal = destroy ? RemovalPolicy.destroy() : identity;
          const project = yield* Convex.Project("Project", {
            name: projectName,
          }).pipe(removal);
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
            reference: "production-notes",
            region: "aws-eu-west-1",
          }).pipe(removal);
          yield* Convex.DeployKey("Key", {
            deployment,
            name: "writer",
            allowedActions: ["deployment:deploy"],
          });
          return {
            projectId: project.projectId,
            teamId: project.teamId,
            deployment: { name: deployment.name, url: deployment.url },
          };
        });
      yield* stack.plan(provision());
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([]);
      const { projectId, teamId, deployment } =
        yield* stack.deploy(provision());
      expect(teamId).toBe(cloudSandbox.teamId);
      expect(deployment.url).toMatch(
        /^https:\/\/[a-z]+-[a-z]+-\d+\.eu-west-1\.convex\.cloud$/u,
      );
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
        "createDeployment",
        "createDeployKey",
      ]);
      expect(
        Cloud.countCalls(cloudSandbox.network.calls, "getTokenDetails"),
      ).toBe(1);
      const issuedKeys = yield* cloudSandbox.managementClient.listDeployKeys(
        deployment.name,
      );
      expect(
        Array.map(issuedKeys, (issuedKey) => issuedKey.allowedActions),
      ).toEqual([["deployment:deploy"]]);
      const callsBeforeRedeploy = cloudSandbox.network.calls.length;
      yield* stack.deploy(provision());
      expect(cloudSandbox.network.calls).toHaveLength(callsBeforeRedeploy);
      yield* stack.deploy(Effect.void);
      expect(Cloud.mutations(cloudSandbox.network.calls).at(-1)).toBe(
        "deleteDeployKey",
      );
      const keysAfterRemoval =
        yield* cloudSandbox.managementClient.listDeployKeys(deployment.name);
      expect(keysAfterRemoval).toEqual([]);
      const retainedProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(retainedProject.name).toBe(projectName);
      const retainedDeployment =
        yield* cloudSandbox.managementClient.getDeployment(deployment.name);
      expect(retainedDeployment.name).toBe(deployment.name);
      const refused = yield* renderStackFailure(stack.deploy(provision()));
      expect(refused).toContain("OwnedBySomeoneElse");
      yield* stack.deploy(provision(true).pipe(adopt()));
      yield* stack.deploy(Effect.void);
      expect(Cloud.mutations(cloudSandbox.network.calls).slice(-3)).toEqual([
        "deleteDeployKey",
        "deleteDeployment",
        "deleteProject",
      ]);
      const remainingProjects = yield* teamProjects(cloudSandbox, [projectId]);
      expect(remainingProjects).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "refuses an ambiguous project, and plans a replacement for a changed team, project, type, or region without calling Convex",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const projectId = yield* createNamedProject(cloudSandbox, projectName);
      const existingDeployment =
        yield* cloudSandbox.managementClient.createDeployment(projectId, {
          type: "prod",
          reference: "production-notes",
          region: "aws-eu-west-1",
        });
      const duplicateProjectId = yield* createNamedProject(
        cloudSandbox,
        projectName,
      );
      const declare = (
        changes: {
          readonly teamId?: TeamId.TeamId;
          readonly projectId?: ProjectId.ProjectId;
          readonly type?: "prod" | "dev";
          readonly region?: "aws-eu-west-1" | "aws-us-east-1";
        } = {},
      ) =>
        Effect.gen(function* () {
          const project = yield* Convex.Project(
            "Project",
            changes.teamId === undefined
              ? { name: projectName }
              : { teamId: changes.teamId, name: projectName },
          );
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId: changes.projectId ?? project.projectId,
            type: changes.type ?? "prod",
            reference: "production-notes",
            region: changes.region ?? "aws-eu-west-1",
          });
          yield* Convex.DeployKey("Key", {
            deployment,
            name: "writer",
            allowedActions: ["deployment:deploy"],
          });
        }).pipe(adopt());
      const ambiguous = yield* renderStackFailure(stack.plan(declare()));
      expect(ambiguous).toContain("AmbiguousProject");
      yield* cloudSandbox.managementClient.deleteProject(duplicateProjectId);
      yield* stack.deploy(declare());
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "updateProject",
        "createDeployKey",
      ]);
      const callsBeforePlanning = cloudSandbox.network.calls.length;
      const plans = yield* Effect.forEach(
        [
          { teamId: unreachableTeamId },
          { projectId: duplicateProjectId },
          { type: "dev" },
          { region: "aws-us-east-1" },
        ] as const,
        (changes) =>
          stack.plan(declare(changes)).pipe(Effect.map(Cloud.plannedActions)),
        { concurrency: 1 },
      );
      expect(plans).toEqual([
        { Project: "replace", Deployment: "replace", Key: "replace" },
        { Project: "noop", Deployment: "replace", Key: "replace" },
        { Project: "noop", Deployment: "replace", Key: "replace" },
        { Project: "noop", Deployment: "replace", Key: "replace" },
      ]);
      expect(cloudSandbox.network.calls).toHaveLength(callsBeforePlanning);
      const unchangedDeployment =
        yield* cloudSandbox.managementClient.getDeployment(
          existingDeployment.name,
        );
      expect(unchangedDeployment).toMatchObject({
        reference: "production-notes",
      });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const keyNaming of ["named", "generated"] as const) {
  test.provider(
    `replaces a ${keyNaming} key whose permissions change, ${keyNaming === "named" ? "revoking the old key before issuing the new one" : "issuing the new key before revoking the old one"}`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const projectId = yield* OutOfBand.createProject(cloudSandbox, "keys");
        const deployment =
          yield* cloudSandbox.managementClient.createDeployment(projectId, {
            type: "prod",
          });
        const declareKey = (
          allowedAction: "deployment:deploy" | "deployment:env:write",
        ) =>
          Convex.DeployKey(
            "Key",
            keyNaming === "named"
              ? {
                  deployment: { name: deployment.name },
                  name: "writer",
                  allowedActions: [allowedAction],
                }
              : {
                  deployment: { name: deployment.name },
                  allowedActions: [allowedAction],
                },
          );
        const issued = yield* stack.deploy(declareKey("deployment:deploy"));
        const replaced = yield* stack.deploy(
          declareKey("deployment:env:write"),
        );
        expect(replaced.keyId).not.toBe(issued.keyId);
        expect(OutOfBand.requestedKeyName(replaced.name)).toBe(
          keyNaming === "named"
            ? "writer"
            : yield* createPhysicalName({
                id: "Key",
                instanceId: yield* persistedInstanceId(stack, "Key"),
                lowercase: true,
              }),
        );
        expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual(
          keyNaming === "named"
            ? ["createDeployKey", "deleteDeployKey", "createDeployKey"]
            : ["createDeployKey", "createDeployKey", "deleteDeployKey"],
        );
        const deploymentKeys =
          yield* cloudSandbox.managementClient.listDeployKeys(deployment.name);
        expect(deploymentKeys).toEqual([
          expect.objectContaining({
            id: replaced.keyId,
            allowedActions: ["deployment:env:write"],
          }),
        ]);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "keeps a key whose saved secret is lost until removal, which it refuses without revoking anything",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectId = yield* OutOfBand.createProject(cloudSandbox, "keys");
      const deployment = yield* cloudSandbox.managementClient.createDeployment(
        projectId,
        { type: "prod" },
      );
      const declared = Convex.DeployKey("Key", {
        deployment: { name: deployment.name },
        name: "writer",
      });
      const issued = yield* stack.deploy(declared);
      const state = yield* yield* State;
      const keyState = yield* Cloud.persisted(stack, "Key");
      assert(keyState !== undefined && "attr" in keyState);
      yield* state.set({
        stack: stack.name,
        stage: stack.stage,
        fqn: "Key",
        value: {
          ...keyState,
          attr: { ...keyState.attr, deployKey: undefined },
        },
      });
      yield* stack.deploy(declared);
      const refused = yield* renderStackFailure(stack.deploy(Effect.void));
      expect(refused).toContain("missing saved secret");
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
      ]);
      const remainingKeys = yield* cloudSandbox.managementClient.listDeployKeys(
        deployment.name,
      );
      expect(
        Array.map(remainingKeys, (remainingKey) => remainingKey.id),
      ).toEqual([issued.keyId]);
      yield* cloudSandbox.managementClient.deleteDeployKey(deployment.name, {
        id: issued.deployKey,
      });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "manages an existing project or deployment only with adoption and refuses an ambiguous project",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const projectId = yield* createNamedProject(cloudSandbox, projectName);
      const existingDeployment =
        yield* cloudSandbox.managementClient.createDeployment(projectId, {
          type: "prod",
          reference: "notes",
        });
      const existingProject = Convex.Project("Project", {
        name: projectName,
      }).pipe(Effect.map((project) => project.projectId));
      const existingDeploymentDeclaration = Convex.Deployment("Deployment", {
        projectId,
        type: "prod",
        reference: "notes",
      }).pipe(Effect.map((deployment) => deployment.name));
      const unownedProject = yield* renderStackFailure(
        stack.plan(existingProject),
      );
      expect(unownedProject).toContain("OwnedBySomeoneElse");
      const unownedDeployment = yield* renderStackFailure(
        stack.plan(existingDeploymentDeclaration),
      );
      expect(unownedDeployment).toContain("OwnedBySomeoneElse");
      const adopted = yield* stack.deploy(
        Effect.all([existingProject, existingDeploymentDeclaration], {
          concurrency: 1,
        }).pipe(adopt()),
      );
      expect(adopted).toEqual([projectId, existingDeployment.name]);
      yield* createNamedProject(cloudSandbox, projectName);
      yield* stack.destroy();
      const ambiguous = yield* renderStackFailure(
        stack.plan(existingProject.pipe(adopt())),
      );
      expect(ambiguous).toContain("AmbiguousProject");
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "updateProject",
      ]);
      const adoptedProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(adoptedProject.tags).toEqual([
        expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const lostOperation of ["createProject", "createDeployment"] as const) {
  test.provider(
    `finds a resource whose ${lostOperation} response was lost by its generated name, ${lostOperation === "createProject" ? "resuming the tagged project" : "refusing the untagged deployment without adoption"}`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const generated = Effect.gen(function* () {
          const project = yield* Convex.Project("Project", {}).pipe(
            RemovalPolicy.destroy(),
          );
          yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
          }).pipe(RemovalPolicy.destroy());
          return project.projectId;
        });
        cloudSandbox.network.on(lostOperation, Network.loseResponse);
        const interrupted = yield* renderStackFailure(stack.deploy(generated));
        expect(interrupted).toContain("TransportError");
        cloudSandbox.network.on(lostOperation, undefined);
        if (lostOperation === "createProject") {
          yield* stack.deploy(generated);
        } else {
          const retried = yield* renderStackFailure(stack.deploy(generated));
          expect(retried).toContain("OwnedBySomeoneElse");
        }
        expect(
          Cloud.countCalls(cloudSandbox.network.calls, lostOperation),
        ).toBe(1);
        const projectState = yield* Cloud.persisted(stack, "Project");
        assert(projectState !== undefined && "attr" in projectState);
        const { projectId } = projectState.attr as Convex.ProjectAttributes;
        const project =
          yield* cloudSandbox.managementClient.getProject(projectId);
        const projectInstanceId = yield* persistedInstanceId(stack, "Project");
        const expectedProjectName = yield* generatedProjectName(
          "Project",
          projectInstanceId,
        );
        expect(project.name).toBe(expectedProjectName);
        const deployments =
          yield* cloudSandbox.managementClient.listDeployments(projectId);
        const deploymentInstanceId = yield* persistedInstanceId(
          stack,
          "Deployment",
        );
        const expectedReference = yield* generatedDeploymentReference(
          "Deployment",
          deploymentInstanceId,
        );
        expect(
          Array.map(deployments, (deployment) =>
            deployment.kind === "cloud" ? deployment.reference : undefined,
          ),
        ).toEqual([expectedReference]);
        if (lostOperation === "createDeployment") {
          yield* stack.deploy(generated.pipe(adopt()));
        }
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "finishes destroying a deployment and project after losing their delete responses",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectId = yield* stack.deploy(
        Effect.gen(function* () {
          const project = yield* Convex.Project("Project", {
            name: cloudSandbox.projectName("notes"),
          }).pipe(RemovalPolicy.destroy());
          yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
            reference: "notes",
          }).pipe(RemovalPolicy.destroy());
          return project.projectId;
        }),
      );
      cloudSandbox.network.on("deleteDeployment", Network.loseResponse);
      cloudSandbox.network.on("deleteProject", Network.loseResponse);
      const first = yield* renderStackFailure(stack.deploy(Effect.void));
      const second = yield* renderStackFailure(stack.deploy(Effect.void));
      yield* stack.deploy(Effect.void);
      expect([first, second]).toEqual([
        expect.stringContaining("TransportError"),
        expect.stringContaining("TransportError"),
      ]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
        "createDeployment",
        "deleteDeployment",
        "deleteProject",
      ]);
      const remainingProjects = yield* teamProjects(cloudSandbox, [projectId]);
      expect(remainingProjects).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

/**
 * A generated project and deployment, declared under new logical IDs that move
 * the old ones when `moved` is true.
 */
const declareNotes = (moved: boolean) =>
  Effect.gen(function* () {
    const project = yield* Convex.Project(
      moved ? "MovedProject" : "Project",
      {},
    ).pipe(
      moved ? Rename.renamedFrom("Project") : identity,
      RemovalPolicy.destroy(),
    );
    const deployment = yield* Convex.Deployment(
      moved ? "MovedDeployment" : "Deployment",
      { projectId: project.projectId, type: "prod" },
    ).pipe(
      moved ? Rename.renamedFrom("Deployment") : identity,
      RemovalPolicy.destroy(),
    );
    return {
      projectId: project.projectId,
      deploymentName: deployment.name,
    };
  });

test.provider(
  "renames a project and deployment whose logical IDs move to the names generated for their new IDs, and tags the project for its new ID",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { projectId, deploymentName } = yield* stack.deploy(
        declareNotes(false),
      );
      const projectInstanceId = yield* persistedInstanceId(stack, "Project");
      const deploymentInstanceId = yield* persistedInstanceId(
        stack,
        "Deployment",
      );
      const managedProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      const generatedName = yield* generatedProjectName(
        "Project",
        projectInstanceId,
      );
      expect(managedProject.name).toBe(generatedName);
      cloudSandbox.network.reset();
      const moved = yield* OutOfBand.retryInternalServerError(
        stack.deploy(declareNotes(true)),
      );
      expect(moved).toEqual({ projectId, deploymentName });
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual(
        expect.arrayContaining(["updateProject", "updateDeployment"]),
      );
      const movedProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(movedProject).toMatchObject({
        name: yield* generatedProjectName("MovedProject", projectInstanceId),
        slug: managedProject.slug,
        tags: [expect.stringMatching(/^alchemy-[\da-f]{24}$/u)],
      });
      expect(movedProject.tags).not.toEqual(managedProject.tags);
      const movedDeployment =
        yield* cloudSandbox.managementClient.getDeployment(deploymentName);
      expect(movedDeployment).toMatchObject({
        name: deploymentName,
        reference: yield* generatedDeploymentReference(
          "MovedDeployment",
          deploymentInstanceId,
        ),
      });
      cloudSandbox.network.reset();
      yield* stack.deploy(declareNotes(true));
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "refuses to adopt or destroy a deployment with the requested reference in another region",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectId = yield* OutOfBand.createProject(cloudSandbox, "notes");
      const existingDeployment =
        yield* cloudSandbox.managementClient.createDeployment(projectId, {
          type: "prod",
          reference: "notes",
        });
      const refused = yield* renderStackFailure(
        stack.deploy(
          Convex.Deployment("Deployment", {
            projectId,
            type: "prod",
            reference: "notes",
            region: "aws-eu-west-1",
          }).pipe(adopt(), Effect.asVoid),
        ),
      );
      expect(refused).toContain(
        "BadRequest: A deployment with the reference 'notes' already exists",
      );
      yield* stack.deploy(Effect.void);
      const deployments =
        yield* cloudSandbox.managementClient.listDeployments(projectId);
      expect(Array.map(deployments, (deployment) => deployment.name)).toEqual([
        existingDeployment.name,
      ]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployment",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "generates distinct Convex names for each resource kind and each new instance",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const unnamed = Effect.gen(function* () {
        const project = yield* Convex.Project("Project", {}).pipe(
          RemovalPolicy.destroy(),
        );
        const deployment = yield* Convex.Deployment("Deployment", {
          projectId: project.projectId,
          type: "prod",
        }).pipe(RemovalPolicy.destroy());
        const deployKey = yield* Convex.DeployKey("Key", { deployment });
        return {
          projectId: project.projectId,
          deploymentName: deployment.name,
          keyName: deployKey.name,
        };
      });
      const deployNames = Effect.gen(function* () {
        const { projectId, deploymentName, keyName } =
          yield* stack.deploy(unnamed);
        const project =
          yield* cloudSandbox.managementClient.getProject(projectId);
        const convexDeployment =
          yield* cloudSandbox.managementClient.getDeployment(deploymentName);
        const projectInstanceId = yield* persistedInstanceId(stack, "Project");
        const deploymentInstanceId = yield* persistedInstanceId(
          stack,
          "Deployment",
        );
        const keyInstanceId = yield* persistedInstanceId(stack, "Key");
        const expected = [
          yield* generatedProjectName("Project", projectInstanceId),
          yield* generatedDeploymentReference(
            "Deployment",
            deploymentInstanceId,
          ),
          yield* createPhysicalName({
            id: "Key",
            instanceId: keyInstanceId,
            lowercase: true,
          }),
        ];
        const actual = [
          project.name,
          convexDeployment.kind === "cloud" ? convexDeployment.reference : "",
          OutOfBand.requestedKeyName(keyName),
        ];
        expect(actual).toEqual(expected);
        return actual;
      });
      const firstNames = yield* deployNames;
      yield* stack.destroy();
      const secondNames = yield* deployNames;
      expect(new Set([...firstNames, ...secondNames]).size).toBe(6);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "sends Convex a valid deployment reference for an all-numeric instance ID",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectId = yield* OutOfBand.createProject(cloudSandbox, "numeric");
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
            if (array !== null) {
              new Uint8Array(
                array.buffer,
                array.byteOffset,
                array.byteLength,
              ).fill(0x12);
            }
            return array;
          }),
        ),
        (randomValues) => Effect.sync(() => randomValues.mockRestore()),
      );
      yield* stack.deploy(
        Convex.Deployment("Deployment", { projectId, type: "prod" }).pipe(
          RemovalPolicy.destroy(),
          Effect.asVoid,
        ),
      );
      const deploymentInstanceId = yield* persistedInstanceId(
        stack,
        "Deployment",
      );
      expect(deploymentInstanceId).toMatch(/^\d+$/u);
      const expectedReference = yield* generatedDeploymentReference(
        "Deployment",
        deploymentInstanceId,
      );
      const deployments =
        yield* cloudSandbox.managementClient.listDeployments(projectId);
      const references = Array.map(deployments, (deployment) =>
        deployment.kind === "cloud" ? deployment.reference : "",
      );
      expect(references).toEqual([expectedReference]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
