import type {
  ManagementApi,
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
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AdoptionRequired } from "./Errors.js";
import type { Providers } from "./internal/Collection.js";
import * as Journal from "./internal/Journal.js";
import { Lookup, lookup, unlessDeleted } from "./internal/Lookup.js";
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
 * The first deploy creates the project. When the team already has a project
 * with the requested name, the resource manages it only with Alchemy adoption,
 * such as `adopt(true)` or `--adopt`. Otherwise the deploy fails, usually with
 * Alchemy's `OwnedBySomeoneElse`; see `AdoptionRequired` for the exception.
 * Removing the resource keeps the project in Convex by default.
 *
 * When Convex reports that the project was deleted outside the stack, the next
 * deploy creates it again, in the team the declaration names.
 *
 * **Gotchas**
 *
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
  static is(u: unknown): u is ProjectTeamChange {
    return Predicate.hasProperty(u, ProjectTeamChangeTypeId);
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
  static is(u: unknown): u is AmbiguousProject {
    return Predicate.hasProperty(u, AmbiguousProjectTypeId);
  }

  override get message() {
    return `More than one project matches the requested name.`;
  }
}

/**
 * The team and name a `Convex.Project` should have.
 *
 * @internal
 */
export interface Desired {
  readonly teamId: TeamId.TeamId;
  readonly name: string;
}

/**
 * What Convex reports about a declared project.
 *
 * - `Tracked`: the saved project ID resolves to `project`.
 * - `Untracked`: nothing is saved, or Convex confirmed the saved project was
 *   deleted. `candidate` is a project in the team with the requested name.
 * - `Hidden`: the saved project answers 404 without proof that it was deleted.
 *
 * @internal
 */
export type Observation = Data.TaggedEnum<{
  Tracked: { readonly project: ConvexProject };
  Untracked: { readonly candidate: Option.Option<ConvexProject> };
  Hidden: { readonly error: PlatformError.NotFound };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Observation}.
 *
 * @internal
 */
export const Observation = Data.taggedEnum<Observation>();

/**
 * What `reconcile` does to converge a project.
 *
 * @internal
 */
export type Plan = Data.TaggedEnum<{
  Keep: { readonly project: ConvexProject };
  Rename: { readonly project: ConvexProject; readonly name: string };
  Adopt: { readonly project: ConvexProject };
  Create: { readonly name: string };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Plan}.
 *
 * @internal
 */
export const Plan = Data.taggedEnum<Plan>();

const sameTeam = (
  projectId: ProjectId.ProjectId,
  teamId: TeamId.TeamId,
  requestedTeamId: TeamId.TeamId,
): Result.Result<void, ProjectTeamChange> =>
  teamId === requestedTeamId
    ? Result.void
    : Result.fail(
        ProjectTeamChange.make({ projectId, teamId, requestedTeamId }),
      );

/**
 * Chooses how to converge a project from what Convex reports.
 *
 * @internal
 */
export const decide = (
  desired: Desired,
  observation: Observation,
): Result.Result<Plan, ProjectTeamChange | PlatformError.NotFound> =>
  Observation.$match(observation, {
    Tracked: ({ project }) =>
      sameTeam(project.id, project.teamId, desired.teamId).pipe(
        Result.map(() =>
          project.name === desired.name
            ? Plan.Keep({ project })
            : Plan.Rename({ project, name: desired.name }),
        ),
      ),
    Untracked: ({ candidate }) =>
      Result.succeed(
        Option.isSome(candidate)
          ? Plan.Adopt({ project: candidate.value })
          : Plan.Create({ name: desired.name }),
      ),
    Hidden: ({ error }) => Result.fail(error),
  });

const update = { action: "update" } as const;

const attributesOf = (
  project: ConvexProject,
  managedName: string,
): ProjectAttributes => ({
  projectId: project.id,
  teamId: project.teamId,
  name: project.name,
  slug: project.slug,
  managedName,
});

/**
 * Effect that builds the Alchemy provider for `Convex.Project`, which calls the
 * Convex management API through the `HttpClient` in context.
 *
 * **When to use**
 *
 * Use to assemble a custom provider layer. `Convex.providers()` already
 * installs it.
 *
 * @category Providers
 */
export const provider = Effect.gen(function* () {
  const { management } = yield* Platform.make;
  const find = Effect.fn("Convex.Project.find")(function* (
    teamId: TeamId.TeamId,
    name: string,
  ) {
    const client = yield* management;
    const matches = yield* client.streamProjects(teamId).pipe(
      Stream.filter(
        (project) => project.teamId === teamId && project.name === name,
      ),
      Stream.take(2),
      Stream.runCollect,
    );
    if (matches.length > 1) {
      return yield* AmbiguousProject.make({
        teamId,
        projectName: name,
        projectIds: Array.map(matches, (project) => project.id),
      });
    }
    return Array.head(matches);
  });
  const saved = (output: ProjectAttributes) =>
    management.pipe(
      Effect.flatMap((client) =>
        lookup(client.getProject(output.projectId), ["ProjectNotFound"]),
      ),
    );
  const observe = (desired: Desired, output: ProjectAttributes | undefined) =>
    (output === undefined
      ? Effect.succeed(Lookup.Missing())
      : saved(output)
    ).pipe(
      Effect.flatMap((live) =>
        Match.valueTags(live, {
          Found: ({ value }) =>
            Effect.succeed(Observation.Tracked({ project: value })),
          Inaccessible: ({ error }) =>
            Effect.succeed(Observation.Hidden({ error })),
          Missing: () =>
            find(desired.teamId, desired.name).pipe(
              Effect.map((candidate) => Observation.Untracked({ candidate })),
            ),
        }),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn("Convex.Project.read")(function* ({
      fqn,
      instanceId,
      olds,
      output,
    }) {
      const name =
        output?.managedName ??
        olds.name ??
        physicalName("project", fqn, instanceId);
      if (output === undefined) {
        const candidate = yield* find(olds.teamId, name).pipe(
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        );
        return Option.isSome(candidate)
          ? Unowned(attributesOf(candidate.value, name))
          : undefined;
      }
      const live = yield* saved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.undefined,
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.fromResult(sameTeam(value.id, value.teamId, olds.teamId)).pipe(
            Effect.as(attributesOf(value, name)),
          ),
      });
    }),
    diff: Effect.fn("Convex.Project.diff")(function* ({ news, output }) {
      if (output === undefined) {
        return;
      }
      const live = yield* saved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.succeed(update),
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.fromResult(
            sameTeam(
              value.id,
              value.teamId,
              isResolved(news) ? news.teamId : output.teamId,
            ),
          ).pipe(
            Effect.as(
              value.name !== (output.managedName ?? output.name) ||
                value.name !== output.name ||
                value.slug !== output.slug
                ? update
                : undefined,
            ),
          ),
      });
    }),
    reconcile: Effect.fn("Convex.Project.reconcile")(function* ({
      fqn,
      instanceId,
      news,
      output,
    }) {
      const owner = { fqn, instanceId, type: Project.Type };
      const desired: Desired = {
        teamId: news.teamId,
        name:
          news.name ??
          output?.managedName ??
          physicalName("project", fqn, instanceId),
      };
      const plan = yield* observe(desired, output).pipe(
        Effect.flatMap((observation) =>
          Effect.fromResult(decide(desired, observation)),
        ),
      );
      return yield* Plan.$match(plan, {
        Keep: ({ project }) =>
          Effect.succeed(attributesOf(project, desired.name)),
        Rename: ({ project, name }) =>
          Journal.open(owner, "apply").pipe(
            Effect.andThen(management),
            Effect.flatMap((client) =>
              client.updateProject(project.id, { name }),
            ),
            Effect.map((renamed) => attributesOf(renamed, name)),
          ),
        Adopt: ({ project }) =>
          Journal.mayAdopt(owner).pipe(
            Effect.flatMap((allowed) =>
              allowed
                ? Effect.succeed(attributesOf(project, desired.name))
                : Effect.fail(
                    AdoptionRequired.make({
                      resource: Project.Type,
                      existingName: desired.name,
                    }),
                  ),
            ),
          ),
        Create: ({ name }) =>
          Effect.gen(function* () {
            const journal = yield* Journal.open(owner, "apply");
            yield* journal.record({ props: { ...news }, attr: undefined });
            const client = yield* management;
            const created = yield* client.createProject(news.teamId, {
              projectName: name,
            });
            return {
              projectId: created.id,
              teamId: news.teamId,
              name,
              managedName: name,
              slug: created.slug,
            } satisfies ProjectAttributes;
          }),
      });
    }),
    delete: Effect.fn("Convex.Project.delete")(function* ({
      output,
      fqn,
      instanceId,
    }) {
      const live = yield* saved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.void,
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(
              sameTeam(value.id, value.teamId, output.teamId),
            );
            yield* Journal.open(
              { fqn, instanceId, type: Project.Type },
              "delete",
            );
            const client = yield* management;
            yield* unlessDeleted(client.deleteProject(value.id), [
              "ProjectNotFound",
            ]);
          }),
      });
    }),
  } satisfies ProviderServiceInput<Project>;
});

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
