import type { ManagementApi, ManagementClient } from "@confect/platform";
import type { Deployment as Direct } from "@confect/deploy";
import type { DeploymentIdentifier } from "../Functions";
import { SiteUrl } from "@confect/platform";
import * as Effect from "effect/Effect";
import * as String from "effect/String";
import * as CloudError from "./CloudError";
import type * as CloudTarget from "./CloudTarget";

/**
 * @internal
 */
export const request = <A, E extends { readonly _tag: string }>(
  operation: keyof ManagementClient.Service,
  effect: Effect.Effect<A, E>,
) =>
  effect.pipe(
    Effect.withTracerEnabled(false),
    Effect.timeout("30 seconds"),
    Effect.mapError(({ _tag }) =>
      CloudError.ManagementError.make({ operation, reason: _tag }),
    ),
  );

/**
 * @internal
 */
export const teamToken = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
) {
  const token = yield* request("getTokenDetails", client.getTokenDetails);
  if (token.type !== "teamToken") {
    return yield* CloudError.IdentityError.make({ field: "team" });
  }
  return token;
});

/**
 * @internal
 */
export const verifyProject = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  identity: Pick<CloudTarget.Properties, "projectId" | "teamId">,
) {
  const token = yield* teamToken(client);
  if (token.teamId !== identity.teamId) {
    return yield* CloudError.IdentityError.make({ field: "team" });
  }
  const project = yield* request(
    "getProject",
    client.getProject(identity.projectId),
  );
  if (project.teamId !== identity.teamId || project.id !== identity.projectId) {
    return yield* CloudError.IdentityError.make({ field: "project" });
  }
  return { project, tokenId: token.id };
});

/**
 * @internal
 */
export const attributes = Effect.fnUntraced(function* (
  deployment: ManagementApi.PlatformDeploymentResponse,
  properties: CloudTarget.Properties,
  reference: ManagementApi.DeploymentReference,
) {
  if (
    deployment.kind !== "cloud" ||
    deployment.projectId !== properties.projectId ||
    deployment.deploymentType !== properties.type ||
    deployment.reference !== reference ||
    deployment.isDefault ||
    (properties.type === "preview" &&
      deployment.previewIdentifier !== undefined &&
      deployment.previewIdentifier !== null &&
      reference !== `preview/${deployment.previewIdentifier}`)
  ) {
    return yield* CloudError.IdentityError.make({ field: "deployment" });
  }
  const url = deployment.deploymentUrl;
  return {
    teamId: properties.teamId,
    projectId: deployment.projectId,
    type: deployment.deploymentType,
    deploymentId: deployment.id,
    deploymentName: deployment.name,
    region: deployment.region,
    reference: deployment.reference,
    url,
    siteUrl: SiteUrl.SiteUrl.make(String.replace(/\.cloud$/u, ".site")(url)),
    expiresAt: deployment.expiresAt ?? null,
  } satisfies CloudTarget.Attributes;
});

/**
 * @internal
 */
export const verifyDeployment = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  target: CloudTarget.Identity,
  deploymentId: ManagementApi.DeploymentId | (DeploymentIdentifier & number),
  origin: Direct.Origin | ManagementApi.DeploymentUrl,
) {
  const { tokenId } = yield* verifyProject(client, target);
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
  return { current, tokenId };
});
