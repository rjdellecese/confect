import type {
  ManagementApi,
  ProjectId,
  ProjectSlug,
  TeamId,
} from "@confect/platform";
import { OwnedBySomeoneElse, unownedUnlessPrevious } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import type { PropsInput } from "alchemy/Input";
import { createPhysicalName } from "alchemy/PhysicalName";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import { createInternalTags } from "alchemy/Tags";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type { Providers } from "./Providers.js";
import { propsFields } from "./internal/Diff.js";
import { runDeletionRequest, runLookupRequest } from "./internal/Lookup.js";
import * as Platform from "./internal/Platform.js";

type ConvexProject = ManagementApi.ProjectResponse;

/**
 * Desired state of a `Convex.Project`.
 *
 * @category Models
 */
export interface ProjectProps {
  /**
   * The team that owns the project. When omitted, the resource uses the team of
   * the Convex access token. Changing it replaces the project: the stack
   * creates one in the new team, and the previous project follows the removal
   * policy.
   *
   * @category Models
   */
  readonly teamId?: TeamId.TeamId;
  /**
   * The project's name in the Convex dashboard. When omitted, the resource
   * generates a stable name from the stack, logical ID, and stage. Changing it
   * renames the project.
   *
   * @category Models
   */
  readonly name?: string;
}

/**
 * Observed state of a `Convex.Project`.
 *
 * @category Models
 */
export interface ProjectAttributes {
  /**
   * The project's ID. Pass it to a `Convex.Deployment` as `projectId`.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The team that owns the project.
   *
   * @category Models
   */
  readonly teamId: TeamId.TeamId;
  /**
   * The project's name.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The project's slug in Convex dashboard URLs.
   *
   * @category Models
   */
  readonly slug: ProjectSlug.ProjectSlug;
}

/**
 * A Convex project managed by a stack, with {@link ProjectProps} as its input
 * and {@link ProjectAttributes} as its output.
 *
 * @category Resources
 */
export type Project = Resource<
  "Convex.Project",
  ProjectProps,
  ProjectAttributes,
  never,
  Providers
>;

/**
 * Declares a Convex project in a team.
 *
 * **Details**
 *
 * The first deploy creates the project with an `alchemy-` tag that records
 * which stack, stage, and resource own it, so that a later deploy recognizes
 * the project even when Convex's response to the create was lost. When the team
 * already has a project with the requested name and without that tag, the
 * resource manages it only with Alchemy adoption, such as `adopt(true)` or
 * `--adopt`, and then tags it, replacing an ownership tag that another stack,
 * stage, or resource left. Removing the resource keeps the project in Convex by
 * default.
 *
 * A deploy compares the declaration with the stack's state and calls Convex
 * only when the declaration changed. Run `alchemy drift` to repair a project
 * that was renamed or deleted outside the stack: it restores the name, or
 * creates the project again in the same team. The recreated project has a new
 * ID, so drift fails for its deployments, and the next deploy creates them in
 * the new project.
 *
 * **Gotchas**
 *
 * - Without `teamId`, the access token must be a team token. A project token
 *   fails with `TeamIdRequired`.
 * - Convex allows at most five tags on a project, so adopting a project that
 *   already has five fails with Convex's `TooManyProjectTags` error.
 * - With `RemovalPolicy.destroy()`, removing or replacing the resource deletes
 *   the project, its deployments, and their data.
 * - Two projects with the requested name fail with `AmbiguousProject`.
 * - One stack should own each project. For a project shared by several stages,
 *   pass its ID to each stage's deployment.
 *
 * @category Resources
 */
export const Project = Resource<Project>("Convex.Project", {
  defaultRemovalPolicy: "retain",
});

const TeamIdRequiredTypeId = "~@confect/alchemy/Project/TeamIdRequired";

/**
 * A `Convex.Project` without `teamId` whose access token belongs to a project,
 * not a team. Pass the team's ID as `teamId`, or use a team access token.
 *
 * @category Errors
 */
export class TeamIdRequired extends Schema.TaggedError<TeamIdRequired>()(
  "TeamIdRequired",
  {
    /**
     * The project that the access token belongs to.
     *
     * @category Errors
     */
    tokenProjectId: Schema.Int,
  },
) {
  /**
   * Marks this value as a `TeamIdRequired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TeamIdRequiredTypeId] = TeamIdRequiredTypeId;

  /**
   * Returns `true` when the value is a `TeamIdRequired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is TeamIdRequired {
    return Predicate.hasProperty(value, TeamIdRequiredTypeId);
  }

  override get message() {
    return `The Convex access token belongs to a project, so Convex.Project needs a teamId.`;
  }
}

const AmbiguousProjectTypeId = "~@confect/alchemy/Project/AmbiguousProject";

/**
 * A `Convex.Project` lookup by name that matched more than one project in the
 * team.
 *
 * **Gotchas**
 *
 * Discovery stops at the second match, so `projectIds` holds two matching
 * projects and not necessarily every project with that name.
 *
 * @category Errors
 */
export class AmbiguousProject extends Schema.TaggedError<AmbiguousProject>()(
  "AmbiguousProject",
  {
    teamId: Schema.Int,
    projectName: Schema.String,
    projectIds: Schema.Array(Schema.Int),
  },
) {
  /**
   * Marks this value as an `AmbiguousProject` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AmbiguousProjectTypeId] = AmbiguousProjectTypeId;

  /**
   * Returns `true` when the value is an `AmbiguousProject`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is AmbiguousProject {
    return Predicate.hasProperty(value, AmbiguousProjectTypeId);
  }

  override get message() {
    return `More than one project matches the requested name.`;
  }
}

const isOwnershipTag = (projectTag: string) =>
  /^alchemy-[\da-f]{24}$/u.test(projectTag);

const projectAttributesFromConvexProject = (
  convexProject: ConvexProject,
): ProjectAttributes => ({
  projectId: convexProject.id,
  teamId: convexProject.teamId,
  name: convexProject.name,
  slug: convexProject.slug,
});

/**
 * Plans the change from a project's saved state to its declaration. Convex
 * cannot move a project to another team, so an explicit team other than the
 * saved one replaces the project.
 */
const planProjectChange = (
  requestedTeamId: PropsInput<ProjectProps>["teamId"],
  savedProjectAttributes: ProjectAttributes | undefined,
) =>
  savedProjectAttributes !== undefined &&
  isResolved(requestedTeamId) &&
  requestedTeamId !== undefined &&
  requestedTeamId !== savedProjectAttributes.teamId
    ? ({ action: "replace" } as const)
    : undefined;

const makeProjectName = (logicalId: string, requestedName?: string) =>
  requestedName === undefined
    ? createPhysicalName({ id: logicalId, maxLength: 64, lowercase: true })
    : Effect.succeed(requestedName);

/**
 * Creates the layer that registers the Alchemy provider for `Convex.Project`,
 * which calls the Convex management API through the `HttpClient` in context.
 *
 * **Gotchas**
 *
 * The layer needs the Convex credentials service that `Convex.providers()`
 * supplies, so compose a stack's providers with `Convex.providers()` rather
 * than with this layer alone.
 *
 * @category Layers
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Alchemy's provider packages export each provider layer as a function, such as Neon's `ProjectProvider()`, so this keeps the same call shape.
export const ProjectProvider = () =>
  Provider.effect(
    Project,
    Effect.gen(function* () {
      const { makeManagementClient, tokenDetails } = yield* Platform.make;
      const digest = yield* Digest.Digest;
      const makeOwnershipTag = Effect.fn(function* (
        fullyQualifiedName: string,
      ) {
        const internalTags = yield* createInternalTags(fullyQualifiedName);
        const ownershipDigest = yield* digest.digestHex(
          Digest.sha256,
          new TextEncoder().encode(
            Array.join(
              Array.map(
                [
                  internalTags["alchemy::stack"],
                  internalTags["alchemy::stage"],
                  internalTags["alchemy::id"],
                ],
                (ownershipField) =>
                  `${ownershipField.length}:${ownershipField}`,
              ),
              "",
            ),
          ),
        );
        return `alchemy-${String.slice(0, 24)(ownershipDigest)}`;
      });
      const resolveTeamId = (requestedTeamId: TeamId.TeamId | undefined) =>
        requestedTeamId === undefined
          ? tokenDetails.pipe(
              Effect.flatMap((accessTokenDetails) =>
                accessTokenDetails.type === "teamToken"
                  ? Effect.succeed(accessTokenDetails.teamId)
                  : Effect.fail(
                      TeamIdRequired.make({
                        tokenProjectId: accessTokenDetails.projectId,
                      }),
                    ),
              ),
            )
          : Effect.succeed(requestedTeamId);
      const findProjectByName = Effect.fn(function* (
        teamId: TeamId.TeamId,
        projectName: string,
      ) {
        const managementClient = yield* makeManagementClient;
        const matchingProjects = yield* managementClient
          .streamProjects(teamId)
          .pipe(
            Stream.filter(
              (convexProject) =>
                convexProject.teamId === teamId &&
                convexProject.name === projectName,
            ),
            Stream.take(2),
            Stream.runCollect,
          );
        if (matchingProjects.length > 1) {
          return yield* AmbiguousProject.make({
            teamId,
            projectName,
            projectIds: Array.map(
              matchingProjects,
              (convexProject) => convexProject.id,
            ),
          });
        }
        return Array.head(matchingProjects);
      });
      const lookupTrackedProject = (projectId: ProjectId.ProjectId) =>
        makeManagementClient.pipe(
          Effect.flatMap((managementClient) =>
            runLookupRequest(managementClient.getProject(projectId), [
              "ProjectNotFound",
            ]),
          ),
        );
      const observeTrackedProject = (projectId: ProjectId.ProjectId) =>
        lookupTrackedProject(projectId).pipe(
          Effect.flatMap((trackedProjectLookup) =>
            Match.valueTags(trackedProjectLookup, {
              Found: ({ value: convexProject }) =>
                Effect.succeedSome(convexProject),
              Missing: () => Effect.succeedNone,
              Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
            }),
          ),
        );
      return {
        stables: ["projectId", "teamId"],
        diff: ({ news: newProjectProps, output: savedProjectAttributes }) =>
          Effect.succeed(
            planProjectChange(
              propsFields<ProjectProps>(newProjectProps)?.teamId,
              savedProjectAttributes,
            ),
          ),
        read: Effect.fn(function* ({
          id: logicalId,
          fqn: fullyQualifiedName,
          olds: oldProjectProps,
          output: savedProjectAttributes,
          previous: previousProjectAttributes,
        }) {
          if (savedProjectAttributes !== undefined) {
            const trackedProject = yield* observeTrackedProject(
              savedProjectAttributes.projectId,
            );
            return Option.getOrUndefined(
              Option.map(trackedProject, projectAttributesFromConvexProject),
            );
          }
          const teamId = yield* resolveTeamId(oldProjectProps.teamId);
          const projectName = yield* makeProjectName(
            logicalId,
            oldProjectProps.name,
          );
          const candidateProject = yield* findProjectByName(
            teamId,
            projectName,
          ).pipe(Effect.catchTag("NotFound", () => Effect.succeedNone));
          if (Option.isNone(candidateProject)) {
            return undefined;
          }
          const ownershipTag = yield* makeOwnershipTag(fullyQualifiedName);
          const candidateAttributes = projectAttributesFromConvexProject(
            candidateProject.value,
          );
          return Array.contains(candidateProject.value.tags, ownershipTag)
            ? candidateAttributes
            : unownedUnlessPrevious(
                candidateAttributes,
                previousProjectAttributes,
                "projectId",
              );
        }),
        reconcile: Effect.fn(function* ({
          id: logicalId,
          fqn: fullyQualifiedName,
          news: newProjectProps,
          output: savedProjectAttributes,
        }) {
          const managementClient = yield* makeManagementClient;
          const projectName = yield* makeProjectName(
            logicalId,
            newProjectProps.name,
          );
          const ownershipTag = yield* makeOwnershipTag(fullyQualifiedName);
          const trackedProject =
            savedProjectAttributes === undefined
              ? Option.none<ConvexProject>()
              : yield* observeTrackedProject(savedProjectAttributes.projectId);
          const teamId = Option.isSome(trackedProject)
            ? trackedProject.value.teamId
            : yield* resolveTeamId(newProjectProps.teamId);
          const observedProject = Option.isSome(trackedProject)
            ? trackedProject
            : yield* findProjectByName(teamId, projectName);
          if (
            Option.isSome(observedProject) &&
            Option.isNone(trackedProject) &&
            !Array.contains(observedProject.value.tags, ownershipTag)
          ) {
            return yield* new OwnedBySomeoneElse({
              message: `Convex project "${projectName}" exists without this resource's ownership tag. Deploy with adoption to manage it.`,
              resourceType: Project.Type,
              logicalId,
              physicalName: projectName,
            });
          }
          if (Option.isNone(observedProject)) {
            const createdProject = yield* managementClient.createProject(
              teamId,
              { projectName, tags: [ownershipTag] },
            );
            return {
              projectId: createdProject.id,
              teamId,
              name: projectName,
              slug: createdProject.slug,
            } satisfies ProjectAttributes;
          }
          const convexProject = observedProject.value;
          const projectTags = Array.contains(convexProject.tags, ownershipTag)
            ? undefined
            : [
                ...Array.filter(
                  convexProject.tags,
                  (projectTag) => !isOwnershipTag(projectTag),
                ),
                ownershipTag,
              ];
          if (convexProject.name === projectName && projectTags === undefined) {
            return projectAttributesFromConvexProject(convexProject);
          }
          const updatedProject = yield* managementClient.updateProject(
            convexProject.id,
            projectTags === undefined
              ? { name: projectName }
              : { name: projectName, tags: projectTags },
          );
          return projectAttributesFromConvexProject(updatedProject);
        }),
        delete: Effect.fn(function* ({ output: savedProjectAttributes }) {
          const trackedProject = yield* observeTrackedProject(
            savedProjectAttributes.projectId,
          );
          if (Option.isNone(trackedProject)) {
            return;
          }
          const managementClient = yield* makeManagementClient;
          yield* runDeletionRequest(
            managementClient.deleteProject(trackedProject.value.id),
            ["ProjectNotFound"],
          );
        }),
      };
    }),
  );
