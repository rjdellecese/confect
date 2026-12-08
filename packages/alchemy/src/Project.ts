import { ProjectId, TeamId } from "@confect/platform";
import type { ManagementApi, ProjectSlug } from "@confect/platform";
import { OwnedBySomeoneElse, Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import type { PropsInput } from "alchemy/Input";
import { createPhysicalName } from "alchemy/PhysicalName";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Providers } from "./Providers.js";
import { propsFields, recreateAction } from "./internal/Diff.js";
import {
  isNotFoundResponse,
  runDeletionRequest,
  runLookupRequest,
} from "./internal/Lookup.js";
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
 * The resource manages the project whose ID the stack saved when it created or
 * adopted it. A name is not evidence of ownership: when the team already has a
 * project with the requested name, the deploy fails with Alchemy's
 * `OwnedBySomeoneElse` unless it runs with adoption, such as `adopt(true)` or
 * `--adopt`. Removing the resource keeps the project in Convex by default.
 *
 * A deploy compares the declaration with the stack's state, and asks Convex
 * only whether the saved project still exists. It creates a project that was
 * deleted outside the stack again in the same team, and plans every resource
 * that reads the project's outputs after it, so the same deploy creates its
 * deployments in the new project. Run `alchemy drift` to restore a project that
 * was renamed outside the stack. Drift also recreates a deleted project, but
 * fails for its deployments, and the next deploy creates them.
 *
 * **Gotchas**
 *
 * - Without `teamId`, the access token must be a team token. A project token
 *   fails with `TeamIdRequired`.
 * - When Convex's response to a create is lost, the stack never saves the new
 *   project's ID, so the next deploy needs adoption to manage that project.
 *   Declaring a project again after removing it from a stack also needs
 *   adoption.
 * - Changing `teamId` creates the new project before the previous one follows the
 *   removal policy. When Convex refuses that create, declaring the previous
 *   team again needs adoption, and under `RemovalPolicy.destroy()` that
 *   adoption would delete the project. Adopt it with `RemovalPolicy.retain()`
 *   for one deploy, then restore the policy.
 * - A `teamId` that is not known until the deploy runs plans an update. If it
 *   then names another team, the deploy fails with `ProjectTeamChanged`, and
 *   the next deploy replaces the project.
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
    tokenProjectId: ProjectId.ProjectId,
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
 * team. `projectIds` holds every project in the team with that name.
 *
 * @category Errors
 */
export class AmbiguousProject extends Schema.TaggedError<AmbiguousProject>()(
  "AmbiguousProject",
  {
    teamId: TeamId.TeamId,
    projectName: Schema.String,
    projectIds: Schema.Array(ProjectId.ProjectId),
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

const ProjectTeamChangedTypeId = "~@confect/alchemy/Project/ProjectTeamChanged";

/**
 * A `Convex.Project` whose `teamId` was not known when the deploy was planned
 * and then differed from the team of the project the stack manages. Convex
 * cannot move a project to another team, so the deploy changes nothing, and the
 * next deploy, which knows the team when it plans, replaces the project.
 *
 * @category Errors
 */
export class ProjectTeamChanged extends Schema.TaggedError<ProjectTeamChanged>()(
  "ProjectTeamChanged",
  {
    projectId: ProjectId.ProjectId,
    current: TeamId.TeamId,
    requested: TeamId.TeamId,
  },
) {
  /**
   * Marks this value as a `ProjectTeamChanged` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ProjectTeamChangedTypeId] = ProjectTeamChangedTypeId;

  /**
   * Returns `true` when the value is a `ProjectTeamChanged`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is ProjectTeamChanged {
    return Predicate.hasProperty(value, ProjectTeamChangedTypeId);
  }

  override get message() {
    return `Cannot reconcile project: conflicting teamId.`;
  }
}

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
      const { resolveManagementClient, tokenDetails } = yield* Platform.make;
      const resolveTeamId = (requestedTeamId: TeamId.TeamId | undefined) =>
        requestedTeamId === undefined
          ? tokenDetails.pipe(
              Effect.flatMap((accessTokenDetails) =>
                Match.value(accessTokenDetails).pipe(
                  Match.discriminatorsExhaustive("type")({
                    teamToken: ({ teamId }) => Effect.succeed(teamId),
                    projectToken: ({ projectId }) =>
                      Effect.fail(
                        TeamIdRequired.make({ tokenProjectId: projectId }),
                      ),
                  }),
                ),
              ),
            )
          : Effect.succeed(requestedTeamId);
      const findProjectByName = Effect.fn(function* (
        teamId: TeamId.TeamId,
        projectName: string,
      ) {
        const managementClient = yield* resolveManagementClient;
        const matchingProjects = yield* managementClient
          .streamProjects(teamId)
          .pipe(
            Stream.filter(
              (convexProject) =>
                convexProject.teamId === teamId &&
                convexProject.name === projectName,
            ),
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
        resolveManagementClient.pipe(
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
        diff: Effect.fn(function* ({
          news: newProjectProps,
          output: savedProjectAttributes,
        }) {
          const plannedChange = planProjectChange(
            propsFields<ProjectProps>(newProjectProps)?.teamId,
            savedProjectAttributes,
          );
          if (
            plannedChange !== undefined ||
            savedProjectAttributes === undefined
          ) {
            return plannedChange;
          }
          const trackedProject = yield* observeTrackedProject(
            savedProjectAttributes.projectId,
          );
          return Option.isNone(trackedProject) ? recreateAction : undefined;
        }),
        read: Effect.fn(function* ({
          id: logicalId,
          olds: oldProjectProps,
          output: savedProjectAttributes,
        }) {
          if (savedProjectAttributes !== undefined) {
            const trackedProject = yield* observeTrackedProject(
              savedProjectAttributes.projectId,
            );
            return trackedProject.pipe(
              Option.map(projectAttributesFromConvexProject),
              Option.getOrUndefined,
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
          ).pipe(Effect.catchIf(isNotFoundResponse, () => Effect.succeedNone));
          return pipe(
            candidateProject,
            Option.map((convexProject: ConvexProject) =>
              Unowned(projectAttributesFromConvexProject(convexProject)),
            ),
            Option.getOrUndefined,
          );
        }),
        reconcile: Effect.fn(function* ({
          id: logicalId,
          news: newProjectProps,
          output: savedProjectAttributes,
        }) {
          const managementClient = yield* resolveManagementClient;
          const projectName = yield* makeProjectName(
            logicalId,
            newProjectProps.name,
          );
          const trackedProject =
            savedProjectAttributes === undefined
              ? Option.none<ConvexProject>()
              : yield* observeTrackedProject(savedProjectAttributes.projectId);
          const teamId = Option.isSome(trackedProject)
            ? trackedProject.value.teamId
            : yield* resolveTeamId(newProjectProps.teamId);
          if (Option.isNone(trackedProject)) {
            const sameNameProject = yield* findProjectByName(
              teamId,
              projectName,
            );
            if (Option.isSome(sameNameProject)) {
              return yield* new OwnedBySomeoneElse({
                message: `Convex project "${projectName}" exists, but this stack has not saved its ID. Deploy with adoption to manage it.`,
                resourceType: Project.Type,
                logicalId,
                physicalName: projectName,
              });
            }
            const createdProject = yield* managementClient.createProject(
              teamId,
              { projectName },
            );
            return {
              projectId: createdProject.id,
              teamId,
              name: projectName,
              slug: createdProject.slug,
            } satisfies ProjectAttributes;
          }
          const convexProject = trackedProject.value;
          if (
            newProjectProps.teamId !== undefined &&
            newProjectProps.teamId !== convexProject.teamId
          ) {
            return yield* ProjectTeamChanged.make({
              projectId: convexProject.id,
              current: convexProject.teamId,
              requested: newProjectProps.teamId,
            });
          }
          if (convexProject.name === projectName) {
            return projectAttributesFromConvexProject(convexProject);
          }
          const updatedProject = yield* managementClient.updateProject(
            convexProject.id,
            { name: projectName },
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
          const managementClient = yield* resolveManagementClient;
          yield* runDeletionRequest(
            managementClient.deleteProject(trackedProject.value.id),
            ["ProjectNotFound"],
          );
        }),
      };
    }),
  );
