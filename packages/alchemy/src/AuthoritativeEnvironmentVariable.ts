import * as Provider from "alchemy/Provider";
import { AuthoritativeEnvironmentVariable } from "./internal/Resources.js";
import { writer as provider } from "./internal/Environment.js";
export {
  AuthoritativeEnvironmentVariable,
  type AuthoritativeEnvironmentVariableProps,
  type AuthoritativeEnvironmentVariableAttributes,
} from "./internal/Resources.js";
export { provider };
/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.AuthoritativeEnvironmentVariable`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(
  AuthoritativeEnvironmentVariable,
  provider,
);
export { AuthoritativeEnvironmentVariableIdentityChange } from "./internal/DomainErrors.js";
