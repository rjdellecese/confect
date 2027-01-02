/**
 * Provisions retained Convex Cloud resources and authorizes a Confect push
 * without putting credentials in Alchemy state.
 */
import type { Artifact } from "@confect/bundle";
import * as Equivalence from "effect/Equivalence";
import * as ResourceName from "./internal/ResourceName";
import {
  DeploymentReference,
  ManagementClient,
  ProjectName,
} from "@confect/platform";
import type { ManagementApi } from "@confect/platform";
import * as Diff from "alchemy/Diff";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Resource from "alchemy/Resource";
import * as Stack from "alchemy/Stack";
import * as State from "alchemy/State";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Functions from "./Functions";
import * as CloudError from "./internal/CloudError";
import * as CloudManagement from "./internal/CloudManagement";
import * as CloudTarget from "./internal/CloudTarget";
import * as DeployKey from "./internal/DeployKey";

export {
  ConflictingDeploymentError,
  IdentityError,
  IssuanceError,
  ManagementError,
} from "./internal/CloudError";

/**
 * Public identity of a project created for this resource. The name follows
 * renames in Convex; the project and team IDs stay fixed.
 *
 * @category Models
 */
export interface ProjectAttributes {
  readonly projectId: ManagementApi.ProjectId;
  readonly teamId: ManagementApi.TeamId;
  readonly name: ManagementApi.ProjectName;
}

/**
 * A Convex project retained when the Alchemy resource is removed.
 *
 * @category Models
 */
export type Project = Resource.Resource<
  "Confect.Cloud.Project",
  Record<never, never>,
  ProjectAttributes
>;

const projectResource = Resource.Resource<Project>("Confect.Cloud.Project", {
  defaultRemovalPolicy: "retain",
});

/**
 * Declares a new project in the team that owns the provider token. Alchemy
 * generates a unique physical name. Confect doesn't adopt existing projects.
 *
 * @category Constructors
 */
export const Project = (
  id: string,
): Effect.Effect<Project, never, Provider.Provider<Project>> =>
  projectResource(id, {});

/**
 * A cloud deployment with public identity, Convex API URL and HTTP actions URL.
 *
 * @category Models
 */
export type Deployment = Resource.Resource<
  "Confect.Cloud.Deployment",
  CloudTarget.DeploymentProperties,
  CloudTarget.Attributes
>;

/**
 * A new deployment in a project managed by this stack. Choose its type
 * explicitly. Confect doesn't select an existing default deployment.
 *
 * @category Models
 */
export interface DeploymentDeclaration {
  readonly project: Project;
  readonly type: ManagementApi.CreateDeploymentType;
}

const deploymentResource = Resource.Resource<Deployment>(
  "Confect.Cloud.Deployment",
  { defaultRemovalPolicy: "retain" },
);

/**
 * Declares a deployment with its own reference. A change of project or type
 * between applies creates another deployment without deleting the old one.
 * Repeated declarations in a namespace must agree on both values.
 *
 * **Gotchas**
 *
 * An expired preview can be replaced with an empty one. Confect won't replace
 * missing durable data or delete a deployment on removal.
 *
 * @category Constructors
 */
export const Deployment = (
  id: string,
  declaration: DeploymentDeclaration,
): Effect.Effect<Deployment, never, Provider.Provider<Deployment>> =>
  Effect.gen(function* () {
    const { project, type } = declaration;
    const deployment = yield* deploymentResource(id, {
      projectFqn: ResourceName.ResourceName.make(project.FQN),
      projectId: project.projectId,
      teamId: project.teamId,
      type,
    });
    if (
      deployment.Props.projectFqn !== project.FQN ||
      deployment.Props.type !== type
    ) {
      return yield* Effect.die(
        CloudError.ConflictingDeploymentError.make({
          resourceName: ResourceName.ResourceName.make(deployment.FQN),
        }),
      );
    }
    return deployment;
  });

/**
 * A private release for a deployment managed by the Cloud provider.
 *
 * @category Models
 */
export interface Release {
  readonly _tag: "Cloud";
  readonly artifact: Artifact.Artifact;
}

/**
 * Requests a temporary deploy-only key at apply time for the declared Cloud
 * deployment. Supply the result to `Confect.Functions`, not stack outputs.
 *
 * @category Constructors
 */
export const release = (artifact: Artifact.Artifact): Release => ({
  _tag: "Cloud",
  artifact,
});

type Inspection = Effect.Effect<
  Diff.Diff,
  CloudError.IdentityError | CloudError.ManagementError | State.StateStoreError,
  State.State
>;

const inspectOncePerPlan = (field: "project" | "deployment") => {
  const inspectionsByPlan = Function.memoize((_plan: Scope.Scope) =>
    Ref.makeUnsafe<Readonly<Record<ResourceName.ResourceName, Inspection>>>({}),
  );
  return Effect.fnUntraced(function* (
    resourceName: ResourceName.ResourceName,
    instanceId: State.ResourceState["instanceId"],
    inspection: Inspection,
  ) {
    const plan = yield* Effect.serviceOption(Scope.Scope);
    if (Option.isNone(plan)) {
      return yield* CloudError.IdentityError.make({ field });
    }
    const inspect = yield* Effect.cached(
      inspectInstance(resourceName, instanceId, inspection),
    );
    const inspections = yield* Ref.updateAndGet(
      inspectionsByPlan(plan.value),
      (current) =>
        Record.has(current, resourceName)
          ? current
          : Record.set(current, resourceName, inspect),
    );
    return yield* inspections[resourceName];
  });
};

const getResourceState = Effect.fnUntraced(function* (
  stack: Pick<Stack.StackSpec, "name" | "stage">,
  resourceName: ResourceName.ResourceName,
) {
  const state = yield* yield* State.State;
  const current = yield* state.get({
    stack: stack.name,
    stage: stack.stage,
    fqn: resourceName,
  });
  return State.isActionState(current) ? undefined : current;
});

const inspectInstance = Effect.fnUntraced(function* (
  resourceName: ResourceName.ResourceName,
  instanceId: State.ResourceState["instanceId"],
  inspection: Inspection,
) {
  const diff = yield* inspection;
  if (diff.action !== "noop") {
    return diff;
  }
  const stack = yield* Stack.CurrentStack;
  if (stack === undefined) {
    return { ...diff, action: "update" } satisfies Diff.Diff;
  }
  const current = yield* getResourceState(stack, resourceName);
  const settled =
    current !== undefined &&
    current.instanceId === instanceId &&
    (current.status === "created" ||
      current.status === "updated" ||
      current.status === "replaced");
  return settled ? diff : ({ ...diff, action: "update" } satisfies Diff.Diff);
});

const inspectProject = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  output: ProjectAttributes,
) {
  const { project } = yield* CloudManagement.verifyProject(client, output);
  return {
    action: project.name === output.name ? "noop" : "update",
    stables: ["projectId", "teamId"],
  } satisfies Diff.Diff;
});

const projectProvider = (client: ManagementClient.Service) => {
  const inspect = inspectOncePerPlan("project");
  return Provider.succeed(projectResource, {
    diff: Effect.fn("Project.diff")(function* ({ fqn, instanceId, output }) {
      if (output === undefined) {
        return undefined;
      }
      return yield* inspect(
        ResourceName.ResourceName.make(fqn),
        instanceId,
        inspectProject(client, output),
      );
    }),
    reconcile: Effect.fn("Project.reconcile")(function* ({
      id,
      instanceId,
      output,
    }) {
      if (output !== undefined) {
        const { project } = yield* CloudManagement.verifyProject(
          client,
          output,
        );
        return {
          projectId: project.id,
          teamId: project.teamId,
          name: project.name,
        };
      }
      const { teamId } = yield* CloudManagement.teamToken(client);
      const name = ProjectName.ProjectName.make(
        `${String.slice(0, 24)(id)}-${instanceId}`,
      );
      const matches = yield* CloudManagement.request(
        "listProjects",
        client.streamProjects(teamId).pipe(
          Stream.filter(
            (project) => project.teamId === teamId && project.name === name,
          ),
          Stream.runCollect,
        ),
      );
      if (matches.length !== 0) {
        return yield* CloudError.IdentityError.make({ field: "project name" });
      }
      const created = yield* CloudManagement.request(
        "createProject",
        client.createProject(teamId, { projectName: name }),
      );
      const project = { teamId, projectId: created.id, name };
      const { project: current } = yield* CloudManagement.verifyProject(
        client,
        project,
      );
      if (
        current.name !== name ||
        created.projectId !== current.id ||
        created.slug !== current.slug
      ) {
        return yield* CloudError.IdentityError.make({ field: "project" });
      }
      return project;
    }),
    delete: () => Effect.void,
  });
};

const sameDeployment: Equivalence.Equivalence<CloudTarget.Properties> =
  Equivalence.Struct({
    type: Equivalence.strictEqual<ManagementApi.CreateDeploymentType>(),
    projectId: Equivalence.strictEqual<ManagementApi.ProjectId>(),
    teamId: Equivalence.strictEqual<ManagementApi.TeamId>(),
  });

const inspectDeployment = Effect.fnUntraced(function* (
  client: ManagementClient.Service,
  previousProjectFqn: ResourceName.ResourceName,
  news: CloudTarget.DeploymentProperties,
  output: CloudTarget.Attributes,
) {
  yield* CloudManagement.verifyProject(client, news);
  const deployments = yield* CloudManagement.request(
    "listDeployments",
    client.listDeployments(news.projectId),
  );
  const existing = Array.findFirst(
    deployments,
    (deployment) => deployment.name === output.deploymentName,
  );
  if (existing._tag === "None") {
    if (
      output.type === "preview" &&
      output.expiresAt !== null &&
      output.expiresAt <= (yield* Clock.currentTimeMillis) &&
      !Array.some(
        deployments,
        (deployment) =>
          deployment.kind === "cloud" &&
          (deployment.reference === output.reference ||
            deployment.id === output.deploymentId),
      )
    ) {
      return { action: "replace" } satisfies Diff.Diff;
    }
    return yield* CloudError.IdentityError.make({ field: "deployment" });
  }
  const current = yield* CloudManagement.attributes(
    existing.value,
    news,
    output.reference,
  );
  if (
    current.deploymentId !== output.deploymentId ||
    current.region !== output.region ||
    current.url !== output.url
  ) {
    return yield* CloudError.IdentityError.make({ field: "deployment" });
  }
  return {
    action:
      news.projectFqn === previousProjectFqn &&
      current.expiresAt === output.expiresAt
        ? "noop"
        : "update",
    stables: [
      "teamId",
      "projectId",
      "type",
      "deploymentId",
      "deploymentName",
      "region",
      "reference",
      "url",
      "siteUrl",
    ],
  } satisfies Diff.Diff;
});

const isDifferentProjectProducer = Effect.fnUntraced(function* (
  projectId: unknown,
  output: CloudTarget.Attributes,
) {
  if (
    !Output.isPropExpr(projectId) ||
    projectId.identifier !== "projectId" ||
    !Output.isResourceExpr(projectId.expr) ||
    projectId.expr.stables !== undefined
  ) {
    return false;
  }
  const project = projectId.expr.src;
  const stack = yield* Stack.CurrentStack;
  if (
    stack === undefined ||
    project.Type !== projectResource.Type ||
    stack.resources[project.FQN] !== project
  ) {
    return false;
  }
  for (const fqn of [project.FQN, ...(project.FormerFqns ?? [])]) {
    const checkpoint = yield* getResourceState(
      stack,
      ResourceName.ResourceName.make(fqn),
    );
    if (
      checkpoint?.status === "creating" &&
      checkpoint.resourceType === project.Type &&
      checkpoint.attr?.projectId === output.projectId &&
      checkpoint.attr.teamId === output.teamId
    ) {
      return false;
    }
  }
  return true;
});

const deploymentProvider = (client: ManagementClient.Service) => {
  const inspect = inspectOncePerPlan("deployment");
  return Provider.succeed(deploymentResource, {
    diff: Effect.fn("Deployment.diff")(function* ({
      fqn,
      instanceId,
      news,
      olds,
      output,
    }) {
      if (output === undefined) {
        return undefined;
      }
      if (!Diff.isResolved<CloudTarget.DeploymentProperties>(news)) {
        if (
          (Predicate.hasProperty(news, "type") &&
            typeof news.type === "string" &&
            news.type !== output.type) ||
          (Predicate.hasProperty(news, "projectId") &&
            (yield* isDifferentProjectProducer(news.projectId, output)))
        ) {
          return { action: "replace" } satisfies Diff.Diff;
        }
        return { action: "update" } satisfies Diff.Diff;
      }
      if (!sameDeployment(news, output)) {
        return { action: "replace" } satisfies Diff.Diff;
      }
      return yield* inspect(
        ResourceName.ResourceName.make(fqn),
        instanceId,
        inspectDeployment(client, olds.projectFqn, news, output),
      );
    }),
    reconcile: Effect.fn("Deployment.reconcile")(function* ({
      news,
      instanceId,
      output,
    }) {
      if (output !== undefined) {
        if (!sameDeployment(news, output)) {
          return yield* CloudError.IdentityError.make({ field: "deployment" });
        }
        const { current } = yield* CloudManagement.verifyDeployment(
          client,
          output,
          output.deploymentId,
          output.url,
        );
        return current;
      }
      yield* CloudManagement.verifyProject(client, news);
      const identifier = `confect-${instanceId}`;
      const reference = DeploymentReference.DeploymentReference.make(
        news.type === "preview" ? `preview/${identifier}` : identifier,
      );
      const deployments = yield* CloudManagement.request(
        "listDeployments",
        client.listDeployments(news.projectId),
      );
      if (
        Array.some(
          deployments,
          (deployment) =>
            deployment.kind === "cloud" && deployment.reference === reference,
        )
      ) {
        return yield* CloudError.IdentityError.make({
          field: "deployment reference",
        });
      }
      const created = yield* CloudManagement.request(
        "createDeployment",
        client.createDeployment(news.projectId, {
          type: news.type,
          reference: identifier,
        }),
      );
      return yield* CloudManagement.attributes(created, news, reference);
    }),
    delete: () => Effect.void,
  });
};

/**
 * Registers the Cloud and Functions providers. Supply a manually created team
 * access token privately to the layer, never to a resource or output. OAuth
 * grants are unsupported: Convex can reuse them as deploy keys.
 *
 * **Example** (Creating a development backend and deploying one artifact)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy";
 * import * as Cloud from "@confect/alchemy/Cloud";
 * import type { Artifact } from "@confect/bundle";
 * import * as Alchemy from "alchemy";
 * import * as Effect from "effect/Effect";
 * import type * as Redacted from "effect/Redacted";
 *
 * declare const accessToken: Redacted.Redacted<string>;
 * declare const artifact: Artifact.Artifact;
 *
 * const stack = Alchemy.Stack(
 *   "Notes",
 *   {
 *     providers: Cloud.providers({ accessToken }),
 *     state: Alchemy.localState(),
 *   },
 *   Effect.gen(function* () {
 *     const project = yield* Cloud.Project("Notes");
 *     const deployment = yield* Cloud.Deployment("Dev", {
 *       project,
 *       type: "dev",
 *     });
 *     const code = yield* Confect.Functions("Code", {
 *       deployment,
 *       release: Cloud.release(artifact),
 *     });
 *     return {
 *       url: code.origin,
 *       digest: code.digest,
 *       siteUrl: deployment.siteUrl,
 *     };
 *   }),
 * );
 * ```
 *
 * @category Layers
 */
export const providers = ({
  accessToken,
}: {
  readonly accessToken: Redacted.Redacted<string>;
}): Layer.Layer<
  | Provider.Provider<Project>
  | Provider.Provider<Deployment>
  | Provider.Provider<Functions.Functions>
> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const client = yield* ManagementClient.make(accessToken, {
        retry: { times: 0 },
      });
      return Layer.mergeAll(
        projectProvider(client),
        deploymentProvider(client),
        Functions.providers(),
        Layer.succeed(
          CloudTarget.WithDeployKey,
          DeployKey.withDeployKey(client, accessToken),
        ),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
