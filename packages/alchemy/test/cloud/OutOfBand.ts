import type { ManagementApi } from "@confect/platform";
import * as DeploymentClient from "@confect/platform/DeploymentClient";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import type * as ProjectId from "@confect/platform/ProjectId";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type * as Cloud from "./Cloud.js";

type Sandbox = Effect.Success<typeof Cloud.sandbox>;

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
export const createProject = (sandbox: Sandbox, label: string) =>
  sandbox.managementClient
    .createProject(sandbox.teamId, { projectName: sandbox.projectName(label) })
    .pipe(Effect.map((createdProject) => createdProject.projectId));

/**
 * Creates a production deployment outside the stack.
 */
export const createDeployment = (
  sandbox: Sandbox,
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
export const createNotesDeployment = (sandbox: Sandbox) =>
  Effect.gen(function* () {
    const projectId = yield* createProject(sandbox, "notes");
    const target = yield* createDeployment(sandbox, projectId, "notes");
    return { projectId, target };
  });

/**
 * Issues a deploy key outside the stack and returns its secret.
 */
export const issueDeployKey = (
  sandbox: Sandbox,
  deploymentName: DeploymentName.DeploymentName,
  name: string,
) =>
  sandbox.managementClient
    .createDeployKey(deploymentName, { name })
    .pipe(Effect.map((issuedKey) => issuedKey.deployKey));

/**
 * The team's projects named `projectName`.
 */
export const projectsNamed = (sandbox: Sandbox, projectName: string) =>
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
  sandbox: Sandbox,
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
export const readEnvironment = (sandbox: Sandbox, target: DeploymentTarget) =>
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
