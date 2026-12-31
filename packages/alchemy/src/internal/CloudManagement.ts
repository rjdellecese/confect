import type { ManagementApi, ManagementClient } from "@confect/platform";
import * as Effect from "effect/Effect";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as CloudError from "./CloudError";
import type * as CloudTarget from "./CloudTarget";

/**
 * @internal
 */
export const request = <A, E extends { readonly _tag: string }>(
  operation: string,
  effect: Effect.Effect<A, E>,
) =>
  effect.pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.withTracerEnabled(false),
    Effect.timeout("30 seconds"),
    Effect.mapError(({ _tag }) =>
      CloudError.ManagementError.make({ operation, reason: _tag }),
    ),
  );

/**
 * @internal
 */
export const teamId = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
) {
  const token = yield* request("getTokenDetails", client.getTokenDetails);
  if (token.type !== "teamToken") {
    return yield* CloudError.IdentityError.make({ field: "team" });
  }
  return token.teamId;
});

/**
 * @internal
 */
export const verifyProject = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  identity: Pick<CloudTarget.Properties, "projectId" | "teamId">,
) {
  if ((yield* teamId(client)) !== identity.teamId) {
    return yield* CloudError.IdentityError.make({ field: "team" });
  }
  const project = yield* request(
    "getProject",
    client.getProject(identity.projectId),
  );
  if (project.teamId !== identity.teamId || project.id !== identity.projectId) {
    return yield* CloudError.IdentityError.make({ field: "project" });
  }
  return project;
});

/**
 * @internal
 */
export const attributes = Effect.fnUntraced(function* (
  deployment: ManagementApi.PlatformDeploymentResponse,
  properties: CloudTarget.Properties,
  reference: string,
) {
  if (
    deployment.kind !== "cloud" ||
    deployment.projectId !== properties.projectId ||
    deployment.deploymentType !== properties.type ||
    deployment.reference !== reference
  ) {
    return yield* CloudError.IdentityError.make({ field: "deployment" });
  }
  const url = String.replace(/\/$/u, "")(deployment.deploymentUrl);
  const match =
    /^https:\/\/([a-z0-9-]+)(?:\.[a-z0-9-]+)?\.convex\.cloud$/u.exec(url);
  if (match === null || match[1] !== deployment.name || match[0] !== url) {
    return yield* CloudError.IdentityError.make({ field: "origin" });
  }
  return {
    teamId: properties.teamId,
    projectId: deployment.projectId,
    type: deployment.deploymentType,
    deploymentId: deployment.id,
    deploymentName: deployment.name,
    region: deployment.region,
    reference: deployment.reference,
    url,
    siteUrl: String.replace(/\.cloud$/u, ".site")(url),
    expiresAt: deployment.expiresAt ?? null,
  } satisfies CloudTarget.Attributes;
});

/**
 * @internal
 */
export const verifyDeployment = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  target: CloudTarget.Identity,
  deploymentId: number,
  origin: string,
) {
  yield* verifyProject(client, target);
  const deployment = yield* request(
    "getDeployment",
    client.getDeployment(target.deploymentName),
  );
  const current = yield* attributes(deployment, target, target.reference);
  if (
    current.deploymentId !== deploymentId ||
    current.deploymentName !== target.deploymentName ||
    current.region !== target.region ||
    current.url !== origin
  ) {
    return yield* CloudError.IdentityError.make({ field: "deployment" });
  }
  return current;
});
