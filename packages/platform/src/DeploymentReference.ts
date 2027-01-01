import * as ManagementApi from "./internal/_generated/ManagementApi.js";

/**
 * Schema for a deployment's reference, which identifies it within its project.
 *
 * **Gotchas**
 *
 * Creating a deployment or changing its reference takes a plain string, since
 * the caller chooses a new reference there; only lookups require this brand.
 *
 * @category Schemas
 */
export const DeploymentReference = ManagementApi.DeploymentReference;

/**
 * A deployment's reference, which identifies it within its project.
 *
 * @category Models
 */
export type DeploymentReference = ManagementApi.DeploymentReference;
