import type { Deployment as Direct } from "@confect/deploy";
import type { ManagementApi } from "@confect/platform";
import type * as Provider from "alchemy/Provider";
import type * as Report from "alchemy/Report";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * @internal
 */
export interface Properties {
  readonly projectId: ManagementApi.ProjectId;
  readonly teamId: ManagementApi.TeamId;
  readonly type: ManagementApi.CreateDeploymentType;
}

/**
 * @internal
 */
export interface DeploymentProperties extends Properties {
  readonly projectFqn: string;
}

/**
 * @internal
 */
export interface Identity extends Properties {
  readonly deploymentName: ManagementApi.DeploymentName;
  readonly reference: ManagementApi.DeploymentReference;
  readonly region: ManagementApi.RegionName;
}

/**
 * @internal
 */
export interface Attributes extends Identity {
  readonly deploymentId: ManagementApi.DeploymentId;
  readonly url: string;
  readonly siteUrl: string;
  readonly expiresAt: number | null;
}

/**
 * @internal
 */
export class WithDeployKey extends Context.Service<
  WithDeployKey,
  (
    target: Identity,
    deploymentId: number,
    origin: string,
    session: Report.ScopedPlanStatusSession,
    push: Effect.Effect<Direct.Commit, Direct.PushError, Direct.Target>,
  ) => Effect.Effect<Direct.Commit, Provider.ProviderError>
>()("@confect/alchemy/internal/CloudTarget/WithDeployKey") {}
