import { Confect, Convex } from "@confect/alchemy";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import { expect, layer } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";
import * as OutOfBand from "./OutOfBand.js";

const mutations = (calls: ReadonlyArray<Network.Operation>) =>
  Array.filter(calls, (operation) =>
    /^(create|update|delete)/u.test(operation),
  );

const countCalls = (
  calls: ReadonlyArray<Network.Operation>,
  operation: Network.Operation,
) =>
  Array.filter(calls, (calledOperation) => calledOperation === operation)
    .length;

const unreachableTeamId = TeamId.TeamId.make(1);

const ProvisionedOutputs = Schema.Struct({
  projectId: ProjectId.ProjectId,
  deployment: Schema.Struct({
    name: DeploymentName.DeploymentName,
    url: Schema.String,
  }),
});

const backendDirectory = import.meta.dirname;

layer(Cloud.layer, { excludeTestServices: true })(
  "recovering from failures against Convex",
  (it) => {
    it.effect(
      "issues another key after losing the create response and leaves the unreceived key in place",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const { target } = yield* OutOfBand.createNotesDeployment(sandbox);
          yield* OutOfBand.issueDeployKey(sandbox, target.name, "ci");
          const keyIds = sandbox.managementClient
            .listDeployKeys(target.name)
            .pipe(
              Effect.map((issuedKeys) =>
                Array.sort(
                  Array.map(issuedKeys, (issuedKey) => issuedKey.id),
                  Order.Number,
                ),
              ),
            );
          const preexistingKeyIds = yield* keyIds;
          sandbox.network.on("createDeployKey", Network.loseResponse);
          const fixture = sandbox.stackFixture();
          const declared = Convex.DeployKey("Key", {
            deployment: target,
          }).pipe(Effect.asVoid);
          const lost = yield* renderStackFailure(fixture.deploy(declared));
          expect(lost).toContain("TransportError");
          const keyIdsAfterLoss = yield* keyIds;
          expect(keyIdsAfterLoss).toHaveLength(2);
          sandbox.network.on("createDeployKey", undefined);
          yield* fixture.deploy(declared);
          yield* fixture.deploy(Effect.void);
          const keyIdsAfterRemoval = yield* keyIds;
          expect(keyIdsAfterRemoval).toEqual(keyIdsAfterLoss);
          expect(keyIdsAfterLoss).toEqual(
            expect.arrayContaining([...preexistingKeyIds]),
          );
          expect([
            countCalls(sandbox.network.calls, "createDeployKey"),
            countCalls(sandbox.network.calls, "deleteDeployKey"),
          ]).toEqual([2, 1]);
        }),
    );

    it.effect.each(["retry", "destroy"] as const)(
      "retries or destroys a deploy key whose unavailable create left no key (next: %s)",
      (next) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const { target } = yield* OutOfBand.createNotesDeployment(sandbox);
          yield* OutOfBand.issueDeployKey(sandbox, target.name, "ci");
          sandbox.network.on("createDeployKey", Network.respond(503));
          const fixture = sandbox.stackFixture();
          const declared = Convex.DeployKey("Key", {
            deployment: target,
          }).pipe(Effect.asVoid);
          const unavailableKey = yield* renderStackFailure(
            fixture.deploy(declared),
          );
          expect(unavailableKey).toContain("ServiceUnavailable");
          sandbox.network.on("createDeployKey", undefined);
          if (next === "retry") {
            yield* fixture.deploy(declared);
          }
          yield* fixture.deploy(Effect.void);
          expect([
            countCalls(sandbox.network.calls, "createDeployKey"),
            countCalls(sandbox.network.calls, "deleteDeployKey"),
          ]).toEqual(next === "retry" ? [2, 1] : [1, 0]);
          const remainingKeyNames = yield* OutOfBand.requestedKeyNames(
            sandbox,
            target.name,
          );
          expect(remainingKeyNames).toEqual(["ci"]);
        }),
    );

    it.effect(
      "destroys after refusing to adopt a deployment of another type",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const projectId = yield* OutOfBand.createProject(sandbox, "notes");
          const production = yield* OutOfBand.createDeployment(
            sandbox,
            projectId,
            "notes",
          );
          const fixture = sandbox.stackFixture();
          const declared = Effect.gen(function* () {
            const declaredProject = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
              name: projectName,
            });
            yield* Convex.Deployment("Deployment", {
              projectId: declaredProject.projectId,
              type: "dev",
              reference: "notes",
            }).pipe(RemovalPolicy.destroy());
          }).pipe(adopt());
          const mismatch = yield* renderStackFailure(fixture.deploy(declared));
          expect(mismatch).toContain(
            "BadRequest: A deployment with the reference 'notes' already exists",
          );
          yield* fixture.deploy(Effect.void);
          expect(mutations(sandbox.network.calls)).toEqual([
            "updateProject",
            "createDeployment",
          ]);
          const deployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          expect(
            Array.map(deployments, (deployment) => deployment.name),
          ).toEqual([production.name]);
        }),
    );

    it.effect.each(["resume", "destroy"] as const)(
      "recognizes a project whose create response was lost by its ownership tag, then %ss it",
      (next) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("retained");
          sandbox.network.on("createProject", Network.loseResponse);
          const fixture = sandbox.stackFixture();
          const declared = Convex.Project("Project", {
            teamId: sandbox.teamId,
            name: projectName,
          }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
          const lost = yield* renderStackFailure(fixture.deploy(declared));
          expect(lost).toContain("TransportError");
          sandbox.network.on("createProject", undefined);
          if (next === "resume") {
            yield* fixture.deploy(declared);
            const resumedProjects = yield* OutOfBand.projectsNamed(
              sandbox,
              projectName,
            );
            expect(resumedProjects).toHaveLength(1);
          }
          yield* fixture.deploy(Effect.void);
          const remainingProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(remainingProjects).toEqual([]);
          expect([
            countCalls(sandbox.network.calls, "createProject"),
            countCalls(sandbox.network.calls, "deleteProject"),
          ]).toEqual([1, 1]);
        }),
    );

    it.effect(
      "keeps generated names distinct when a logical ID is reused after renaming",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const fixture = sandbox.stackFixture();
          const generatedProject = (logicalId: string) =>
            Convex.Project(logicalId, { teamId: sandbox.teamId }).pipe(
              Effect.map((project) => project.projectId),
            );
          const originalProjectId = yield* fixture
            .deploy(generatedProject("Old"))
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProjectId.ProjectId)),
            );
          const originalProject =
            yield* sandbox.managementClient.getProject(originalProjectId);
          const [movedProjectId, reusedProjectId] = yield* fixture
            .deploy(
              Effect.all(
                [
                  generatedProject("New").pipe(Rename.renamedFrom("Old")),
                  generatedProject("Old"),
                ],
                { concurrency: 1 },
              ),
            )
            .pipe(
              Effect.flatMap(
                Schema.decodeUnknownEffect(
                  Schema.Tuple([ProjectId.ProjectId, ProjectId.ProjectId]),
                ),
              ),
            );
          expect(movedProjectId).toBe(originalProjectId);
          const movedProject =
            yield* sandbox.managementClient.getProject(movedProjectId);
          const reusedProject =
            yield* sandbox.managementClient.getProject(reusedProjectId);
          expect(movedProject.name).toBe(originalProject.name);
          expect(reusedProject.name).toMatch(/^alchemy-project-/u);
          expect(reusedProject.name).not.toBe(originalProject.name);
        }),
    );

    it.effect("redeploys a value whose destroy failed before it finished", () =>
      Effect.gen(function* () {
        const sandbox = yield* Cloud.sandbox;
        const { target } = yield* OutOfBand.createNotesDeployment(sandbox);
        const deployKey = yield* OutOfBand.issueDeployKey(
          sandbox,
          target.name,
          "ci",
        );
        const fixture = sandbox.stackFixture();
        const declared = Convex.EnvironmentVariable("Write", {
          deployment: target,
          deployKey,
          name: "SECRET",
          value: "new",
        }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
        yield* fixture.deploy(declared);
        sandbox.network.on("updateEnvironmentVariables", Network.respond(503));
        const interrupted = yield* renderStackFailure(
          fixture.deploy(Effect.void),
        );
        expect(interrupted).toContain("ServiceUnavailable");
        sandbox.network.on("updateEnvironmentVariables", undefined);
        const environmentAfterInterruption = yield* OutOfBand.readEnvironment(
          sandbox,
          target,
        );
        expect(environmentAfterInterruption).toEqual({ SECRET: "new" });
        yield* fixture.deploy(declared);
        yield* fixture.deploy(Effect.void);
        expect(
          countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
        ).toBe(4);
        const environmentAfterDestroy = yield* OutOfBand.readEnvironment(
          sandbox,
          target,
        );
        expect(environmentAfterDestroy).toEqual({});
      }),
    );

    it.effect(
      "corrects a key whose first attempt was refused before it issued anything",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* OutOfBand.createProject(sandbox, "notes");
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
          const fixture = sandbox.stackFixture();
          const empty = yield* renderStackFailure(
            fixture.deploy(
              keyOnNewDeployment(
                Output.fromEffect(Effect.succeed([])).as<
                  NonNullable<Convex.DeployKeyProps["allowedActions"]>
                >(),
              ),
            ),
          );
          expect(empty).toContain("EmptyAllowedActions");
          yield* fixture.deploy(keyOnNewDeployment(["deployment:deploy"]));
          const deploymentNames = sandbox.managementClient
            .listDeployments(projectId)
            .pipe(Effect.map(Array.map((deployment) => deployment.name)));
          const createdDeploymentNames = yield* deploymentNames;
          expect(createdDeploymentNames).toHaveLength(1);
          yield* fixture.deploy(Effect.void);
          const deploymentNamesAfterRemoval = yield* deploymentNames;
          expect(deploymentNamesAfterRemoval).toEqual(createdDeploymentNames);
          const remainingKeys = yield* Effect.forEach(
            createdDeploymentNames,
            (deploymentName) =>
              sandbox.managementClient.listDeployKeys(deploymentName),
            { concurrency: 1 },
          ).pipe(Effect.map(Array.flatten));
          expect(remainingKeys).toEqual([]);
          expect(countCalls(sandbox.network.calls, "createDeployKey")).toBe(1);
        }),
    );

    it.effect(
      "lets a create that Convex rejected request another team or region",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const projects = sandbox.stackFixture();
          const declareProject = (teamId: Convex.ProjectProps["teamId"]) =>
            Convex.Project("Project", { teamId, name: projectName }).pipe(
              Effect.map((project) => project.projectId),
            );
          const team = yield* renderStackFailure(
            projects.deploy(declareProject(unreachableTeamId)),
          );
          expect(team).toContain("The requested team does not exist");
          const projectId = yield* projects
            .deploy(declareProject(sandbox.teamId))
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProjectId.ProjectId)),
            );
          const regionalDeployment = (
            region: NonNullable<Convex.DeploymentProps["region"]>,
          ) =>
            Convex.Deployment("Deployment", {
              projectId,
              type: "prod",
              reference: "notes",
              region,
            }).pipe(Effect.asVoid);
          const deployments = sandbox.stackFixture();
          sandbox.network.on("createDeployment", Network.respond(400));
          const region = yield* renderStackFailure(
            deployments.deploy(regionalDeployment("aws-eu-west-1")),
          );
          expect(region).toContain("BadRequest");
          sandbox.network.on("createDeployment", undefined);
          yield* deployments.deploy(regionalDeployment("aws-us-east-1"));
          const createdDeployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          expect(createdDeployments).toEqual([
            expect.objectContaining({
              reference: "notes",
              region: "aws-us-east-1",
            }),
          ]);
          expect(mutations(sandbox.network.calls)).toEqual([
            "createProject",
            "createDeployment",
            "createDeployment",
          ]);
        }),
    );

    it.effect.each(["project", "deployment"] as const)(
      "recreates a deployment whose %s Convex deleted, issues it a key, and rewrites its variable",
      (deleted) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const notes = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
              name: projectName,
            });
            const deployment = yield* Convex.Deployment("Deployment", {
              projectId: project.projectId,
              type: "prod",
              reference: "notes",
            });
            const deployKey = yield* Convex.DeployKey("Key", {
              deployment,
              name: "ci",
              allowedActions: ["deployment:env:write"],
            });
            yield* Convex.EnvironmentVariable("Token", {
              deployment,
              deployKey: deployKey.deployKey,
              name: "TOKEN",
              value: "managed",
            });
            return { projectId: project.projectId, deployment };
          });
          const fixture = sandbox.stackFixture();
          const deployNotes = fixture
            .deploy(notes)
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
            );
          const first = yield* deployNotes;
          if (deleted === "project") {
            yield* sandbox.managementClient.deleteProject(first.projectId);
          } else {
            yield* sandbox.managementClient.deleteDeployment(
              first.deployment.name,
            );
          }
          const second = yield* deployNotes;
          expect(second.deployment.name).not.toBe(first.deployment.name);
          const namedProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(Array.map(namedProjects, (project) => project.id)).toEqual([
            deleted === "project" ? second.projectId : first.projectId,
          ]);
          const deployments = yield* sandbox.managementClient.listDeployments(
            second.projectId,
          );
          expect(
            Array.map(deployments, (deployment) => deployment.name),
          ).toEqual([second.deployment.name]);
          const keyNames = yield* OutOfBand.requestedKeyNames(
            sandbox,
            second.deployment.name,
          );
          expect(keyNames).toEqual(["ci"]);
          const environment = yield* OutOfBand.readEnvironment(
            sandbox,
            second.deployment,
          );
          expect(environment).toEqual({ TOKEN: "managed" });
          yield* fixture.deploy(Effect.void);
          const keysAfterRemoval =
            yield* sandbox.managementClient.listDeployKeys(
              second.deployment.name,
            );
          expect(keysAfterRemoval).toEqual([]);
        }),
    );

    it.effect(
      "refuses to move a project to another team, and looks for a deleted project only in the team its declaration now names",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const declareProject = (teamId: Convex.ProjectProps["teamId"]) =>
            Convex.Project("Project", { teamId, name: projectName }).pipe(
              Effect.map((project) => project.projectId),
            );
          const fixture = sandbox.stackFixture();
          const projectId = yield* fixture
            .deploy(declareProject(sandbox.teamId))
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProjectId.ProjectId)),
            );
          const moved = yield* renderStackFailure(
            fixture.plan(declareProject(unreachableTeamId)),
          );
          expect(moved).toContain("ProjectTeamChange");
          yield* sandbox.managementClient.deleteProject(projectId);
          const recreated = yield* renderStackFailure(
            fixture.deploy(declareProject(unreachableTeamId)),
          );
          expect(recreated).toContain("The requested team does not exist");
          expect(recreated).not.toContain("ProjectTeamChange");
          expect(mutations(sandbox.network.calls)).toEqual(["createProject"]);
        }),
    );

    it.effect.each([
      { next: "unlisted", plain: false },
      { next: "deleted", plain: false },
      { next: "deleted", plain: true },
    ] as const)(
      "issues a key after a lost response only once Convex lists the deployment's keys ($next, plain deployment: $plain)",
      ({ next, plain }) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const keyed = (keyName: string) =>
            Effect.gen(function* () {
              const project = yield* Convex.Project("Project", {
                teamId: sandbox.teamId,
                name: projectName,
              });
              const deployment = yield* Convex.Deployment("Deployment", {
                projectId: project.projectId,
                type: "prod",
                reference: "notes",
              });
              yield* Convex.DeployKey("Key", {
                deployment: plain ? { name: deployment.name } : deployment,
                name: keyName,
              });
              return { projectId: project.projectId, deployment };
            });
          const fixture = sandbox.stackFixture();
          const deployKeyed = (keyName: string) =>
            fixture
              .deploy(keyed(keyName))
              .pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
              );
          sandbox.network.on("createDeployKey", Network.loseResponse);
          const lost = yield* renderStackFailure(deployKeyed("ci"));
          expect(lost).toContain("TransportError");
          sandbox.network.on("createDeployKey", undefined);
          if (next === "unlisted") {
            sandbox.network.on("listDeployKeys", Network.respond(503));
            const unlisted = yield* renderStackFailure(deployKeyed("ci"));
            expect(unlisted).toContain("ServiceUnavailable");
            expect(countCalls(sandbox.network.calls, "createDeployKey")).toBe(
              1,
            );
            sandbox.network.on("listDeployKeys", undefined);
            const { deployment } = yield* deployKeyed("ci-2");
            const keyNames = yield* OutOfBand.requestedKeyNames(
              sandbox,
              deployment.name,
            );
            expect(keyNames).toEqual(["ci", "ci-2"]);
          } else {
            const namedProjects = yield* OutOfBand.projectsNamed(
              sandbox,
              projectName,
            );
            yield* Effect.forEach(
              namedProjects,
              (project) => sandbox.managementClient.deleteProject(project.id),
              { concurrency: 1 },
            );
            const { deployment } = yield* deployKeyed("ci");
            const keyNames = yield* OutOfBand.requestedKeyNames(
              sandbox,
              deployment.name,
            );
            expect(keyNames).toEqual(["ci"]);
          }
        }),
    );

    it.effect(
      "never adopts a renamed project at its former logical ID, even when adoption is allowed",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const namedProject = (logicalId: string) =>
            Convex.Project(logicalId, {
              teamId: sandbox.teamId,
              name: projectName,
            });
          const fixture = sandbox.stackFixture();
          yield* fixture.deploy(namedProject("Old").pipe(Effect.asVoid));
          const moved = namedProject("New").pipe(
            Rename.renamedFrom("Old"),
            Effect.asVoid,
          );
          const reused = yield* renderStackFailure(
            fixture.deploy(
              Effect.gen(function* () {
                yield* moved;
                yield* namedProject("Old").pipe(RemovalPolicy.destroy());
              }).pipe(adopt()),
            ),
          );
          expect(reused).toContain("AdoptionRequired");
          yield* fixture.deploy(moved);
          expect(sandbox.network.calls).not.toContain("deleteProject");
          const namedProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(namedProjects).toHaveLength(1);
        }),
    );

    it.effect.each([
      { discovery: "planned", runDefault: false, resource: undefined },
      { discovery: "planned", runDefault: true, resource: undefined },
      { discovery: "planned", runDefault: true, resource: false },
      { discovery: "planned", runDefault: false, resource: true },
      { discovery: "late", runDefault: false, resource: undefined },
      { discovery: "late", runDefault: true, resource: undefined },
      { discovery: "late", runDefault: true, resource: false },
      { discovery: "late", runDefault: false, resource: true },
    ] as const)(
      "lets a resource's adoption setting override the run's --adopt default, and refuses a deployment that appears after planning (discovery: $discovery, --adopt: $runDefault, resource: $resource)",
      ({ discovery, runDefault, resource }) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const projectId = yield* OutOfBand.createProject(sandbox, "notes");
          const existingDeploymentNames: Array<DeploymentName.DeploymentName> =
            [];
          const createExistingDeployment = OutOfBand.createDeployment(
            sandbox,
            projectId,
            "notes",
          ).pipe(
            Effect.map((target) => existingDeploymentNames.push(target.name)),
          );
          if (discovery === "planned") {
            yield* createExistingDeployment;
          } else {
            sandbox.network.on("getProjectDeployment", (forward) =>
              forward.pipe(
                Effect.tap(() => {
                  sandbox.network.on("getProjectDeployment", undefined);
                  return createExistingDeployment.pipe(Effect.orDie);
                }),
              ),
            );
          }
          const declared = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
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
          const deploy = sandbox
            .stackFixture()
            .deploy(declared)
            .pipe(
              Effect.provideService(AlchemyContext, {
                dotAlchemy: ".alchemy",
                dev: false,
                adopt: runDefault,
              }),
            );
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
                ? "BadRequest: A deployment with the reference 'notes' already exists"
                : "OwnedBySomeoneElse",
            );
          }
          expect(existingDeploymentNames).toHaveLength(1);
          const deployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          expect(
            Array.map(deployments, (deployment) => deployment.name),
          ).toEqual(existingDeploymentNames);
        }),
    );

    it.effect.each([false, true])(
      "retries or tears down a new stack whose key request was unavailable, pushing nothing before the key exists (retry: %s)",
      (retry) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const directHttpClient = yield* HttpClient.HttpClient;
          const projectName = sandbox.projectName("notes");
          sandbox.network.on("createDeployKey", Network.respond(503));
          let pushes = 0;
          const fixture = sandbox.stackFixture({
            run: (command) =>
              Effect.sync(() => {
                if (command.args.includes("deploy")) {
                  pushes++;
                }
                return 0;
              }),
          });
          const declared = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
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
            const backend = yield* Confect.Backend("Backend", {
              deployment: { name: deployment.name, url: deployment.url },
              deployKey: deployKey.deployKey,
              cwd: backendDirectory,
              env: { ORIGIN: "https://example.com" },
            });
            return backend.url;
          });
          const unavailableKey = yield* renderStackFailure(
            fixture.deploy(declared),
          );
          expect(unavailableKey).toContain("ServiceUnavailable");
          sandbox.network.on("createDeployKey", undefined);
          const namedProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(namedProjects).toHaveLength(1);
          const deployments = yield* Effect.forEach(
            namedProjects,
            (project) => sandbox.managementClient.listDeployments(project.id),
            { concurrency: 1 },
          ).pipe(Effect.map(Array.flatten));
          expect(deployments).toHaveLength(1);
          const [target] = yield* Effect.forEach(
            deployments,
            OutOfBand.deploymentTarget,
            { concurrency: 1 },
          );
          if (target === undefined) {
            return yield* Effect.die("Expected the stack's deployment");
          }
          const keysBeforeRetry =
            yield* sandbox.managementClient.listDeployKeys(target.name);
          expect(keysBeforeRetry).toEqual([]);
          expect(pushes).toBe(0);
          const removals: Array<unknown> = [];
          sandbox.network.on("deleteDeployment", (forward) =>
            Effect.gen(function* () {
              const keys = yield* sandbox.managementClient.listDeployKeys(
                target.name,
              );
              const environment = yield* OutOfBand.readEnvironment(
                sandbox,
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
            const pushedTo = yield* fixture.deploy(declared);
            expect(pushedTo).toBe(target.url);
            expect(pushes).toBe(1);
          }
          yield* fixture.deploy(Effect.void);
          const remainingProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(remainingProjects).toEqual([]);
          expect(removals).toEqual([
            {
              keys: [],
              environment: retry ? { ORIGIN: "https://example.com" } : {},
            },
          ]);
          expect(
            countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
          ).toBe(retry ? 1 : 0);
        }),
    );
  },
);
