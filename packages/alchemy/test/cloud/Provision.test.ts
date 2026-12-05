import { Convex } from "@confect/alchemy";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import { expect, layer, vi } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { identity } from "effect/Function";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";

type Sandbox = Effect.Success<typeof Cloud.sandbox>;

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

const teamProjects = (
  sandbox: Sandbox,
  projectIds: ReadonlyArray<ProjectId.ProjectId>,
) =>
  sandbox.managementClient.streamProjects(sandbox.teamId).pipe(
    Stream.filter((project) => Array.contains(projectIds, project.id)),
    Stream.runCollect,
  );

const createProject = (sandbox: Sandbox, projectName: string) =>
  sandbox.managementClient
    .createProject(sandbox.teamId, { projectName })
    .pipe(Effect.map((createdProject) => createdProject.projectId));

const changedDeployment = (
  changedProjectId: ProjectId.ProjectId,
  type: "prod" | "dev",
  region: "aws-eu-west-1" | "aws-us-east-1",
) =>
  Convex.Deployment("Deployment", {
    projectId: changedProjectId,
    type,
    region,
    reference: "production-notes",
  }).pipe(Effect.asVoid);

const ProvisionedOutputs = Schema.Struct({
  projectId: ProjectId.ProjectId,
  deployment: Schema.Struct({
    name: DeploymentName.DeploymentName,
    url: Schema.String,
  }),
});

layer(Cloud.layer, { excludeTestServices: true })(
  "provisioning against Convex",
  (it) => {
    it.effect(
      "provisions linked cloud resources, revokes the key, retains data, and refuses to take it back without adoption",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const provision = (destroy = false) =>
            Effect.gen(function* () {
              const removal = destroy ? RemovalPolicy.destroy() : identity;
              const project = yield* Convex.Project("Project", {
                teamId: sandbox.teamId,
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
              return { projectId: project.projectId, deployment };
            });
          const fixture = sandbox.stackFixture();
          yield* fixture.plan(provision());
          expect(mutations(sandbox.network.calls)).toEqual([]);
          const { projectId, deployment } = yield* fixture
            .deploy(provision())
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
            );
          expect(deployment.url).toMatch(
            /^https:\/\/[a-z]+-[a-z]+-\d+\.eu-west-1\.convex\.cloud$/u,
          );
          expect(mutations(sandbox.network.calls)).toEqual([
            "createProject",
            "createDeployment",
            "createDeployKey",
          ]);
          const issuedKeys = yield* sandbox.managementClient.listDeployKeys(
            deployment.name,
          );
          expect(
            Array.map(issuedKeys, (issuedKey) => issuedKey.allowedActions),
          ).toEqual([["deployment:deploy"]]);
          yield* fixture.deploy(provision());
          expect(mutations(sandbox.network.calls)).toHaveLength(3);
          yield* fixture.deploy(Effect.void);
          expect(mutations(sandbox.network.calls).at(-1)).toBe(
            "deleteDeployKey",
          );
          const keysAfterRemoval =
            yield* sandbox.managementClient.listDeployKeys(deployment.name);
          expect(keysAfterRemoval).toEqual([]);
          const retainedProject =
            yield* sandbox.managementClient.getProject(projectId);
          expect(retainedProject.name).toBe(projectName);
          const retainedDeployment =
            yield* sandbox.managementClient.getDeployment(deployment.name);
          expect(retainedDeployment.name).toBe(deployment.name);
          const refused = yield* renderStackFailure(
            fixture.deploy(provision()),
          );
          expect(refused).toContain("OwnedBySomeoneElse");
          yield* fixture.deploy(provision(true).pipe(adopt()));
          yield* fixture.deploy(Effect.void);
          expect(mutations(sandbox.network.calls).slice(-3)).toEqual([
            "deleteDeployKey",
            "deleteDeployment",
            "deleteProject",
          ]);
          const remainingProjects = yield* teamProjects(sandbox, [projectId]);
          expect(remainingProjects).toEqual([]);
        }),
    );

    it.effect(
      "refuses ambiguous discovery and identity changes without modifying existing infrastructure",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const projectId = yield* createProject(sandbox, projectName);
          const existingDeployment =
            yield* sandbox.managementClient.createDeployment(projectId, {
              type: "prod",
              reference: "production-notes",
              region: "aws-eu-west-1",
            });
          const duplicateProjectId = yield* createProject(sandbox, projectName);
          const declareProject = (teamId: TeamId.TeamId) =>
            Convex.Project("Project", { teamId, name: projectName }).pipe(
              adopt(),
              Effect.asVoid,
            );
          const fixture = sandbox.stackFixture();
          const ambiguous = yield* renderStackFailure(
            fixture.plan(declareProject(sandbox.teamId)),
          );
          expect(ambiguous).toContain("AmbiguousProject");
          yield* sandbox.managementClient.deleteProject(duplicateProjectId);
          yield* fixture.deploy(declareProject(sandbox.teamId));
          const moved = yield* renderStackFailure(
            fixture.plan(declareProject(TeamId.TeamId.make(1))),
          );
          expect(moved).toContain("teamId");
          yield* fixture.deploy(
            Effect.gen(function* () {
              const project = yield* Convex.Project("Project", {
                teamId: sandbox.teamId,
                name: projectName,
              });
              const deployment = yield* Convex.Deployment("Deployment", {
                projectId: project.projectId,
                type: "prod",
                reference: "production-notes",
                region: "aws-eu-west-1",
              });
              yield* Convex.DeployKey("Key", {
                deployment,
                name: "writer",
                allowedActions: ["deployment:deploy"],
              });
            }).pipe(adopt()),
          );
          for (const changedDeploymentStack of [
            changedDeployment(duplicateProjectId, "prod", "aws-eu-west-1"),
            changedDeployment(projectId, "dev", "aws-eu-west-1"),
            changedDeployment(projectId, "prod", "aws-us-east-1"),
          ]) {
            const message = yield* renderStackFailure(
              fixture.plan(changedDeploymentStack),
            );
            expect(message).toContain("conflicting");
          }
          expect(mutations(sandbox.network.calls)).toEqual([
            "updateProject",
            "createDeployKey",
          ]);
          const unchangedDeployment =
            yield* sandbox.managementClient.getDeployment(
              existingDeployment.name,
            );
          expect(unchangedDeployment).toMatchObject({
            reference: "production-notes",
          });
        }),
    );

    it.effect(
      "requires a new key resource instead of replacing credentials on a prop change",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* createProject(
            sandbox,
            sandbox.projectName("keys"),
          );
          const deployment = yield* sandbox.managementClient.createDeployment(
            projectId,
            { type: "prod" },
          );
          const declareKey = (
            allowedAction: "deployment:deploy" | "deployment:env:write",
          ) =>
            Convex.DeployKey("Key", {
              deployment: { name: deployment.name },
              name: "writer",
              allowedActions: [allowedAction],
            }).pipe(Effect.asVoid);
          const fixture = sandbox.stackFixture();
          yield* fixture.deploy(declareKey("deployment:deploy"));
          const refused = yield* renderStackFailure(
            fixture.deploy(declareKey("deployment:env:write")),
          );
          expect(refused).toContain("DeployKeyChangeRequiresNewResource");
          expect(mutations(sandbox.network.calls)).toEqual(["createDeployKey"]);
        }),
    );

    it.effect(
      "refuses a key whose saved secret is lost and reissues one revoked outside the stack",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* createProject(
            sandbox,
            sandbox.projectName("keys"),
          );
          const deployment = yield* sandbox.managementClient.createDeployment(
            projectId,
            { type: "prod" },
          );
          for (const lostCopy of ["state", "remote"] as const) {
            const fixture = sandbox.stackFixture();
            const declared = Convex.DeployKey("Key", {
              deployment: { name: deployment.name },
              name: `writer-${lostCopy}`,
            }).pipe(Effect.asVoid);
            yield* fixture.deploy(declared);
            const deployKeyState = fixture.rows.Fixture.test.Key;
            const issuedKeys = yield* sandbox.managementClient.listDeployKeys(
              deployment.name,
            );
            const issuedKey = Array.findFirst(
              issuedKeys,
              (candidateKey) =>
                candidateKey.name === `writer-${lostCopy}` ||
                String.startsWith(`writer-${lostCopy} (`)(candidateKey.name),
            );
            if (lostCopy === "remote") {
              if (issuedKey._tag === "Some") {
                yield* sandbox.managementClient.deleteDeployKey(
                  deployment.name,
                  { id: issuedKey.value.name },
                );
              }
            } else if (deployKeyState.attr !== undefined) {
              delete deployKeyState.attr.deployKey;
            }
            const createdBefore = countCalls(
              sandbox.network.calls,
              "createDeployKey",
            );
            const result = yield* Effect.exit(fixture.deploy(declared));
            const createdDuringRetry =
              countCalls(sandbox.network.calls, "createDeployKey") -
              createdBefore;
            if (lostCopy === "remote") {
              expect(Exit.isSuccess(result)).toBe(true);
              expect(createdDuringRetry).toBe(1);
            } else {
              expect(Exit.isFailure(result)).toBe(true);
              if (Exit.isFailure(result)) {
                expect(Cause.pretty(result.cause)).toContain(
                  "missing saved secret",
                );
              }
              expect(createdDuringRetry).toBe(0);
            }
          }
        }),
    );

    it.effect(
      "manages an existing project or deployment only with adoption and refuses an ambiguous project",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("notes");
          const projectId = yield* createProject(sandbox, projectName);
          const existingDeployment =
            yield* sandbox.managementClient.createDeployment(projectId, {
              type: "prod",
              reference: "notes",
            });
          const existingProject = Convex.Project("Project", {
            teamId: sandbox.teamId,
            name: projectName,
          }).pipe(Effect.map((project) => project.projectId));
          const existingDeploymentDeclaration = Convex.Deployment(
            "Deployment",
            { projectId, type: "prod", reference: "notes" },
          ).pipe(Effect.map((deployment) => deployment.name));
          const fixture = sandbox.stackFixture();
          const unownedProject = yield* renderStackFailure(
            fixture.plan(existingProject),
          );
          expect(unownedProject).toContain("OwnedBySomeoneElse");
          const unownedDeployment = yield* renderStackFailure(
            fixture.plan(existingDeploymentDeclaration),
          );
          expect(unownedDeployment).toContain("OwnedBySomeoneElse");
          const adopted = yield* fixture.deploy(
            Effect.all([existingProject, existingDeploymentDeclaration], {
              concurrency: 1,
            }).pipe(adopt()),
          );
          expect(adopted).toEqual([projectId, existingDeployment.name]);
          yield* createProject(sandbox, projectName);
          const ambiguous = yield* renderStackFailure(
            sandbox.stackFixture().plan(existingProject.pipe(adopt())),
          );
          expect(ambiguous).toContain("AmbiguousProject");
          expect(mutations(sandbox.network.calls)).toEqual(["updateProject"]);
          const adoptedProject =
            yield* sandbox.managementClient.getProject(projectId);
          expect(adoptedProject.tags).toEqual([
            expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
          ]);
        }),
    );

    it.effect.each(["createProject", "createDeployment"] as const)(
      "finds a %s whose response was lost by its generated name, resuming a tagged project and refusing an untagged deployment without adoption",
      (lostOperation) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const generated = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
            });
            yield* Convex.Deployment("Deployment", {
              projectId: project.projectId,
              type: "prod",
            });
            return project.projectId;
          });
          const fixture = sandbox.stackFixture();
          sandbox.network.on(lostOperation, Network.loseResponse);
          const interrupted = yield* renderStackFailure(
            fixture.deploy(generated),
          );
          expect(interrupted).toContain("TransportError");
          sandbox.network.on(lostOperation, undefined);
          if (lostOperation === "createProject") {
            yield* fixture.deploy(generated);
          } else {
            const retried = yield* renderStackFailure(
              fixture.deploy(generated),
            );
            expect(retried).toContain("OwnedBySomeoneElse");
          }
          expect(countCalls(sandbox.network.calls, lostOperation)).toBe(1);
          const projectRow = fixture.rows.Fixture.test.Project;
          const { projectId } = yield* Schema.decodeUnknownEffect(
            Schema.Struct({ projectId: ProjectId.ProjectId }),
          )(projectRow.attr);
          const project = yield* sandbox.managementClient.getProject(projectId);
          expect(project.name).toMatch(/^alchemy-project-/u);
          const deployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          expect(
            Array.map(deployments, (deployment) =>
              deployment.kind === "cloud" ? deployment.reference : undefined,
            ),
          ).toEqual([expect.stringMatching(/^alchemy-deployment-/u)]);
        }),
    );

    it.effect(
      "finishes destroying a deployment and project after losing their delete responses",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const fixture = sandbox.stackFixture();
          const projectId = yield* fixture
            .deploy(
              Effect.gen(function* () {
                const project = yield* Convex.Project("Project", {
                  teamId: sandbox.teamId,
                  name: sandbox.projectName("notes"),
                }).pipe(RemovalPolicy.destroy());
                yield* Convex.Deployment("Deployment", {
                  projectId: project.projectId,
                  type: "prod",
                  reference: "notes",
                }).pipe(RemovalPolicy.destroy());
                return project.projectId;
              }),
            )
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProjectId.ProjectId)),
            );
          sandbox.network.on("deleteDeployment", Network.loseResponse);
          sandbox.network.on("deleteProject", Network.loseResponse);
          const first = yield* renderStackFailure(fixture.deploy(Effect.void));
          const second = yield* renderStackFailure(fixture.deploy(Effect.void));
          yield* fixture.deploy(Effect.void);
          expect([first, second]).toEqual([
            expect.stringContaining("TransportError"),
            expect.stringContaining("TransportError"),
          ]);
          expect(mutations(sandbox.network.calls)).toEqual([
            "createProject",
            "createDeployment",
            "deleteDeployment",
            "deleteProject",
          ]);
          const remainingProjects = yield* teamProjects(sandbox, [projectId]);
          expect(remainingProjects).toEqual([]);
        }),
    );

    it.effect.each([undefined, "initial"])(
      "restores the managed name and reference after an outside change and a logical ID move, initial=%s",
      (chosenLabel) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const chosenName =
            chosenLabel === undefined
              ? undefined
              : sandbox.projectName(chosenLabel);
          const declareNotes = (moved: boolean, name: string | undefined) =>
            Effect.gen(function* () {
              const project = yield* Convex.Project(
                moved ? "MovedProject" : "Project",
                name === undefined
                  ? { teamId: sandbox.teamId }
                  : { teamId: sandbox.teamId, name },
              ).pipe(moved ? Rename.renamedFrom("Project") : identity);
              const hosted = {
                projectId: project.projectId,
                type: "prod",
              } as const;
              const deployment = yield* Convex.Deployment(
                moved ? "MovedDeployment" : "Deployment",
                chosenLabel === undefined || moved
                  ? hosted
                  : { ...hosted, reference: chosenLabel },
              ).pipe(moved ? Rename.renamedFrom("Deployment") : identity);
              return { projectId: project.projectId, deployment };
            });
          const fixture = sandbox.stackFixture();
          const { projectId, deployment } = yield* fixture
            .deploy(declareNotes(false, chosenName))
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
            );
          const managedProject =
            yield* sandbox.managementClient.getProject(projectId);
          const managedDeployment =
            yield* sandbox.managementClient.getDeployment(deployment.name);
          yield* sandbox.managementClient.updateProject(projectId, {
            name: sandbox.projectName("external"),
          });
          yield* sandbox.managementClient.updateDeployment(deployment.name, {
            reference: "external",
          });
          yield* fixture.deploy(declareNotes(true, undefined));
          const movedProject =
            yield* sandbox.managementClient.getProject(projectId);
          expect(movedProject.name).toBe(managedProject.name);
          expect(movedProject.tags).toEqual([
            expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
          ]);
          expect(movedProject.tags).not.toEqual(managedProject.tags);
          const movedDeployment = yield* sandbox.managementClient.getDeployment(
            deployment.name,
          );
          expect(movedDeployment).toEqual(managedDeployment);
          expect(mutations(sandbox.network.calls)).toEqual([
            "createProject",
            "createDeployment",
            "updateProject",
            "updateDeployment",
          ]);
        }),
    );

    it.effect(
      "refuses to adopt or destroy a deployment with the requested reference in another region",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* createProject(
            sandbox,
            sandbox.projectName("notes"),
          );
          const existingDeployment =
            yield* sandbox.managementClient.createDeployment(projectId, {
              type: "prod",
              reference: "notes",
            });
          const fixture = sandbox.stackFixture();
          const refused = yield* renderStackFailure(
            fixture.deploy(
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
          yield* fixture.deploy(Effect.void);
          const deployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          expect(
            Array.map(deployments, (deployment) => deployment.name),
          ).toEqual([existingDeployment.name]);
          expect(mutations(sandbox.network.calls)).toEqual([
            "createDeployment",
          ]);
        }),
    );

    it.effect(
      "generates distinct Convex names for each resource kind and each new instance",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const unnamed = Effect.gen(function* () {
            const project = yield* Convex.Project("Project", {
              teamId: sandbox.teamId,
            });
            const deployment = yield* Convex.Deployment("Deployment", {
              projectId: project.projectId,
              type: "prod",
            });
            yield* Convex.DeployKey("Key", { deployment });
            return { projectId: project.projectId, deployment };
          });
          const firstStack = yield* sandbox
            .stackFixture()
            .deploy(unnamed)
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
            );
          const secondStack = yield* sandbox
            .stackFixture()
            .deploy(unnamed)
            .pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ProvisionedOutputs)),
            );
          const names = yield* Effect.forEach(
            [firstStack, secondStack],
            ({ projectId, deployment }) =>
              Effect.gen(function* () {
                const project =
                  yield* sandbox.managementClient.getProject(projectId);
                const convexDeployment =
                  yield* sandbox.managementClient.getDeployment(
                    deployment.name,
                  );
                const issuedKeys =
                  yield* sandbox.managementClient.listDeployKeys(
                    deployment.name,
                  );
                return [
                  project.name,
                  convexDeployment.kind === "cloud"
                    ? convexDeployment.reference
                    : "",
                  ...Array.map(issuedKeys, (issuedKey) => issuedKey.name),
                ];
              }),
            { concurrency: 1 },
          ).pipe(Effect.map(Array.flatten));
          expect(names).toEqual([
            expect.stringMatching(/^alchemy-project-/u),
            expect.stringMatching(/^alchemy-deployment-/u),
            expect.stringMatching(/^alchemy-key-/u),
            expect.stringMatching(/^alchemy-project-/u),
            expect.stringMatching(/^alchemy-deployment-/u),
            expect.stringMatching(/^alchemy-key-/u),
          ]);
          expect(new Set(names).size).toBe(6);
        }),
    );

    it.effect(
      "sends Convex a valid deployment reference for an all-numeric instance ID",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* createProject(
            sandbox,
            sandbox.projectName("numeric"),
          );
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              vi
                .spyOn(crypto, "getRandomValues")
                .mockImplementation((array) => {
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
          yield* sandbox
            .stackFixture()
            .deploy(
              Convex.Deployment("Deployment", { projectId, type: "prod" }).pipe(
                Effect.asVoid,
              ),
            );
          const deployments =
            yield* sandbox.managementClient.listDeployments(projectId);
          const references = Array.map(deployments, (deployment) =>
            deployment.kind === "cloud" ? deployment.reference : "",
          );
          expect(references).toEqual([
            expect.stringContaining("12121212121212121212121212121212"),
          ]);
        }),
    );
  },
);
