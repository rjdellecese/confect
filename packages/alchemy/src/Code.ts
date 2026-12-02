import * as Provider from "alchemy/Provider";
import { Code } from "./internal/Resources.js";
import { pushes as provider } from "./internal/Push.js";
export {
  Code,
  type CodeProps,
  type CodeAttributes,
  type PrepareCommand,
} from "./internal/Resources.js";
export { provider };
/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Code`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(Code, provider);
