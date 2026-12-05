import { Convex } from "@confect/alchemy";
import * as DeploymentClient from "@confect/platform/DeploymentClient";
import * as PlatformError from "@confect/platform/PlatformError";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import { expect, layer } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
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

const ProjectOutputs = Schema.Struct({
  projectId: ProjectId.ProjectId,
  slug: ProjectSlug.ProjectSlug,
});

const keysNamed = (
  deployment: OutOfBand.DeploymentTarget,
  names: ReadonlyArray<string>,
) =>
  Effect.forEach(
    names,
    (name) =>
      Convex.DeployKey(name, {
        name,
        deployment,
        allowedActions: ["deployment:deploy"],
      }),
    { concurrency: 1 },
  );

/**
 * Waits until twenty consecutive writes to a deleted deployment, a second
 * apart, answer a bare 404. For about twenty seconds after Convex deletes a
 * deployment, its deployment API still accepts some writes.
 */
const awaitForgottenDeployment = (
  target: OutOfBand.DeploymentTarget,
  deployKey: Redacted.Redacted<string>,
) =>
  DeploymentClient.make(target.url, deployKey).pipe(
    Effect.flatMap((deploymentClient) =>
      deploymentClient.updateEnvironmentVariables({ TOKEN: "forgotten" }).pipe(
        Effect.flip,
        Effect.filterOrFail(
          (writeFailure) =>
            PlatformError.NotFound.is(writeFailure) &&
            writeFailure.code === undefined,
        ),
        Effect.repeat({ times: 19, schedule: Schedule.spaced("1 second") }),
        Effect.retry({ times: 30, schedule: Schedule.spaced("1 second") }),
      ),
    ),
  );

layer(Cloud.layer, { excludeTestServices: true })(
  "converging with Convex",
  (it) => {
    it.effect(
      "refreshes project output drift and an externally deleted project",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("managed");
          const fixture = sandbox.stackFixture();
          const deployProject = fixture
            .deploy(
              Convex.Project("P", {
                teamId: sandbox.teamId,
                name: projectName,
              }).pipe(
                Effect.map((project) => ({
                  projectId: project.projectId,
                  slug: project.slug,
                })),
              ),
            )
            .pipe(Effect.flatMap(Schema.decodeUnknownEffect(ProjectOutputs)));
          const { projectId } = yield* deployProject;
          const editedSlug = sandbox.projectName("edited");
          yield* sandbox.managementClient
            .updateProject(projectId, { slug: editedSlug })
            .pipe(
              Effect.retry({
                while: (updateFailure) =>
                  PlatformError.InternalServerError.is(updateFailure),
                times: 3,
                schedule: Schedule.spaced("1 second"),
              }),
            );
          const refreshed = yield* deployProject;
          expect(refreshed.slug).toBe(editedSlug);
          yield* sandbox.managementClient.updateProject(projectId, {
            name: sandbox.projectName("renamed"),
          });
          yield* deployProject;
          expect(countCalls(sandbox.network.calls, "updateProject")).toBe(1);
          const restoredProject =
            yield* sandbox.managementClient.getProject(projectId);
          expect(restoredProject).toMatchObject({
            id: projectId,
            name: projectName,
          });
          yield* sandbox.managementClient.deleteProject(projectId);
          const recreated = yield* deployProject;
          expect(recreated.projectId).not.toBe(projectId);
          expect(countCalls(sandbox.network.calls, "createProject")).toBe(2);
        }),
    );

    it.effect(
      "checks the live deployment reference during ordinary planning and restores it",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectId = yield* OutOfBand.createProject(sandbox, "notes");
          const existing = yield* OutOfBand.createDeployment(
            sandbox,
            projectId,
            "notes",
          );
          const fixture = sandbox.stackFixture();
          const deployment = Convex.Deployment("D", {
            type: "prod",
            projectId,
            reference: "notes",
          }).pipe(
            adopt(),
            Effect.map((deploymentAttributes) => deploymentAttributes.url),
          );
          const adoptedUrl = yield* fixture.deploy(deployment);
          expect(adoptedUrl).toBe(existing.url);
          yield* sandbox.managementClient.updateDeployment(existing.name, {
            reference: "changed",
          });
          const plan = yield* fixture.plan(deployment);
          expect(plan.resources.D.action).toBe("update");
          yield* fixture.deploy(deployment);
          const restoredDeployment =
            yield* sandbox.managementClient.getDeployment(existing.name);
          expect(restoredDeployment).toMatchObject({ reference: "notes" });
          expect(mutations(sandbox.network.calls)).toEqual([
            "updateDeployment",
          ]);
        }),
    );

    it.effect.each([false, true])(
      "refuses a project found only after planning, then adopts it on the next deploy only when authorized (authorized: %s)",
      (allowed) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const projectName = sandbox.projectName("found");
          const foundProjectIds: Array<ProjectId.ProjectId> = [];
          sandbox.network.on("listProjects", (forward) =>
            forward.pipe(
              Effect.tap(() => {
                sandbox.network.on("listProjects", undefined);
                return OutOfBand.createProject(sandbox, "found").pipe(
                  Effect.map((projectId) => foundProjectIds.push(projectId)),
                  Effect.orDie,
                );
              }),
            ),
          );
          const fixture = sandbox.stackFixture();
          const declared = Convex.Project("P", {
            teamId: sandbox.teamId,
            name: projectName,
          }).pipe(
            adopt(allowed),
            Effect.map((project) => project.projectId),
          );
          const late = yield* renderStackFailure(fixture.deploy(declared));
          expect(late).toContain("AdoptionRequired");
          if (allowed) {
            const projectId = yield* fixture.deploy(declared);
            expect([projectId]).toEqual(foundProjectIds);
          } else {
            const planned = yield* renderStackFailure(fixture.deploy(declared));
            expect(planned).toContain("OwnedBySomeoneElse");
          }
          expect(countCalls(sandbox.network.calls, "createProject")).toBe(0);
          const namedProjects = yield* OutOfBand.projectsNamed(
            sandbox,
            projectName,
          );
          expect(Array.map(namedProjects, (project) => project.id)).toEqual(
            foundProjectIds,
          );
        }),
    );

    it.effect.each([false, true])(
      "tracks a uniquified key by ID and revokes only a newly issued opaque key when its metadata cannot be verified (ambiguous: %s)",
      (ambiguous) =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const { projectId, target } =
            yield* OutOfBand.createNotesDeployment(sandbox);
          const elsewhere = yield* OutOfBand.createDeployment(
            sandbox,
            projectId,
            "elsewhere",
          );
          yield* OutOfBand.issueDeployKey(sandbox, target.name, "preexisting");
          yield* OutOfBand.issueDeployKey(sandbox, elsewhere.name, "writer");
          const concurrentKeys: Array<Redacted.Redacted<string>> = [];
          if (ambiguous) {
            sandbox.network.on("createDeployKey", (forward) =>
              forward.pipe(
                Effect.tap(() => {
                  sandbox.network.on("createDeployKey", undefined);
                  return sandbox.managementClient
                    .createDeployKey(target.name, {
                      name: "writer",
                      allowedActions: ["deployment:deploy"],
                    })
                    .pipe(
                      Effect.map((concurrentKey) =>
                        concurrentKeys.push(concurrentKey.deployKey),
                      ),
                      Effect.orDie,
                    );
                }),
              ),
            );
          }
          const fixture = sandbox.stackFixture();
          const declared = Convex.DeployKey("K", {
            name: "writer",
            deployment: target,
            allowedActions: ["deployment:deploy"],
          }).pipe(Effect.map((deployKey) => deployKey.name));
          if (ambiguous) {
            const message = yield* renderStackFailure(fixture.deploy(declared));
            expect(message).toContain("DeployKeyRecoveryRequired");
            expect(message).not.toContain(`${target.name}|`);
            expect(countCalls(sandbox.network.calls, "deleteDeployKey")).toBe(
              1,
            );
            const keyNamesAfterRevocation = yield* OutOfBand.requestedKeyNames(
              sandbox,
              target.name,
            );
            expect(keyNamesAfterRevocation).toEqual(["preexisting", "writer"]);
            yield* Effect.forEach(
              concurrentKeys,
              (concurrentKey) =>
                sandbox.managementClient.deleteDeployKey(target.name, {
                  id: concurrentKey,
                }),
              { concurrency: 1 },
            );
            const keyNamesWithoutConcurrentKey =
              yield* OutOfBand.requestedKeyNames(sandbox, target.name);
            expect(keyNamesWithoutConcurrentKey).toEqual(["preexisting"]);
          } else {
            const issuedName = yield* fixture
              .deploy(declared)
              .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.String)));
            expect(issuedName).toMatch(
              /^writer \([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/u,
            );
            const issuedKeys = yield* sandbox.managementClient.listDeployKeys(
              target.name,
            );
            expect(issuedKeys).toHaveLength(2);
            expect(issuedKeys).toContainEqual(
              expect.objectContaining({
                name: issuedName,
                allowedActions: ["deployment:deploy"],
              }),
            );
            yield* fixture.deploy(declared);
            expect(mutations(sandbox.network.calls)).toEqual([
              "createDeployKey",
            ]);
          }
        }),
    );

    it.effect("issues keys whose names share a prefix on one deployment", () =>
      Effect.gen(function* () {
        const sandbox = yield* Cloud.sandbox;
        const { target } = yield* OutOfBand.createNotesDeployment(sandbox);
        const fixture = sandbox.stackFixture();
        const names = ["ci-env", "ci_old", "ci"];
        yield* fixture.deploy(keysNamed(target, names.slice(0, 2)));
        yield* fixture.deploy(keysNamed(target, names));
        yield* fixture.deploy(keysNamed(target, names));
        const keyNames = yield* OutOfBand.requestedKeyNames(
          sandbox,
          target.name,
        );
        expect(keyNames).toEqual(["ci", "ci-env", "ci_old"]);
        expect(countCalls(sandbox.network.calls, "createDeployKey")).toBe(3);
      }),
    );

    it.effect(
      "fails a variable write to a deployment that answers a bare 404 or 503",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* Cloud.sandbox;
          const { target } = yield* OutOfBand.createNotesDeployment(sandbox);
          const deployKey = yield* OutOfBand.issueDeployKey(
            sandbox,
            target.name,
            "ci",
          );
          const fixture = sandbox.stackFixture();
          const token = Convex.EnvironmentVariable("Token", {
            deployment: target,
            deployKey,
            name: "TOKEN",
            value: "value",
          }).pipe(Effect.asVoid);
          yield* fixture.deploy(token);
          yield* sandbox.managementClient.deleteDeployment(target.name);
          yield* awaitForgottenDeployment(target, deployKey);
          const missing = yield* renderStackFailure(fixture.deploy(token));
          expect(missing).toMatch(/\bNotFound\b/u);
          sandbox.network.on(
            "updateEnvironmentVariables",
            Network.respond(503),
          );
          const unavailable = yield* renderStackFailure(fixture.deploy(token));
          expect(unavailable).toContain("ServiceUnavailable");
          expect(
            countCalls(sandbox.network.calls, "updateEnvironmentVariables"),
          ).toBe(3);
        }),
    );
  },
);
