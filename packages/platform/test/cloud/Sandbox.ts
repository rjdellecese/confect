import type { ManagementApi } from "@confect/platform";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ManagementClient from "@confect/platform/ManagementClient";
import type * as PlatformError from "@confect/platform/PlatformError";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import { expect } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { inject } from "vitest";
import * as ConvexCodes from "../ConvexCodes.js";

declare module "vitest" {
  export interface ProvidedContext {
    readonly cloudRunId: string;
  }
}

/**
 * The start of every project name that the cloud suite chooses. The global
 * setup deletes leftover projects with this prefix.
 */
export const projectNamePrefix = "confect-platform-test";

/**
 * `length` random hexadecimal characters, at most eight, that keep names from
 * colliding across runs.
 */
export const randomId = (length: number) =>
  String.slice(0, length)(SecureRandom.uuidV4Unsafe());

/**
 * The suite's access token, which must be a team access token of a team set
 * aside for testing.
 */
export const accessToken = Config.Redacted("CONVEX_ACCESS_TOKEN");

/**
 * A management client authorized by the suite's access token.
 */
export const managementClient = Effect.flatMap(
  accessToken,
  ManagementClient.make,
);

/**
 * The team of the suite's access token.
 */
export const tokenTeamId = (client: ManagementClient.Service) =>
  client.getTokenDetails.pipe(
    Effect.flatMap((tokenDetails) =>
      tokenDetails.type === "teamToken"
        ? Effect.succeed(tokenDetails.teamId)
        : Effect.die("The cloud suite needs a team access token"),
    ),
  );

/**
 * Deletes a project, treating one that no longer exists as deleted.
 */
export const deleteProject = (
  client: ManagementClient.Service,
  projectId: ProjectId.ProjectId,
) =>
  client
    .deleteProject(projectId)
    .pipe(Effect.catchTag("ProjectNotFound", () => Effect.void));

/**
 * Deletes every project of the team that `isLeftover` selects.
 */
export const deleteProjects = (
  client: ManagementClient.Service,
  teamId: TeamId.TeamId,
  isLeftover: (project: ManagementApi.ProjectResponse) => boolean,
) =>
  client.streamProjects(teamId).pipe(
    Stream.filter(isLeftover),
    Stream.runForEach((project) => deleteProject(client, project.id)),
  );

/**
 * A project name that carries the run's prefix, so that the global setup
 * deletes the project if the test doesn't.
 */
export const projectName = (label: string) =>
  `${projectNamePrefix}-${inject("cloudRunId")}-${label}`;

/**
 * Creates a project that is deleted when the scope closes.
 */
export const scopedProject = (
  client: ManagementClient.Service,
  teamId: TeamId.TeamId,
  body: ManagementClient.CreateProjectInput,
) =>
  Effect.acquireRelease(client.createProject(teamId, body), (created) =>
    Effect.orDie(deleteProject(client, created.projectId)),
  );

/**
 * A team that doesn't exist.
 */
export const missingTeamId = TeamId.TeamId.make(999_999_999);

/**
 * A team that exists and that the suite's access token can't reach. The suite
 * only reads from it: Convex answers a few listings of a team that doesn't
 * exist with a 500, and answers this one with `TeamNotFound`.
 */
export const unreachableTeamId = TeamId.TeamId.make(1);

/**
 * A project that doesn't exist.
 */
export const missingProjectId = ProjectId.ProjectId.make(999_999_999);

/**
 * A well-formed name that no deployment has.
 */
export const missingDeploymentName = DeploymentName.DeploymentName.make(
  "confect-platform-test-missing-999",
);

/**
 * A name that Convex can't parse as a deployment's.
 */
export const malformedDeploymentName =
  DeploymentName.DeploymentName.make("Bad Name!");

/**
 * Codes that `PlatformError` deliberately leaves on a status-named error:
 *
 * - `BadJsonBody`, `BadPathArgs`, `BadQueryArgs`, and `InvalidQueryArgs` answer a
 *   body, path, or query that the clients' types rule out.
 * - `Unauthorized` is the code of a 403 that a deployment sends to a deploy key
 *   issued for another deployment, and `Unauthorized` already names a 401.
 */
const unnamedCodes: ReadonlyArray<string> = [
  "BadJsonBody",
  "BadPathArgs",
  "BadQueryArgs",
  "InvalidQueryArgs",
  "Unauthorized",
];

const describeFailure = (operation: string, error: unknown) =>
  Predicate.hasProperty(error, "_tag") &&
  Predicate.hasProperty(error, "status") &&
  Predicate.hasProperty(error, "code")
    ? `Convex answered ${operation} with status ${globalThis.String(error.status)} and code ${globalThis.String(error.code)}, which arrived as ${globalThis.String(error._tag)}`
    : `${operation} failed with ${globalThis.String(error)}`;

/**
 * Runs `effect`, which must fail with the error that names `code`. A failure
 * with any other code fails the test with the operation, status, and code, so
 * that a code Convex adds or moves surfaces here.
 */
export const failsWith =
  (operation: string, code: ConvexCodes.Code) =>
  <A>(effect: Effect.Effect<A, PlatformError.PlatformError>) =>
    Effect.matchEffect(effect, {
      onSuccess: () =>
        Effect.die(`${operation} succeeded, but ${code} was expected`),
      onFailure: (error) => {
        const { is, status, tag } = ConvexCodes.named[code];
        return is(error)
          ? Effect.sync(() => {
              expect(error).toMatchObject({
                _tag: tag,
                operation,
                status,
                code,
              });
            })
          : Effect.die(describeFailure(operation, error));
      },
    });

/**
 * Runs `effect`, which may succeed. A failure whose code no error names for the
 * operation fails the test with the operation, status, and code.
 */
export const named =
  (operation: string) =>
  <A>(effect: Effect.Effect<A, PlatformError.PlatformError>) =>
    Effect.tapError(effect, (error) =>
      Array.some(ConvexCodes.codes, (code) =>
        ConvexCodes.named[code].is(error),
      ) ||
      (Predicate.hasProperty(error, "code") &&
        Array.contains(unnamedCodes, error.code))
        ? Effect.void
        : Effect.die(describeFailure(operation, error)),
    );
