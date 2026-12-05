import type {
  ManagementApi,
  ManagementClient,
  PlatformError,
  ProjectId,
  ProjectSlug,
  TeamId,
} from "@confect/platform";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import type { Stack } from "alchemy/Stack";
import type { Stage } from "alchemy/Stage";
import { createInternalTags } from "alchemy/Tags";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type * as Types from "effect/Types";
import { AdoptionRequired } from "./Errors.js";
import type { Providers } from "./Providers.js";
import {
  Lookup,
  runLookupRequest,
  runDeletionRequest,
} from "./internal/Lookup.js";
import { physicalName } from "./internal/PhysicalName.js";
import * as Platform from "./internal/Platform.js";

type ConvexProject = ManagementApi.ProjectResponse;

/**
 * Desired state of a `Convex.Project`.
 *
 * @category Models
 */
export interface ProjectProps {
  /**
   * The team that owns the project. Changing it fails with `ProjectTeamChange`,
   * because the resource never moves a project to another team.
   *
   * @category Models
   */
  readonly teamId: TeamId.TeamId;
  /**
   * The project's name in the Convex dashboard. When omitted, the resource
   * generates a stable name that starts with `alchemy-project-`. Changing it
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
   * The project's current name.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The name this resource applied. A later deploy restores it if the project
   * was renamed outside the stack.
   *
   * @category Models
   */
  readonly managedName?: string;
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
 * When Convex reports that the project was deleted outside the stack, the next
 * deploy creates it again, in the team the declaration names.
 *
 * **Gotchas**
 *
 * - Convex allows at most five tags on a project, so adopting a project that
 *   already has five fails with Convex's `TooManyProjectTags` error.
 * - With `RemovalPolicy.destroy()`, removing the resource deletes the project,
 *   its deployments, and their data.
 * - Two projects with the requested name fail with `AmbiguousProject`.
 * - One stack should own each project. For a project shared by several stages,
 *   pass its ID to each stage's deployment.
 *
 * @category Resources
 */
export const Project = Resource<Project>("Convex.Project", {
  defaultRemovalPolicy: "retain",
});

const ProjectTeamChangeTypeId = "~@confect/alchemy/Project/ProjectTeamChange";

/**
 * A `Convex.Project` whose `teamId` no longer matches the team that owns the
 * project. The resource refuses the change because it would move the project to
 * another team; declare a separate project instead.
 *
 * @category Errors
 */
export class ProjectTeamChange extends Schema.TaggedError<ProjectTeamChange>()(
  "ProjectTeamChange",
  {
    projectId: Schema.Int,
    teamId: Schema.Int,
    requestedTeamId: Schema.Int,
  },
) {
  /**
   * Marks this value as a `ProjectTeamChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ProjectTeamChangeTypeId] = ProjectTeamChangeTypeId;

  /**
   * Returns `true` when the value is a `ProjectTeamChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is ProjectTeamChange {
    return Predicate.hasProperty(value, ProjectTeamChangeTypeId);
  }

  override get message() {
    return `Changing teamId would move the project to a different team.`;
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

/**
 * The team, name, and ownership tag a `Convex.Project` should have.
 */
interface DesiredProject {
  readonly teamId: TeamId.TeamId;
  readonly name: string;
  readonly ownershipTag: string;
}

/**
 * What Convex reports about a declared project.
 *
 * - `Tracked`: the saved project ID resolves to `convexProject`.
 * - `Untracked`: nothing is saved, or Convex confirmed the saved project was
 *   deleted. `candidateProject` is a project in the team with the requested
 *   name.
 * - `Hidden`: the saved project answers 404 without proof that it was deleted.
 *
 * @internal
 */
export type ProjectObservation = Data.TaggedEnum<{
  Tracked: { readonly convexProject: ConvexProject };
  Untracked: { readonly candidateProject: Option.Option<ConvexProject> };
  Hidden: { readonly notFoundError: PlatformError.NotFound };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link ProjectObservation}.
 *
 * @internal
 */
export const ProjectObservation = Data.taggedEnum<ProjectObservation>();

/**
 * What `reconcile` does to converge a project.
 *
 * @internal
 */
export type ProjectPlan = Data.TaggedEnum<{
  Keep: { readonly convexProject: ConvexProject };
  Update: {
    readonly convexProject: ConvexProject;
    readonly projectUpdate: ManagementClient.UpdateProjectInput;
  };
  Create: { readonly requestedName: string };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link ProjectPlan}.
 *
 * @internal
 */
export const ProjectPlan = Data.taggedEnum<ProjectPlan>();

const verifyTeamOwnership = (
  projectId: ProjectId.ProjectId,
  owningTeamId: TeamId.TeamId,
  requestedTeamId: TeamId.TeamId,
): Result.Result<void, ProjectTeamChange> =>
  owningTeamId === requestedTeamId
    ? Result.void
    : Result.fail(
        ProjectTeamChange.make({
          projectId,
          teamId: owningTeamId,
          requestedTeamId,
        }),
      );

/**
 * Chooses how to converge a project from what Convex reports.
 *
 * @internal
 */
export const planProjectConvergence = (
  desiredProject: DesiredProject,
  projectObservation: ProjectObservation,
): Result.Result<
  ProjectPlan,
  ProjectTeamChange | AdoptionRequired | PlatformError.NotFound
> => {
  const planExistingProject = (convexProject: ConvexProject) =>
    verifyTeamOwnership(
      convexProject.id,
      convexProject.teamId,
      desiredProject.teamId,
    ).pipe(
      Result.map(() => {
        const projectUpdate: Types.Mutable<ManagementClient.UpdateProjectInput> =
          {};
        if (convexProject.name !== desiredProject.name) {
          projectUpdate.name = desiredProject.name;
        }
        if (!Array.contains(convexProject.tags, desiredProject.ownershipTag)) {
          projectUpdate.tags = [
            ...Array.filter(
              convexProject.tags,
              (projectTag) => !isOwnershipTag(projectTag),
            ),
            desiredProject.ownershipTag,
          ];
        }
        return projectUpdate.name === undefined &&
          projectUpdate.tags === undefined
          ? ProjectPlan.Keep({ convexProject })
          : ProjectPlan.Update({ convexProject, projectUpdate });
      }),
    );
  return ProjectObservation.$match(projectObservation, {
    Tracked: ({ convexProject }) => planExistingProject(convexProject),
    Untracked: ({ candidateProject }) =>
      Option.isNone(candidateProject)
        ? Result.succeed(
            ProjectPlan.Create({ requestedName: desiredProject.name }),
          )
        : Result.fail(
            AdoptionRequired.make({
              resource: Project.Type,
              existingName: desiredProject.name,
            }),
          ),
    Hidden: ({ notFoundError }) => Result.fail(notFoundError),
  });
};

const isOwnershipTag = (projectTag: string) =>
  /^alchemy-[\da-f]{24}$/u.test(projectTag);

const updateAction = { action: "update" } as const;

const projectAttributesFromConvexProject = (
  convexProject: ConvexProject,
  managedName: string,
): ProjectAttributes => ({
  projectId: convexProject.id,
  teamId: convexProject.teamId,
  name: convexProject.name,
  slug: convexProject.slug,
  managedName,
});

/**
 * Effect that builds the Alchemy provider for `Convex.Project`, which calls the
 * Convex management API through the `HttpClient` in context.
 *
 * `Convex.providers()` installs it; use that instead.
 *
 * @internal
 */
export const provider = Effect.gen(function* () {
  const { makeManagementClient } = yield* Platform.make;
  const digest = yield* Layer.build(Digest.layerWebCrypto).pipe(
    Effect.map(Context.get(Digest.Digest)),
  );
  const makeOwnershipTag = Effect.fn(function* (fullyQualifiedName: string) {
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
            (ownershipField) => `${ownershipField.length}:${ownershipField}`,
          ),
          "",
        ),
      ),
    );
    return `alchemy-${String.slice(0, 24)(ownershipDigest)}`;
  });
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
  const lookupSavedProject = (savedProjectAttributes: ProjectAttributes) =>
    makeManagementClient.pipe(
      Effect.flatMap((managementClient) =>
        runLookupRequest(
          managementClient.getProject(savedProjectAttributes.projectId),
          ["ProjectNotFound"],
        ),
      ),
    );
  const observeProject = (
    desiredProject: DesiredProject,
    savedProjectAttributes: ProjectAttributes | undefined,
  ) =>
    (savedProjectAttributes === undefined
      ? Effect.succeed(Lookup.Missing())
      : lookupSavedProject(savedProjectAttributes)
    ).pipe(
      Effect.flatMap((savedProjectLookup) =>
        Match.valueTags(savedProjectLookup, {
          Found: ({ value: convexProject }) =>
            Effect.succeed(ProjectObservation.Tracked({ convexProject })),
          Inaccessible: ({ notFoundError }) =>
            Effect.succeed(ProjectObservation.Hidden({ notFoundError })),
          Missing: () =>
            findProjectByName(desiredProject.teamId, desiredProject.name).pipe(
              Effect.map((candidateProject) =>
                ProjectObservation.Untracked({ candidateProject }),
              ),
            ),
        }),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      olds: oldProjectProps,
      output: savedProjectAttributes,
    }) {
      const projectName =
        savedProjectAttributes?.managedName ??
        oldProjectProps.name ??
        physicalName("project", fullyQualifiedName, instanceId);
      if (savedProjectAttributes === undefined) {
        const candidateProject = yield* findProjectByName(
          oldProjectProps.teamId,
          projectName,
        ).pipe(Effect.catchTag("NotFound", () => Effect.succeedNone));
        if (Option.isNone(candidateProject)) {
          return undefined;
        }
        const ownershipTag = yield* makeOwnershipTag(fullyQualifiedName);
        const candidateAttributes = projectAttributesFromConvexProject(
          candidateProject.value,
          projectName,
        );
        return Array.contains(candidateProject.value.tags, ownershipTag)
          ? candidateAttributes
          : Unowned(candidateAttributes);
      }
      const savedProjectLookup = yield* lookupSavedProject(
        savedProjectAttributes,
      );
      return yield* Match.valueTags(savedProjectLookup, {
        Missing: () => Effect.undefined,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexProject }) =>
          Effect.fromResult(
            verifyTeamOwnership(
              convexProject.id,
              convexProject.teamId,
              oldProjectProps.teamId,
            ),
          ).pipe(
            Effect.as(
              projectAttributesFromConvexProject(convexProject, projectName),
            ),
          ),
      });
    }),
    diff: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      news: newProjectProps,
      output: savedProjectAttributes,
    }) {
      if (savedProjectAttributes === undefined) {
        return;
      }
      const savedProjectLookup = yield* lookupSavedProject(
        savedProjectAttributes,
      );
      return yield* Match.valueTags(savedProjectLookup, {
        Missing: () => Effect.succeed(updateAction),
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexProject }) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(
              verifyTeamOwnership(
                convexProject.id,
                convexProject.teamId,
                isResolved(newProjectProps)
                  ? newProjectProps.teamId
                  : savedProjectAttributes.teamId,
              ),
            );
            const ownershipTag = yield* makeOwnershipTag(fullyQualifiedName);
            return convexProject.name !==
              (savedProjectAttributes.managedName ??
                savedProjectAttributes.name) ||
              convexProject.name !== savedProjectAttributes.name ||
              convexProject.slug !== savedProjectAttributes.slug ||
              !Array.contains(convexProject.tags, ownershipTag)
              ? updateAction
              : undefined;
          }),
      });
    }),
    reconcile: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      news: newProjectProps,
      output: savedProjectAttributes,
    }) {
      const desiredProject: DesiredProject = {
        teamId: newProjectProps.teamId,
        name:
          newProjectProps.name ??
          savedProjectAttributes?.managedName ??
          physicalName("project", fullyQualifiedName, instanceId),
        ownershipTag: yield* makeOwnershipTag(fullyQualifiedName),
      };
      const projectObservation = yield* observeProject(
        desiredProject,
        savedProjectAttributes,
      );
      const projectPlan = yield* Effect.fromResult(
        planProjectConvergence(desiredProject, projectObservation),
      );
      const managementClient = yield* makeManagementClient;
      return yield* ProjectPlan.$match(projectPlan, {
        Keep: ({ convexProject }) =>
          Effect.succeed(
            projectAttributesFromConvexProject(
              convexProject,
              desiredProject.name,
            ),
          ),
        Update: ({ convexProject, projectUpdate }) =>
          managementClient
            .updateProject(convexProject.id, projectUpdate)
            .pipe(
              Effect.map((updatedProject) =>
                projectAttributesFromConvexProject(
                  updatedProject,
                  desiredProject.name,
                ),
              ),
            ),
        Create: ({ requestedName }) =>
          managementClient
            .createProject(desiredProject.teamId, {
              projectName: requestedName,
              tags: [desiredProject.ownershipTag],
            })
            .pipe(
              Effect.map((createdProject): ProjectAttributes => ({
                projectId: createdProject.id,
                teamId: desiredProject.teamId,
                name: requestedName,
                managedName: requestedName,
                slug: createdProject.slug,
              })),
            ),
      });
    }),
    delete: Effect.fn(function* ({ output: savedProjectAttributes }) {
      const savedProjectLookup = yield* lookupSavedProject(
        savedProjectAttributes,
      );
      return yield* Match.valueTags(savedProjectLookup, {
        Missing: () => Effect.void,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexProject }) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(
              verifyTeamOwnership(
                convexProject.id,
                convexProject.teamId,
                savedProjectAttributes.teamId,
              ),
            );
            const managementClient = yield* makeManagementClient;
            yield* runDeletionRequest(
              managementClient.deleteProject(convexProject.id),
              ["ProjectNotFound"],
            );
          }),
      });
    }),
  } satisfies ProviderServiceInput<
    Project,
    Stack | Stage,
    Stack | Stage,
    never,
    Stack | Stage
  >;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Project`.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @internal
 */
export const layer = Provider.effect(Project, provider);
