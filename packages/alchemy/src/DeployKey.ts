import * as Provider from "alchemy/Provider";
import { DeployKey } from "./internal/Resources.js";
import { deployKeys as provider } from "./internal/Infrastructure.js";
export {
  DeployKey,
  type DeployKeyProps,
  type DeployKeyAttributes,
} from "./internal/Resources.js";
export { provider };
/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.DeployKey`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(DeployKey, provider);
export {
  DeployKeyRecoveryRequired,
  DeployKeyChangeRequiresNewResource,
} from "./internal/DomainErrors.js";
