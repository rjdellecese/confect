import * as Provider from "alchemy/Provider";
import { Project } from "./internal/Resources.js";
import { projects as provider } from "./internal/Infrastructure.js";
export {
  Project,
  type ProjectProps,
  type ProjectAttributes,
} from "./internal/Resources.js";
export { provider };
/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Project`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(Project, provider);
export {
  ProjectTeamChange,
  AmbiguousProject,
} from "./internal/DomainErrors.js";
