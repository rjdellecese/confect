import * as ManagementApi from "./internal/_generated/ManagementApi.js";

/**
 * Schema for a project's slug, the shortened project name in Convex Dashboard
 * URLs.
 *
 * **Gotchas**
 *
 * `updateProject` takes a new slug as a plain string, since the caller chooses
 * it there; only lookups require this brand.
 *
 * @category Schemas
 */
export const ProjectSlug = ManagementApi.ProjectSlug;

/**
 * A project's slug, the shortened project name in Convex Dashboard URLs.
 *
 * @category Models
 */
export type ProjectSlug = ManagementApi.ProjectSlug;
