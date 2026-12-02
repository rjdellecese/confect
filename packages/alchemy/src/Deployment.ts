import * as Provider from "alchemy/Provider";
import { Deployment } from "./internal/Resources.js";
import { deployments as provider } from "./internal/Infrastructure.js";
export {
  Deployment,
  type DeploymentProps,
  type DeploymentAttributes,
} from "./internal/Resources.js";
export { provider };
/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Deployment`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(Deployment, provider);
export {
  DeploymentIdentityChange,
  UnsupportedLocalDeployment,
  AmbiguousDeployment,
} from "./internal/DomainErrors.js";
