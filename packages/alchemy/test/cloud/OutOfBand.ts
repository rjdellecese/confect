import type { ManagementApi } from "@confect/platform";
import * as DeploymentClient from "@confect/platform/DeploymentClient";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as PlatformError from "@confect/platform/PlatformError";
import type * as ProjectId from "@confect/platform/ProjectId";
import type * as TeamId from "@confect/platform/TeamId";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type * as Cloud from "./Cloud.js";

/**
 * The start of every project name that the cloud suite chooses. The global
 * setup deletes leftover projects with this prefix.
 */
export const projectNamePrefix = "confect-alchemy-test";

/**
 * `length` random hexadecimal characters, at most eight, that keep names from
 * colliding across tests and runs.
 */
export const randomId = (length: number) =>
  String.slice(0, length)(SecureRandom.uuidV4Unsafe());

/**
 * A management client for changes and checks outside a stack, authorized by
 * `CONVEX_ACCESS_TOKEN` and reaching Convex through the `HttpClient` in
 * context.
 */
export const managementClient = Config.Redacted("CONVEX_ACCESS_TOKEN").pipe(
  Effect.flatMap(ManagementClient.make),
);

/**
 * The team of the suite's access token, which must be a team token.
 */
export const tokenTeamId = (
  outOfBandManagementClient: ManagementClient.Service,
) =>
  outOfBandManagementClient.getTokenDetails.pipe(
    Effect.flatMap((tokenDetails) =>
      tokenDetails.type === "teamToken"
        ? Effect.succeed(tokenDetails.teamId)
        : Effect.die("The cloud suite needs a team access token"),
    ),
  );

/**
 * Runs a request or stack operation again, up to three times, after Convex
 * answers with a 500, which it does now and then for a request that succeeds
 * when repeated.
 */
export const retryInternalServerError = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.retry({
      while: (requestFailure) =>
        PlatformError.InternalServerError.is(requestFailure),
      times: 3,
      schedule: Schedule.spaced("1 second"),
    }),
  );

/**
 * Deletes a project, treating one that no longer exists as deleted.
 */
export const deleteProject = (
  outOfBandManagementClient: ManagementClient.Service,
  projectId: ProjectId.ProjectId,
) =>
  outOfBandManagementClient
    .deleteProject(projectId)
    .pipe(Effect.catchTag("NotFound", () => Effect.void));

/**
 * Deletes every project of the team whose name starts with `namePrefix`.
 */
export const deleteProjectsNamed = (
  outOfBandManagementClient: ManagementClient.Service,
  teamId: TeamId.TeamId,
  namePrefix: string,
) =>
  outOfBandManagementClient.streamProjects(teamId).pipe(
    Stream.filter((project) => String.startsWith(namePrefix)(project.name)),
    Stream.runForEach((project) =>
      deleteProject(outOfBandManagementClient, project.id),
    ),
  );

/**
 * A cloud deployment's name and URL, as a stack declares its target.
 */
export interface DeploymentTarget {
  readonly name: DeploymentName.DeploymentName;
  readonly url: string;
}

/**
 * The target of a deployment that Convex hosts.
 */
export const deploymentTarget = (
  deployment: ManagementApi.PlatformDeploymentResponse,
) =>
  deployment.kind === "cloud"
    ? Effect.succeed<DeploymentTarget>({
        name: deployment.name,
        url: deployment.deploymentUrl,
      })
    : Effect.die(`Expected a cloud deployment, got ${deployment.name}`);

/**
 * Creates a project outside the stack, named after `label`.
 */
export const createProject = (sandbox: Cloud.Sandbox, label: string) =>
  sandbox.managementClient
    .createProject(sandbox.teamId, { projectName: sandbox.projectName(label) })
    .pipe(Effect.map((createdProject) => createdProject.projectId));

/**
 * Creates a production deployment outside the stack.
 */
export const createDeployment = (
  sandbox: Cloud.Sandbox,
  projectId: ProjectId.ProjectId,
  reference: string,
) =>
  sandbox.managementClient
    .createDeployment(projectId, { type: "prod", reference })
    .pipe(Effect.flatMap(deploymentTarget));

/**
 * Creates a project with a production deployment referenced as `notes`, outside
 * the stack.
 */
export const createNotesDeployment = (sandbox: Cloud.Sandbox) =>
  Effect.gen(function* () {
    const projectId = yield* createProject(sandbox, "notes");
    const target = yield* createDeployment(sandbox, projectId, "notes");
    return { projectId, target };
  });

/**
 * Issues a deploy key outside the stack and returns its secret.
 */
export const issueDeployKey = (
  sandbox: Cloud.Sandbox,
  deploymentName: DeploymentName.DeploymentName,
  name: string,
) =>
  sandbox.managementClient
    .createDeployKey(deploymentName, { name })
    .pipe(Effect.map((issuedKey) => issuedKey.deployKey));

/**
 * The team's projects named `projectName`.
 */
export const projectsNamed = (sandbox: Cloud.Sandbox, projectName: string) =>
  sandbox.managementClient.streamProjects(sandbox.teamId).pipe(
    Stream.filter((project) => project.name === projectName),
    Stream.runCollect,
  );

/**
 * The name a key was requested with. Convex appends ` (<uuid>)` to a requested
 * name that another key already has.
 */
export const requestedKeyName = String.replace(
  / \([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/u,
  "",
);

/**
 * The requested names of a deployment's keys, in alphabetical order.
 */
export const requestedKeyNames = (
  sandbox: Cloud.Sandbox,
  deploymentName: DeploymentName.DeploymentName,
) =>
  sandbox.managementClient.listDeployKeys(deploymentName).pipe(
    Effect.map((issuedKeys) =>
      Array.sort(
        Array.map(issuedKeys, (issuedKey) => requestedKeyName(issuedKey.name)),
        Order.String,
      ),
    ),
  );

/**
 * Reads a deployment's environment variables through its deployment API with a
 * short-lived key that may only view them. The key is revoked before the Effect
 * completes.
 */
export const readEnvironment = (
  sandbox: Cloud.Sandbox,
  target: DeploymentTarget,
) =>
  Effect.acquireUseRelease(
    sandbox.managementClient.createDeployKey(target.name, {
      name: "environment-reader",
      allowedActions: ["deployment:env:view"],
    }),
    (readerKey) =>
      DeploymentClient.make(target.url, readerKey.deployKey).pipe(
        Effect.flatMap(
          (deploymentClient) => deploymentClient.listEnvironmentVariables,
        ),
        Effect.map(({ environmentVariables }) =>
          Record.map(environmentVariables, Redacted.value),
        ),
      ),
    (readerKey) =>
      sandbox.managementClient
        .deleteDeployKey(target.name, { id: readerKey.deployKey })
        .pipe(Effect.orDie),
  );

/**
 * Waits until twenty consecutive writes to a deleted deployment, a second
 * apart, answer a bare 404. For about twenty seconds after Convex deletes a
 * deployment, its deployment API still accepts some writes.
 */
export const awaitForgottenDeployment = (
  target: DeploymentTarget,
  deployKey: Redacted.Redacted<string>,
) =>
  DeploymentClient.make(target.url, deployKey).pipe(
    Effect.flatMap((deploymentClient) =>
      deploymentClient.updateEnvironmentVariables({ PROBE: "forgotten" }).pipe(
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
