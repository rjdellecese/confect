import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import { assert, expect } from "@effect/vitest";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as Cloud from "./Cloud.js";
import * as Functions from "./Functions.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

/**
 * The action that drift detection reports for each resource, by logical ID.
 */
const detectedActions = (stack: Cloud.Stack) =>
  Cloud.drift
    .detect(stack)
    .pipe(
      Effect.map((driftResult) =>
        Record.map(
          driftResult.resources,
          (resourceDrift) => resourceDrift.action,
        ),
      ),
    );

const deploymentNames = (
  cloudSandbox: Cloud.Sandbox,
  projectId: Convex.ProjectAttributes["projectId"],
) =>
  cloudSandbox.managementClient
    .listDeployments(projectId)
    .pipe(Effect.map(Array.map((deployment) => deployment.name)));

test.provider(
  "recreates a project deleted out of band under its name and team, after which a deploy changes nothing",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("drift");
      const declared = Convex.Project("Project", { name: projectName }).pipe(
        RemovalPolicy.destroy(),
      );
      const created = yield* stack.deploy(declared);
      const createdProject = yield* cloudSandbox.managementClient.getProject(
        created.projectId,
      );
      yield* cloudSandbox.managementClient.deleteProject(created.projectId);
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({ Project: "missing" });
      const repaired = yield* Cloud.drift.repair(stack);
      const recreated = repaired.resources.Project;
      assert(recreated !== undefined);
      expect(recreated.action).toBe("recreated");
      expect(recreated.attr).toMatchObject({
        teamId: cloudSandbox.teamId,
        name: projectName,
      });
      expect(recreated.attr).not.toMatchObject({
        projectId: created.projectId,
      });
      const namedProjects = yield* OutOfBand.projectsNamed(
        cloudSandbox,
        projectName,
      );
      expect(namedProjects).toEqual([
        expect.objectContaining({ tags: createdProject.tags }),
      ]);
      const repairedDetection = yield* detectedActions(stack);
      expect(repairedDetection).toEqual({ Project: "unchanged" });
      cloudSandbox.network.reset();
      const redeployed = yield* stack.deploy(declared);
      expect(redeployed).toEqual(recreated.attr);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "restores a project renamed out of band and records the slug that changed with it",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("drift");
      const created = yield* stack.deploy(
        Convex.Project("Project", { name: projectName }).pipe(
          RemovalPolicy.destroy(),
        ),
      );
      const editedSlug = cloudSandbox.projectName("edited");
      yield* cloudSandbox.managementClient.updateProject(created.projectId, {
        name: cloudSandbox.projectName("renamed"),
        slug: editedSlug,
      });
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({ Project: "drifted" });
      cloudSandbox.network.reset();
      const repaired = yield* Cloud.drift.repair(stack);
      expect(repaired.resources.Project).toMatchObject({
        action: "repaired",
        attr: {
          projectId: created.projectId,
          name: projectName,
          slug: editedSlug,
        },
      });
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "updateProject",
      ]);
      const restoredProject = yield* cloudSandbox.managementClient.getProject(
        created.projectId,
      );
      expect(restoredProject).toMatchObject({
        name: projectName,
        slug: editedSlug,
      });
      const repairedDetection = yield* detectedActions(stack);
      expect(repairedDetection).toEqual({ Project: "unchanged" });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "recreates a deployment deleted out of band under a new name, and restores one whose reference changed",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const declared = Effect.gen(function* () {
        const project = yield* Convex.Project("Project", {
          name: cloudSandbox.projectName("drift"),
        }).pipe(RemovalPolicy.destroy());
        return yield* Convex.Deployment("Deployment", {
          projectId: project.projectId,
          type: "prod",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
      });
      const created = yield* stack.deploy(declared);
      yield* cloudSandbox.managementClient.deleteDeployment(created.name);
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({ Project: "unchanged", Deployment: "missing" });
      const repaired = yield* Cloud.drift.repair(stack);
      const recreated = repaired.resources.Deployment;
      assert(recreated !== undefined);
      expect(recreated.action).toBe("recreated");
      expect(recreated.attr).toMatchObject({
        projectId: created.projectId,
        reference: "notes",
        type: "prod",
        region: created.region,
      });
      expect(recreated.attr).not.toMatchObject({ name: created.name });
      expect(recreated.attr).not.toMatchObject({ url: created.url });
      const recreatedDeployments = yield* deploymentNames(
        cloudSandbox,
        created.projectId,
      );
      expect(recreatedDeployments).toEqual([
        (recreated.attr as Convex.DeploymentAttributes).name,
      ]);
      const recreatedName = (recreated.attr as Convex.DeploymentAttributes)
        .name;
      yield* cloudSandbox.managementClient.updateDeployment(recreatedName, {
        reference: "changed",
      });
      const changed = yield* detectedActions(stack);
      expect(changed).toEqual({ Project: "unchanged", Deployment: "drifted" });
      cloudSandbox.network.reset();
      const restored = yield* Cloud.drift.repair(stack);
      expect(restored.resources.Deployment).toMatchObject({
        action: "repaired",
        attr: { name: recreatedName, reference: "notes" },
      });
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "updateDeployment",
      ]);
      const restoredDeployment =
        yield* cloudSandbox.managementClient.getDeployment(recreatedName);
      expect(restoredDeployment).toMatchObject({ reference: "notes" });
      cloudSandbox.network.reset();
      const redeployed = yield* stack.deploy(declared);
      expect(redeployed).toMatchObject({
        name: recreatedName,
        reference: "notes",
      });
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "recreates a project deleted with its deployment, whose recreation in the deleted project fails until the next deploy replaces it",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const declared = Effect.gen(function* () {
        const project = yield* Convex.Project("Project", {
          name: cloudSandbox.projectName("drift"),
        }).pipe(RemovalPolicy.destroy());
        return yield* Convex.Deployment("Deployment", {
          projectId: project.projectId,
          type: "prod",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
      });
      const created = yield* stack.deploy(declared);
      yield* cloudSandbox.managementClient.deleteProject(created.projectId);
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({ Project: "missing", Deployment: "missing" });
      const repaired = yield* Effect.exit(Cloud.drift.repair(stack));
      assert(Exit.isFailure(repaired));
      const repairFailure = Cause.pretty(repaired.cause);
      expect(repairFailure).toContain(
        "Resource 'Deployment' (Convex.Deployment) failed during create",
      );
      expect(repairFailure).toContain("The requested project does not exist");
      const projectRow = yield* Cloud.persisted(stack, "Project");
      const deploymentRow = yield* Cloud.persisted(stack, "Deployment");
      assert(projectRow !== undefined && "attr" in projectRow);
      assert(deploymentRow !== undefined && "attr" in deploymentRow);
      const recreatedProjectId = (projectRow.attr as Convex.ProjectAttributes)
        .projectId;
      expect(recreatedProjectId).not.toBe(created.projectId);
      expect(deploymentRow.attr).toEqual(created);
      const deploymentsBeforeDeploy = yield* deploymentNames(
        cloudSandbox,
        recreatedProjectId,
      );
      expect(deploymentsBeforeDeploy).toEqual([]);
      const plan = yield* stack.plan(declared);
      expect(plan.resources.Deployment?.action).toBe("replace");
      cloudSandbox.network.reset();
      const redeployed = yield* stack.deploy(declared);
      expect(redeployed).toMatchObject({
        projectId: recreatedProjectId,
        reference: "notes",
      });
      const deploymentsAfterDeploy = yield* deploymentNames(
        cloudSandbox,
        recreatedProjectId,
      );
      expect(deploymentsAfterDeploy).toEqual([redeployed.name]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployment",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

/**
 * Declares a project, its production deployment, a deploy key, a variable, and
 * a push that waits for the variable.
 */
const declareBackend = (
  cloudSandbox: Cloud.Sandbox,
  projectDirectory: string,
) =>
  Effect.gen(function* () {
    const project = yield* Convex.Project("Project", {
      name: cloudSandbox.projectName("drift"),
    }).pipe(RemovalPolicy.destroy());
    const deployment = yield* Convex.Deployment("Deployment", {
      projectId: project.projectId,
      type: "prod",
      reference: "notes",
    }).pipe(RemovalPolicy.destroy());
    const deployKey = yield* Convex.DeployKey("Key", {
      deployment,
      name: "ci",
      allowedActions: Confect.backendDeployKeyActions,
    });
    const token = yield* Convex.EnvironmentVariable("Token", {
      deployment,
      deployKey: deployKey.deployKey,
      name: "TOKEN",
      value: "managed",
    });
    const code = yield* Convex.Code("Code", {
      deployment: { name: deployment.name, url: token.url },
      deployKey: deployKey.deployKey,
      cwd: projectDirectory,
    });
    return {
      projectId: project.projectId,
      deployment: { name: deployment.name, url: deployment.url },
      keyId: deployKey.keyId,
      pushedTo: code.url,
    };
  });

test.provider(
  "recreates a deployment deleted outside the stack and, in the same deploy, issues its key, writes its variable, and pushes code there",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectDirectory = yield* Functions.makeProject;
      const declared = declareBackend(cloudSandbox, projectDirectory);
      const first = yield* stack.deploy(declared);
      const unchanged = yield* stack.plan(declared);
      expect(Cloud.plannedActions(unchanged)).toMatchObject({
        Project: "noop",
        Deployment: "noop",
        Key: "noop",
        Token: "noop",
      });
      yield* cloudSandbox.managementClient.deleteDeployment(
        first.deployment.name,
      );
      const plan = yield* stack.plan(declared);
      expect(Cloud.plannedActions(plan)).toMatchObject({
        Project: "noop",
        Deployment: "update",
      });
      const second = yield* stack.deploy(declared);
      expect(second.deployment.name).not.toBe(first.deployment.name);
      expect(second.pushedTo).toBe(second.deployment.url);
      expect(second.keyId).not.toBe(first.keyId);
      const secondToken = yield* Functions.readToken(second.pushedTo);
      expect(secondToken).toBe("managed");
      const settled = yield* stack.plan(declared);
      expect(Cloud.plannedActions(settled)).toMatchObject({
        Project: "noop",
        Deployment: "noop",
        Key: "noop",
        Token: "noop",
      });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "recreates a project deleted outside the stack and, in the same deploy, its deployment, key, variable, and code",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectDirectory = yield* Functions.makeProject;
      const declared = declareBackend(cloudSandbox, projectDirectory);
      const first = yield* stack.deploy(declared);
      yield* cloudSandbox.managementClient.deleteProject(first.projectId);
      const plan = yield* stack.plan(declared);
      expect(Cloud.plannedActions(plan)).toMatchObject({
        Project: "update",
        Deployment: "update",
      });
      const second = yield* stack.deploy(declared);
      expect(second.projectId).not.toBe(first.projectId);
      expect(second.deployment.name).not.toBe(first.deployment.name);
      expect(second.pushedTo).toBe(second.deployment.url);
      const recreatedDeployment =
        yield* cloudSandbox.managementClient.getDeployment(
          second.deployment.name,
        );
      expect(recreatedDeployment.projectId).toBe(second.projectId);
      const secondToken = yield* Functions.readToken(second.pushedTo);
      expect(secondToken).toBe("managed");
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "after drift recreates a deleted deployment, which it can't issue a key for, the next deploy replaces the key and variable there and pushes code to it",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectDirectory = yield* Functions.makeProject;
      const declared = declareBackend(cloudSandbox, projectDirectory);
      const first = yield* stack.deploy(declared);
      const firstToken = yield* Functions.readToken(first.pushedTo);
      expect(firstToken).toBe("managed");
      yield* cloudSandbox.managementClient.deleteDeployment(
        first.deployment.name,
      );
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({
        Project: "unchanged",
        Deployment: "missing",
        Key: "missing",
        Token: "skipped",
        Code: "skipped",
      });
      cloudSandbox.network.reset();
      const repaired = yield* Effect.exit(Cloud.drift.repair(stack));
      assert(Exit.isFailure(repaired));
      const repairFailure = Cause.pretty(repaired.cause);
      expect(repairFailure).toContain(
        "Resource 'Key' (Convex.DeployKey) failed during create",
      );
      expect(repairFailure).toContain(
        `The requested deployment ${first.deployment.name} does not exist`,
      );
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployment",
      ]);
      const deploymentRow = yield* Cloud.persisted(stack, "Deployment");
      assert(deploymentRow !== undefined && "attr" in deploymentRow);
      const recreatedDeployment =
        deploymentRow.attr as Convex.DeploymentAttributes;
      expect(recreatedDeployment.name).not.toBe(first.deployment.name);
      for (const staleLogicalId of ["Key", "Token", "Code"]) {
        const staleRow = yield* Cloud.persisted(stack, staleLogicalId);
        expect(staleRow).toMatchObject({
          status: "created",
          attr: expect.objectContaining({
            [staleLogicalId === "Key" ? "deploymentName" : "url"]:
              staleLogicalId === "Key"
                ? first.deployment.name
                : first.deployment.url,
          }),
        });
      }
      const plan = yield* stack.plan(declared);
      expect(Cloud.plannedActions(plan)).toEqual({
        Project: "noop",
        Deployment: "noop",
        Key: "replace",
        Token: "replace",
        Code: "replace",
      });
      const variableWrites: Array<{
        readonly deploymentName: string;
        readonly status: number;
      }> = [];
      cloudSandbox.network.reset();
      cloudSandbox.network.on(
        "updateEnvironmentVariables",
        (forward, request) =>
          forward.pipe(
            Effect.tap((response) =>
              Effect.sync(() =>
                variableWrites.push({
                  deploymentName: String.split(".")(
                    new URL(request.url).hostname,
                  )[0],
                  status: response.status,
                }),
              ),
            ),
          ),
      );
      const second = yield* stack.deploy(declared);
      expect(second.deployment.name).toBe(recreatedDeployment.name);
      expect(second.pushedTo).toBe(recreatedDeployment.url);
      expect(second.keyId).not.toBe(first.keyId);
      const [newVariableWrite, ...previousVariableUnsetAttempts] = [
        ...variableWrites,
      ];
      expect(newVariableWrite).toEqual({
        deploymentName: recreatedDeployment.name,
        status: 200,
      });
      assert.isTrue(
        Array.isReadonlyArrayNonEmpty(previousVariableUnsetAttempts),
      );
      expect(
        Array.every(
          previousVariableUnsetAttempts,
          (unsetAttempt) =>
            unsetAttempt.deploymentName === first.deployment.name,
        ),
      ).toBe(true);
      expect([200, 404]).toContain(
        Option.getOrUndefined(Array.last(previousVariableUnsetAttempts))
          ?.status,
      );
      expect(
        Array.every(
          Array.dropRight(previousVariableUnsetAttempts, 1),
          (retriedUnsetAttempt) => retriedUnsetAttempt.status === 503,
        ),
      ).toBe(true);
      const mutations = Cloud.mutations(cloudSandbox.network.calls);
      expect(
        Array.filter(
          mutations,
          (mutation) => mutation !== "updateEnvironmentVariables",
        ),
      ).toEqual(["createDeployKey"]);
      expect(Cloud.countCalls(mutations, "updateEnvironmentVariables")).toBe(
        variableWrites.length,
      );
      const secondToken = yield* Functions.readToken(second.pushedTo);
      expect(secondToken).toBe("managed");
      const keyNames = yield* OutOfBand.requestedKeyNames(
        cloudSandbox,
        recreatedDeployment.name,
      );
      expect(keyNames).toEqual(["ci"]);
      const environment = yield* OutOfBand.readEnvironment(
        cloudSandbox,
        second.deployment,
      );
      expect(environment).toEqual({ TOKEN: "managed" });
      const repairedDetection = yield* detectedActions(stack);
      expect(repairedDetection).toEqual({
        Project: "unchanged",
        Deployment: "unchanged",
        Key: "unchanged",
        Token: "skipped",
        Code: "skipped",
      });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  300_000,
);

test.provider(
  "reissues a deploy key revoked out of band, after which a deploy rewrites the variable with the new key",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const declared = Effect.gen(function* () {
        const deployKey = yield* Convex.DeployKey("Key", {
          deployment: target,
          name: "writer",
          allowedActions: ["deployment:env:write"],
        });
        yield* Convex.EnvironmentVariable("Token", {
          deployment: target,
          deployKey: deployKey.deployKey,
          name: "TOKEN",
          value: "managed",
        });
        return deployKey.keyId;
      });
      const issuedKeyId = yield* stack.deploy(declared);
      const [issuedKey] = yield* cloudSandbox.managementClient.listDeployKeys(
        target.name,
      );
      assert(issuedKey !== undefined);
      yield* cloudSandbox.managementClient.deleteDeployKey(target.name, {
        id: issuedKey.name,
      });
      const detected = yield* detectedActions(stack);
      expect(detected).toEqual({ Key: "missing", Token: "skipped" });
      cloudSandbox.network.reset();
      const repaired = yield* Cloud.drift.repair(stack);
      const reissued = repaired.resources.Key;
      assert(reissued !== undefined);
      expect(reissued.action).toBe("recreated");
      expect(reissued.attr).not.toMatchObject({ keyId: issuedKeyId });
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
      ]);
      const keyNames = yield* OutOfBand.requestedKeyNames(
        cloudSandbox,
        target.name,
      );
      expect(keyNames).toEqual(["writer"]);
      const plan = yield* stack.plan(declared);
      expect(plan.resources.Key?.action).toBe("noop");
      expect(plan.resources.Token?.action).toBe("update");
      cloudSandbox.network.reset();
      const redeployedKeyId = yield* stack.deploy(declared);
      expect(redeployedKeyId).toBe(
        (reissued.attr as Convex.DeployKeyAttributes).keyId,
      );
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "updateEnvironmentVariables",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
