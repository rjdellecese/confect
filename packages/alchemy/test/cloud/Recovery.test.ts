import * as Convex from "@confect/alchemy/Convex";
import * as TeamId from "@confect/platform/TeamId";
import { assert, expect } from "@effect/vitest";
import { AdoptPolicy, adopt } from "alchemy/AdoptPolicy";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as Order from "effect/Order";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";
import * as Functions from "./Functions.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

const unreachableTeamId = TeamId.TeamId.make(1);

const sortedKeyIds = (
  cloudSandbox: Cloud.Sandbox,
  target: OutOfBand.DeploymentTarget,
) =>
  cloudSandbox.managementClient.listDeployKeys(target.name).pipe(
    Effect.map((issuedKeys) =>
      Array.sort(
        Array.map(issuedKeys, (issuedKey) => issuedKey.id),
        Order.Number,
      ),
    ),
  );

test.provider(
  "refuses a key whose create response was lost, with or without adoption, until the unreceived key is revoked",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      yield* OutOfBand.issueDeployKey(cloudSandbox, target.name, "ci");
      const preexistingKeyIds = yield* sortedKeyIds(cloudSandbox, target);
      cloudSandbox.network.on("createDeployKey", Network.loseResponse);
      const declared = Convex.DeployKey("Key", { deployment: target }).pipe(
        Effect.asVoid,
      );
      const lost = yield* renderStackFailure(stack.deploy(declared));
      expect(lost).toContain("TransportError");
      cloudSandbox.network.on("createDeployKey", undefined);
      const keyIdsAfterLoss = yield* sortedKeyIds(cloudSandbox, target);
      const unreceivedKeyIds = Array.difference(
        keyIdsAfterLoss,
        preexistingKeyIds,
      );
      expect(unreceivedKeyIds).toHaveLength(1);
      const refused = yield* renderStackFailure(stack.deploy(declared));
      expect(refused).toContain("OwnedBySomeoneElse");
      const adopted = yield* renderStackFailure(
        stack.deploy(declared.pipe(adopt())),
      );
      expect(adopted).toContain("Cannot adopt the deploy key");
      const issuedKeys = yield* cloudSandbox.managementClient.listDeployKeys(
        target.name,
      );
      const unreceivedKey = Array.findFirst(issuedKeys, (issuedKey) =>
        Array.contains(unreceivedKeyIds, issuedKey.id),
      );
      assert(unreceivedKey._tag === "Some");
      yield* cloudSandbox.managementClient.deleteDeployKey(target.name, {
        id: unreceivedKey.value.name,
      });
      yield* stack.deploy(declared);
      yield* stack.deploy(Effect.void);
      const keyIdsAfterRemoval = yield* sortedKeyIds(cloudSandbox, target);
      expect(keyIdsAfterRemoval).toEqual(preexistingKeyIds);
      expect([
        Cloud.countCalls(cloudSandbox.network.calls, "createDeployKey"),
        Cloud.countCalls(cloudSandbox.network.calls, "deleteDeployKey"),
      ]).toEqual([2, 1]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "fails without issuing another key while Convex cannot list the keys of a deployment whose key create response was lost",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const declared = Convex.DeployKey("Key", {
        deployment: target,
        name: "ci",
      }).pipe(Effect.asVoid);
      cloudSandbox.network.on("createDeployKey", Network.loseResponse);
      const lost = yield* renderStackFailure(stack.deploy(declared));
      expect(lost).toContain("TransportError");
      cloudSandbox.network.on("createDeployKey", undefined);
      cloudSandbox.network.on("listDeployKeys", Network.respond(503));
      const unlisted = yield* renderStackFailure(stack.deploy(declared));
      expect(unlisted).toContain("ServiceUnavailable");
      expect(
        Cloud.countCalls(cloudSandbox.network.calls, "createDeployKey"),
      ).toBe(1);
      cloudSandbox.network.on("listDeployKeys", undefined);
      const keyNames = yield* OutOfBand.requestedKeyNames(
        cloudSandbox,
        target.name,
      );
      expect(keyNames).toEqual(["ci"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const next of ["retry", "destroy"] as const) {
  test.provider(
    `${next === "retry" ? "retries" : "destroys"} a deploy key whose unavailable create left no key`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
        yield* OutOfBand.issueDeployKey(cloudSandbox, target.name, "ci");
        cloudSandbox.network.on("createDeployKey", Network.respond(503));
        const declared = Convex.DeployKey("Key", { deployment: target }).pipe(
          Effect.asVoid,
        );
        const unavailableKey = yield* renderStackFailure(
          stack.deploy(declared),
        );
        expect(unavailableKey).toContain("ServiceUnavailable");
        cloudSandbox.network.on("createDeployKey", undefined);
        if (next === "retry") {
          yield* stack.deploy(declared);
        }
        yield* stack.deploy(Effect.void);
        expect([
          Cloud.countCalls(cloudSandbox.network.calls, "createDeployKey"),
          Cloud.countCalls(cloudSandbox.network.calls, "deleteDeployKey"),
        ]).toEqual(next === "retry" ? [2, 1] : [1, 0]);
        const remainingKeyNames = yield* OutOfBand.requestedKeyNames(
          cloudSandbox,
          target.name,
        );
        expect(remainingKeyNames).toEqual(["ci"]);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "destroys after refusing to adopt a deployment of another type",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const projectId = yield* OutOfBand.createProject(cloudSandbox, "notes");
      const production = yield* OutOfBand.createDeployment(
        cloudSandbox,
        projectId,
        "notes",
      );
      const declared = Effect.gen(function* () {
        const declaredProject = yield* Convex.Project("Project", {
          name: projectName,
        });
        yield* Convex.Deployment("Deployment", {
          projectId: declaredProject.projectId,
          type: "dev",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
      }).pipe(adopt());
      const mismatch = yield* renderStackFailure(stack.deploy(declared));
      expect(mismatch).toContain(
        "DeploymentReferenceAlreadyExists: A deployment with the reference 'notes' already exists",
      );
      yield* stack.deploy(Effect.void);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createDeployment",
      ]);
      const deployments =
        yield* cloudSandbox.managementClient.listDeployments(projectId);
      expect(Array.map(deployments, (deployment) => deployment.name)).toEqual([
        production.name,
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const next of ["adopt", "remove"] as const) {
  test.provider(
    `refuses a project whose create response was lost, then ${next === "adopt" ? "adopts and deletes it" : "leaves it in Convex when the declaration is removed"}`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const projectName = cloudSandbox.projectName("retained");
        cloudSandbox.network.on("createProject", Network.loseResponse);
        const declared = Convex.Project("Project", { name: projectName }).pipe(
          RemovalPolicy.destroy(),
          Effect.asVoid,
        );
        const lost = yield* renderStackFailure(stack.deploy(declared));
        expect(lost).toContain("TransportError");
        cloudSandbox.network.on("createProject", undefined);
        const refused = yield* renderStackFailure(stack.deploy(declared));
        expect(refused).toContain("OwnedBySomeoneElse");
        if (next === "adopt") {
          yield* stack.deploy(declared.pipe(adopt()));
          const adoptedProjects = yield* OutOfBand.projectsNamed(
            cloudSandbox,
            projectName,
          );
          expect(adoptedProjects).toHaveLength(1);
        }
        yield* stack.deploy(Effect.void);
        const remainingProjects = yield* OutOfBand.projectsNamed(
          cloudSandbox,
          projectName,
        );
        expect(remainingProjects).toHaveLength(next === "adopt" ? 0 : 1);
        expect([
          Cloud.countCalls(cloudSandbox.network.calls, "createProject"),
          Cloud.countCalls(cloudSandbox.network.calls, "deleteProject"),
        ]).toEqual([1, next === "adopt" ? 1 : 0]);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

/**
 * A project whose name Alchemy generates, which removing it deletes.
 */
const generatedProject = (logicalId: string) =>
  Convex.Project(logicalId, {}).pipe(
    RemovalPolicy.destroy(),
    Effect.map((project) => project.projectId),
  );

test.provider(
  "keeps generated names distinct when a logical ID is reused after renaming",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const originalProjectId = yield* stack.deploy(generatedProject("Old"));
      const [movedProjectId, reusedProjectId] = yield* stack.deploy(
        Effect.all(
          [
            generatedProject("New").pipe(Rename.renamedFrom("Old")),
            generatedProject("Old"),
          ],
          { concurrency: 1 },
        ),
      );
      expect(movedProjectId).toBe(originalProjectId);
      const movedProject =
        yield* cloudSandbox.managementClient.getProject(movedProjectId);
      const reusedProject =
        yield* cloudSandbox.managementClient.getProject(reusedProjectId);
      expect(reusedProject.id).not.toBe(movedProject.id);
      expect(reusedProject.name).not.toBe(movedProject.name);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "refuses a new project at a renamed project's former logical ID that requests the same name",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const namedProject = (logicalId: string) =>
        Convex.Project(logicalId, { name: projectName }).pipe(
          RemovalPolicy.destroy(),
          Effect.map((project) => project.projectId),
        );
      const movedProject = namedProject("New").pipe(Rename.renamedFrom("Old"));
      const originalProjectId = yield* stack.deploy(namedProject("Old"));
      const refused = yield* renderStackFailure(
        stack.deploy(
          Effect.all([movedProject, namedProject("Old")], { concurrency: 1 }),
        ),
      );
      expect(refused).toContain("OwnedBySomeoneElse");
      const movedProjectId = yield* stack.deploy(movedProject);
      expect(movedProjectId).toBe(originalProjectId);
      const namedProjects = yield* OutOfBand.projectsNamed(
        cloudSandbox,
        projectName,
      );
      expect(Array.map(namedProjects, (project) => project.id)).toEqual([
        originalProjectId,
      ]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "redeploys a value whose removal failed before it finished",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const deployKey = yield* OutOfBand.issueDeployKey(
        cloudSandbox,
        target.name,
        "ci",
      );
      const declared = Convex.EnvironmentVariable("Write", {
        deployment: target,
        deployKey,
        name: "SECRET",
        value: "new",
      }).pipe(Effect.asVoid);
      yield* stack.deploy(declared);
      cloudSandbox.network.on(
        "updateEnvironmentVariables",
        Network.respond(503),
      );
      const interrupted = yield* renderStackFailure(stack.deploy(Effect.void));
      expect(interrupted).toContain("ServiceUnavailable");
      cloudSandbox.network.on("updateEnvironmentVariables", undefined);
      const environmentAfterInterruption = yield* OutOfBand.readEnvironment(
        cloudSandbox,
        target,
      );
      expect(environmentAfterInterruption).toEqual({ SECRET: "new" });
      yield* stack.deploy(declared);
      yield* stack.deploy(Effect.void);
      expect(
        Cloud.countCalls(
          cloudSandbox.network.calls,
          "updateEnvironmentVariables",
        ),
      ).toBe(6);
      const environmentAfterRemoval = yield* OutOfBand.readEnvironment(
        cloudSandbox,
        target,
      );
      expect(environmentAfterRemoval).toEqual({});
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "fails a variable's removal that Convex refuses, then ignores only a deployment that Convex deleted",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const deployKey = yield* OutOfBand.issueDeployKey(
        cloudSandbox,
        target.name,
        "ci",
      );
      yield* stack.deploy(
        Convex.EnvironmentVariable("Write", {
          deployment: target,
          deployKey,
          name: "SECRET",
          value: "new-value",
        }).pipe(Effect.asVoid),
      );
      cloudSandbox.network.on(
        "updateEnvironmentVariables",
        Network.respond(403, "Forbidden"),
      );
      const denied = yield* renderStackFailure(stack.deploy(Effect.void));
      expect(denied).toContain("Forbidden");
      cloudSandbox.network.on("updateEnvironmentVariables", undefined);
      const environmentAfterRefusal = yield* OutOfBand.readEnvironment(
        cloudSandbox,
        target,
      );
      expect(environmentAfterRefusal).toEqual({ SECRET: "new-value" });
      yield* cloudSandbox.managementClient.deleteDeployment(target.name);
      yield* OutOfBand.awaitForgottenDeployment(target, deployKey);
      cloudSandbox.network.reset();
      yield* stack.deploy(Effect.void);
      // A deleted deployment sometimes answers 503 before it settles on 404,
      // and the platform client retries that, so the unset may be sent more
      // than once.
      expect(Array.dedupe(cloudSandbox.network.calls)).toEqual([
        "updateEnvironmentVariables",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  180_000,
);

test.provider(
  "corrects a key whose first attempt was refused before it issued anything",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectId = yield* OutOfBand.createProject(cloudSandbox, "notes");
      const keyOnNewDeployment = (
        allowedActions: Input<
          NonNullable<Convex.DeployKeyProps["allowedActions"]>
        >,
      ) =>
        Effect.gen(function* () {
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId,
            type: "prod",
            reference: "notes",
          });
          yield* Convex.DeployKey("Key", {
            deployment,
            name: "ci",
            allowedActions,
          });
        });
      const empty = yield* renderStackFailure(
        stack.deploy(
          keyOnNewDeployment(
            Output.fromEffect(Effect.succeed([])).as<
              NonNullable<Convex.DeployKeyProps["allowedActions"]>
            >(),
          ),
        ),
      );
      expect(empty).toContain("EmptyAllowedActions");
      yield* stack.deploy(keyOnNewDeployment(["deployment:deploy"]));
      const deploymentNames = cloudSandbox.managementClient
        .listDeployments(projectId)
        .pipe(Effect.map(Array.map((deployment) => deployment.name)));
      const createdDeploymentNames = yield* deploymentNames;
      expect(createdDeploymentNames).toHaveLength(1);
      yield* stack.deploy(Effect.void);
      const deploymentNamesAfterRemoval = yield* deploymentNames;
      expect(deploymentNamesAfterRemoval).toEqual(createdDeploymentNames);
      const remainingKeys = yield* Effect.forEach(
        createdDeploymentNames,
        (deploymentName) =>
          cloudSandbox.managementClient.listDeployKeys(deploymentName),
        { concurrency: 1 },
      ).pipe(Effect.map(Array.flatten));
      expect(remainingKeys).toEqual([]);
      expect(
        Cloud.countCalls(cloudSandbox.network.calls, "createDeployKey"),
      ).toBe(1);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "lets a create that Convex rejected request another team or region",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const declareProject = (teamId?: TeamId.TeamId) =>
        Convex.Project(
          "Project",
          teamId === undefined
            ? { name: projectName }
            : { teamId, name: projectName },
        ).pipe(
          RemovalPolicy.destroy(),
          Effect.map((project) => project.projectId),
        );
      const team = yield* renderStackFailure(
        stack.deploy(declareProject(unreachableTeamId)),
      );
      expect(team).toContain("The requested team does not exist");
      const projectId = yield* stack.deploy(declareProject());
      const regionalDeployment = (
        region: NonNullable<Convex.DeploymentProps["region"]>,
      ) =>
        Effect.gen(function* () {
          yield* declareProject();
          yield* Convex.Deployment("Deployment", {
            projectId,
            type: "prod",
            reference: "notes",
            region,
          });
        });
      cloudSandbox.network.on("createDeployment", Network.respond(400));
      const region = yield* renderStackFailure(
        stack.deploy(regionalDeployment("aws-eu-west-1")),
      );
      expect(region).toContain("BadRequest");
      cloudSandbox.network.on("createDeployment", undefined);
      yield* stack.deploy(regionalDeployment("aws-us-east-1"));
      const createdDeployments =
        yield* cloudSandbox.managementClient.listDeployments(projectId);
      expect(createdDeployments).toEqual([
        expect.objectContaining({
          reference: "notes",
          region: "aws-us-east-1",
        }),
      ]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
        "createDeployment",
        "createDeployment",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "plans a replacement for a retained project whose declared team changes, keeps the project when the new team refuses the create, and takes it back only with adoption",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const declareProject = (teamId?: TeamId.TeamId) =>
        Convex.Project(
          "Project",
          teamId === undefined
            ? { name: projectName }
            : { teamId, name: projectName },
        ).pipe(Effect.map((project) => project.projectId));
      const projectId = yield* stack.deploy(declareProject());
      const sameTeam = yield* stack.plan(declareProject(cloudSandbox.teamId));
      expect(Cloud.plannedActions(sameTeam)).toEqual({ Project: "update" });
      const sameTeamProjectId = yield* stack.deploy(
        declareProject(cloudSandbox.teamId),
      );
      expect(sameTeamProjectId).toBe(projectId);
      const otherTeam = yield* stack.plan(declareProject(unreachableTeamId));
      expect(Cloud.plannedActions(otherTeam)).toEqual({ Project: "replace" });
      const refused = yield* renderStackFailure(
        stack.deploy(declareProject(unreachableTeamId)),
      );
      expect(refused).toContain("The requested team does not exist");
      const keptProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(keptProject.name).toBe(projectName);
      const unadopted = yield* renderStackFailure(
        stack.deploy(declareProject()),
      );
      expect(unadopted).toContain("OwnedBySomeoneElse");
      const redeployedProjectId = yield* stack.deploy(
        declareProject().pipe(adopt()),
      );
      expect(redeployedProjectId).toBe(projectId);
      const redeployedProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(redeployedProject.name).toBe(projectName);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "never deletes a destroyed-on-removal project whose team change was refused, and takes it back by adopting it under the retain policy for one deploy",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const declareProject = (
        removalPolicy: "destroy" | "retain",
        teamId?: TeamId.TeamId,
      ) =>
        Convex.Project(
          "Project",
          teamId === undefined
            ? { name: projectName }
            : { teamId, name: projectName },
        ).pipe(
          removalPolicy === "retain"
            ? RemovalPolicy.retain()
            : RemovalPolicy.destroy(),
          Effect.map((project) => project.projectId),
        );
      const projectId = yield* stack.deploy(declareProject("destroy"));
      const refused = yield* renderStackFailure(
        stack.deploy(declareProject("destroy", unreachableTeamId)),
      );
      expect(refused).toContain("The requested team does not exist");
      const reverted = yield* renderStackFailure(
        stack.deploy(declareProject("destroy")),
      );
      expect(reverted).toContain("OwnedBySomeoneElse");
      const survivingProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(survivingProject.name).toBe(projectName);
      const adoptedProjectId = yield* stack.deploy(
        declareProject("retain").pipe(adopt()),
      );
      expect(adoptedProjectId).toBe(projectId);
      const restoredProjectId = yield* stack.deploy(declareProject("destroy"));
      expect(restoredProjectId).toBe(projectId);
      const keptProject =
        yield* cloudSandbox.managementClient.getProject(projectId);
      expect(keptProject.name).toBe(projectName);
      yield* stack.deploy(Effect.void);
      const remainingProjects = yield* OutOfBand.projectsNamed(
        cloudSandbox,
        projectName,
      );
      expect(remainingProjects).toEqual([]);
      expect(Cloud.mutations(cloudSandbox.network.calls)).toEqual([
        "createProject",
        "deleteProject",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "issues a key whose create response was lost on the deployment that drift and the next deploy recreate after Convex deleted its project",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectName = cloudSandbox.projectName("notes");
      const keyed = Effect.gen(function* () {
        const project = yield* Convex.Project("Project", {
          name: projectName,
        }).pipe(RemovalPolicy.destroy());
        const deployment = yield* Convex.Deployment("Deployment", {
          projectId: project.projectId,
          type: "prod",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
        yield* Convex.DeployKey("Key", { deployment, name: "ci" });
        return {
          projectId: project.projectId,
          deploymentName: deployment.name,
        };
      });
      cloudSandbox.network.on("createDeployKey", Network.loseResponse);
      const lost = yield* renderStackFailure(stack.deploy(keyed));
      expect(lost).toContain("TransportError");
      cloudSandbox.network.on("createDeployKey", undefined);
      const namedProjects = yield* OutOfBand.projectsNamed(
        cloudSandbox,
        projectName,
      );
      yield* Effect.forEach(
        namedProjects,
        (project) => cloudSandbox.managementClient.deleteProject(project.id),
        { concurrency: 1, discard: true },
      );
      const repaired = yield* Effect.exit(Cloud.drift.repair(stack));
      expect(Exit.isFailure(repaired)).toBe(true);
      const { projectId, deploymentName } = yield* stack.deploy(keyed);
      expect(Array.map(namedProjects, (project) => project.id)).not.toContain(
        projectId,
      );
      const keyNames = yield* OutOfBand.requestedKeyNames(
        cloudSandbox,
        deploymentName,
      );
      expect(keyNames).toEqual(["ci"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const discovery of ["planned", "late"] as const) {
  for (const [runDefault, resource] of [
    [false, undefined],
    [true, undefined],
    [true, false],
    [false, true],
  ] as const) {
    test.provider(
      `lets a resource's adoption setting override the run's default, and refuses a deployment that appears after planning (discovery: ${discovery}, run default: ${runDefault}, resource: ${resource})`,
      (stack) =>
        Effect.gen(function* () {
          const cloudSandbox = yield* sandbox(stack);
          yield* stack.destroy();
          const projectName = cloudSandbox.projectName("notes");
          const projectId = yield* OutOfBand.createProject(
            cloudSandbox,
            "notes",
          );
          const existingDeploymentNames: Array<string> = [];
          const createExistingDeployment = OutOfBand.createDeployment(
            cloudSandbox,
            projectId,
            "notes",
          ).pipe(
            Effect.map((target) => existingDeploymentNames.push(target.name)),
          );
          if (discovery === "planned") {
            yield* createExistingDeployment;
          } else {
            cloudSandbox.network.on("getProjectDeployment", (forward) =>
              forward.pipe(
                Effect.tap(() => {
                  cloudSandbox.network.on("getProjectDeployment", undefined);
                  return createExistingDeployment.pipe(Effect.orDie);
                }),
              ),
            );
          }
          const declared = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              name: projectName,
            }).pipe(adopt());
            const declaration = Convex.Deployment("Deployment", {
              projectId: project.projectId,
              type: "prod",
              reference: "notes",
            });
            const deployment = yield* resource === undefined
              ? declaration
              : declaration.pipe(adopt(resource));
            return deployment.name;
          });
          const deploy = stack
            .deploy(declared)
            .pipe(Effect.provideService(AdoptPolicy, runDefault));
          const adopted = resource ?? runDefault;
          if (discovery === "planned" && adopted) {
            const first = yield* deploy;
            const second = yield* deploy;
            expect([first, second]).toEqual([
              ...existingDeploymentNames,
              ...existingDeploymentNames,
            ]);
          } else {
            const refused = yield* renderStackFailure(deploy);
            expect(refused).toContain(
              discovery === "late"
                ? "DeploymentReferenceAlreadyExists: A deployment with the reference 'notes' already exists"
                : "OwnedBySomeoneElse",
            );
          }
          expect(existingDeploymentNames).toHaveLength(1);
          const deployments =
            yield* cloudSandbox.managementClient.listDeployments(projectId);
          expect(
            Array.map(deployments, (deployment) => deployment.name),
          ).toEqual(existingDeploymentNames);
          yield* stack.destroy();
        }).pipe(Effect.scoped),
    );
  }
}

for (const retry of [false, true]) {
  test.provider(
    `${retry ? "retries" : "tears down"} a new stack whose key request was unavailable, pushing nothing before the key exists`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const directHttpClient = yield* HttpClient.HttpClient;
        const projectName = cloudSandbox.projectName("notes");
        const projectDirectory = yield* Functions.makeProject;
        cloudSandbox.network.on("createDeployKey", Network.respond(503));
        const declared = Effect.gen(function* () {
          const project = yield* Convex.Project("Project", {
            name: projectName,
          }).pipe(RemovalPolicy.destroy());
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
            reference: "notes",
          }).pipe(RemovalPolicy.destroy());
          const deployKey = yield* Convex.DeployKey("Key", {
            deployment,
            name: "ci",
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
          return code.url;
        });
        const unavailableKey = yield* renderStackFailure(
          stack.deploy(declared),
        );
        expect(unavailableKey).toContain("ServiceUnavailable");
        cloudSandbox.network.on("createDeployKey", undefined);
        const namedProjects = yield* OutOfBand.projectsNamed(
          cloudSandbox,
          projectName,
        );
        expect(namedProjects).toHaveLength(1);
        const deployments = yield* Effect.forEach(
          namedProjects,
          (project) =>
            cloudSandbox.managementClient.listDeployments(project.id),
          { concurrency: 1 },
        ).pipe(Effect.map(Array.flatten));
        expect(deployments).toHaveLength(1);
        const [target] = yield* Effect.forEach(
          deployments,
          OutOfBand.deploymentTarget,
          { concurrency: 1 },
        );
        assert(target !== undefined);
        const keysBeforeRetry =
          yield* cloudSandbox.managementClient.listDeployKeys(target.name);
        expect(keysBeforeRetry).toEqual([]);
        expect(
          Cloud.countCalls(cloudSandbox.network.calls, "getCanonicalUrls"),
        ).toBe(0);
        const removals: Array<unknown> = [];
        cloudSandbox.network.on("deleteDeployment", (forward) =>
          Effect.gen(function* () {
            const keys = yield* cloudSandbox.managementClient.listDeployKeys(
              target.name,
            );
            const environment = yield* OutOfBand.readEnvironment(
              cloudSandbox,
              target,
            );
            removals.push({ keys, environment });
          }).pipe(
            Effect.provideService(HttpClient.HttpClient, directHttpClient),
            Effect.orDie,
            Effect.andThen(forward),
          ),
        );
        if (retry) {
          const pushedTo = yield* stack.deploy(declared);
          expect(pushedTo).toBe(target.url);
          const pushedToken = yield* Functions.readToken(target.url);
          expect(pushedToken).toBe("managed");
        }
        yield* stack.deploy(Effect.void);
        const remainingProjects = yield* OutOfBand.projectsNamed(
          cloudSandbox,
          projectName,
        );
        expect(remainingProjects).toEqual([]);
        expect(removals).toEqual([{ keys: [], environment: {} }]);
        expect(
          Cloud.countCalls(
            cloudSandbox.network.calls,
            "updateEnvironmentVariables",
          ),
        ).toBe(retry ? 2 : 0);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
    180_000,
  );
}
