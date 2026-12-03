import * as ManagementApi from "./internal/_generated/ManagementApi.js";

/**
 * Schema for a team's numeric ID.
 *
 * Client responses already carry branded team IDs. Use this schema to brand one
 * from elsewhere: `Config.schema` reads one from configuration, and `make`
 * checks and brands a value in code.
 *
 * **Example** (Reading a team ID from the environment)
 *
 * ```ts
 * import { TeamId } from "@confect/platform";
 * import * as Config from "effect/Config";
 *
 * const teamId = Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID");
 * const fromCode = TeamId.TeamId.make(17);
 * ```
 *
 * @category Schemas
 */
export const TeamId = ManagementApi.TeamId;

/**
 * A team's numeric ID.
 *
 * @category Models
 */
export type TeamId = ManagementApi.TeamId;
