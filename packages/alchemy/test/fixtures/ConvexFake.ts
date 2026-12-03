import * as Api from "@confect/alchemy/ConvexClient";
import * as AccessTokenId from "@confect/platform/AccessTokenId";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import type { ManagementApi } from "@confect/platform";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as String from "effect/String";

type Service = typeof Api.ConvexClient.Service;

/**
 * The name of one `ConvexClient` operation.
 */
export type Operation = keyof Service;

/**
 * Replaces one operation. `proceed` is the fake's own result for the same call,
 * so a handler can let the call through and then lose its response.
 */
export type Handler<Op extends Operation> = (
  proceed: ReturnType<Service[Op]>,
  ...args: Parameters<Service[Op]>
) => ReturnType<Service[Op]>;

interface IssuedKey {
  readonly metadata: Api.DeployKey;
  readonly secret: string;
}

interface Hosted {
  deployment: Api.Deployment;
  readonly keys: Array<IssuedKey>;
  readonly env: globalThis.Record<string, Redacted.Redacted<string>>;
}

interface DeploymentInput {
  readonly reference: string;
  readonly type?: ManagementApi.CreateDeploymentType | undefined;
  readonly region?: ManagementApi.RegionName | null | undefined;
}

/**
 * The fake's handle for a test.
 */
export interface ConvexFake {
  /**
   * Provides the fake as the `ConvexClient`.
   */
  readonly layer: Layer.Layer<Api.ConvexClient>;
  /**
   * The fake's `ConvexClient` service.
   */
  readonly client: Service;
  /**
   * Every operation called, in order.
   */
  readonly calls: ReadonlyArray<Operation>;
  readonly projects: () => ReadonlyArray<Api.Project>;
  readonly deployments: () => ReadonlyArray<Api.Deployment>;
  readonly keys: (deploymentName: string) => ReadonlyArray<Api.DeployKey>;
  readonly env: (
    deploymentName: string,
  ) => Readonly<globalThis.Record<string, Redacted.Redacted<string>>>;
  readonly addProject: (name: string, teamId?: TeamId.TeamId) => Api.Project;
  readonly addDeployment: (
    projectId: ProjectId.ProjectId,
    input: DeploymentInput,
  ) => Api.Deployment;
  readonly issueKey: (
    deploymentName: string,
    name: string,
    allowedActions?: ReadonlyArray<string>,
  ) => {
    readonly metadata: Api.DeployKey;
    readonly deployKey: Redacted.Redacted<string>;
  };
  readonly setEnv: (
    deploymentName: string,
    name: string,
    value: string,
  ) => void;
  /**
   * Deletes a project out of band, with its deployments.
   */
  readonly deleteProject: (id: number) => void;
  /**
   * Deletes a deployment out of band.
   */
  readonly deleteDeployment: (name: string) => void;
  /**
   * Ends the 503 window of deleted deployments.
   */
  readonly settle: () => void;
  /**
   * Switches the teams that the access token belongs to.
   */
  readonly useTeam: (...teamIds: Array.NonEmptyReadonlyArray<number>) => void;
  /**
   * Replaces one operation, or restores it with `undefined`.
   */
  readonly on: <Op extends Operation>(
    op: Op,
    handler: Handler<Op> | undefined,
  ) => void;
}

const everyAction = [
  "deployment:deploy",
  "deployment:env:view",
  "deployment:env:write",
  "deployment:logs:view",
];

const words = ["happy", "brave", "calm", "eager", "fancy", "grand"];
const animals = ["otter", "llama", "guanaco", "lemur", "heron", "tapir"];

/**
 * An in-memory Convex that answers the way the live service does.
 *
 * - The access token belongs to some teams (`useTeam` switches them). Another
 *   team's project answers 404 `TeamNotFound`, a deleted or unknown project 404
 *   `ProjectNotFound`, and a deployment that is deleted, unknown, or hidden 404
 *   `DeploymentNotFound`.
 * - Deleting a project deletes its deployments, their keys, and their variables.
 * - A deleted deployment's URL answers 503 until `settle()`, then 404 without a
 *   code.
 * - A key name already used in the team comes back with a ` (<uuid>)` suffix.
 * - Deployment API calls need a key that Convex issued for that deployment, and
 *   otherwise answer 401.
 */
export const make = (
  options: { readonly teamId?: number } = {},
): ConvexFake => {
  let teams: Array.NonEmptyReadonlyArray<TeamId.TeamId> = [
    TeamId.TeamId.make(options.teamId ?? 5),
  ];
  const member = (teamId: number | undefined) =>
    Array.some(teams, (team) => team === teamId);
  let nextId = 12;
  const projects = new Map<number, Api.Project>();
  const hosted = new Map<string, Hosted>();
  const deleting = new Set<string>();
  const calls: Array<Operation> = [];
  const handlers: { [Op in Operation]?: Handler<Op> } = {};

  const notFound = (operation: Operation, convexCode: string) =>
    Api.ConvexNotFound.make({ operation, convexCode });
  const visibleProject = (operation: Operation, id: number) =>
    Effect.suspend(() => {
      const project = projects.get(id);
      if (project === undefined) {
        return Effect.fail(notFound(operation, "ProjectNotFound"));
      }
      return member(project.teamId)
        ? Effect.succeed(project)
        : Effect.fail(notFound(operation, "TeamNotFound"));
    });
  const visibleDeployment = (operation: Operation, name: string) =>
    Effect.suspend(() => {
      const entry = hosted.get(name);
      return entry !== undefined &&
        member(projects.get(entry.deployment.projectId)?.teamId)
        ? Effect.succeed(entry)
        : Effect.fail(notFound(operation, "DeploymentNotFound"));
    });
  const hostedAt = (
    operation: Operation,
    url: string,
    key: Redacted.Redacted<string>,
  ) =>
    Effect.suspend((): Effect.Effect<Hosted, Api.ConvexClientError> => {
      const name = /^https:\/\/([a-z0-9-]+)\.convex\.cloud$/u.exec(url)?.[1];
      if (name === undefined) {
        return Effect.fail(
          Api.ConvexApiError.make({ operation, code: "InvalidRequest" }),
        );
      }
      if (deleting.has(name)) {
        return Effect.fail(
          Api.ConvexApiError.make({
            operation,
            code: "HttpError",
            status: 503,
          }),
        );
      }
      const entry = hosted.get(name);
      if (entry === undefined) {
        return Effect.fail(Api.ConvexNotFound.make({ operation }));
      }
      return Array.some(
        entry.keys,
        (issued) => issued.secret === Redacted.value(key),
      )
        ? Effect.succeed(entry)
        : Effect.fail(
            Api.ConvexApiError.make({
              operation,
              code: "HttpError",
              status: 401,
            }),
          );
    });
  const remove = (name: string) => {
    hosted.delete(name);
    deleting.add(name);
  };
  const removeProject = (id: number) => {
    projects.delete(id);
    for (const [name, entry] of hosted) {
      if (entry.deployment.projectId === id) {
        remove(name);
      }
    }
  };
  const addProject = (name: string, teamId: TeamId.TeamId = teams[0]) => {
    const id = ProjectId.ProjectId.make(nextId++);
    const project: Api.Project = {
      id,
      teamId,
      name,
      slug: ProjectSlug.ProjectSlug.make(`project-${id}`),
      teamSlug: TeamSlug.TeamSlug.make(`team-${teamId}`),
      createTime: 1,
      tags: [],
    };
    projects.set(id, project);
    return project;
  };
  const addDeployment = (
    projectId: ProjectId.ProjectId,
    input: DeploymentInput,
  ) => {
    const id = nextId++;
    const name = DeploymentName.DeploymentName.make(
      `${words[id % words.length]}-${animals[id % animals.length]}-${id}`,
    );
    const deployment: Api.Deployment = {
      kind: "cloud",
      id: DeploymentId.DeploymentId.make(id),
      name,
      deploymentUrl: `https://${name}.convex.cloud`,
      reference: DeploymentReference.DeploymentReference.make(input.reference),
      region: input.region ?? "aws-us-east-1",
      deploymentType: input.type ?? "prod",
      class: "s16",
      projectId,
      createTime: 1,
      isDefault: false,
    };
    hosted.set(name, { deployment, keys: [], env: {} });
    return deployment;
  };
  const issueKey = (
    deploymentName: string,
    name: string,
    allowedActions: ReadonlyArray<string> = everyAction,
  ) => {
    const entry = hosted.get(deploymentName);
    if (entry === undefined) {
      throw new Error(`No deployment ${deploymentName}`);
    }
    const taken = Array.some([...hosted.values()], (other) =>
      Array.some(other.keys, (issued) => issued.metadata.name === name),
    );
    const id = nextId++;
    const secret = `${entry.deployment.deploymentType}:${deploymentName}|fake-${id}`;
    const metadata: Api.DeployKey = {
      id: AccessTokenId.AccessTokenId.make(id),
      name: taken
        ? `${name} (00000000-0000-4000-8000-${String.padStart(12, "0")(id.toString(16))})`
        : name,
      creationTime: id,
      allowedActions,
    };
    entry.keys.push({ metadata, secret });
    return { metadata, deployKey: Redacted.make(secret) };
  };

  const real: Service = {
    streamProjects: (teamId) =>
      member(teamId)
        ? Stream.fromIterableEffect(
            Effect.sync(() =>
              Array.filter([...projects.values()], (p) => p.teamId === teamId),
            ),
          )
        : Stream.fail(notFound("streamProjects", "TeamNotFound")),
    getProject: (id) => visibleProject("getProject", id),
    createProject: (teamId, { projectName }) =>
      Effect.suspend(() => {
        if (!member(teamId)) {
          return Effect.fail(notFound("createProject", "TeamNotFound"));
        }
        const project = addProject(projectName, teamId);
        return Effect.succeed({
          id: project.id,
          projectId: project.id,
          slug: project.slug,
        });
      }),
    updateProject: (id, { name }) =>
      visibleProject("updateProject", id).pipe(
        Effect.map((project) => {
          const renamed = name === undefined ? project : { ...project, name };
          projects.set(id, renamed);
          return renamed;
        }),
      ),
    deleteProject: (id) =>
      visibleProject("deleteProject", id).pipe(
        Effect.map(() => removeProject(id)),
      ),
    listDeployments: (projectId) =>
      visibleProject("listDeployments", projectId).pipe(
        Effect.map(() =>
          Array.map(
            Array.filter(
              [...hosted.values()],
              (entry) => entry.deployment.projectId === projectId,
            ),
            (entry) => entry.deployment,
          ),
        ),
      ),
    getDeployment: (name) =>
      visibleDeployment("getDeployment", name).pipe(
        Effect.map((entry) => entry.deployment),
      ),
    createDeployment: (projectId, input) =>
      visibleProject("createDeployment", projectId).pipe(
        Effect.flatMap(() =>
          Array.some(
            [...hosted.values()],
            (entry) =>
              entry.deployment.kind === "cloud" &&
              entry.deployment.projectId === projectId &&
              entry.deployment.reference === input.reference,
          )
            ? Effect.fail(
                Api.ConvexConflict.make({ operation: "createDeployment" }),
              )
            : Effect.sync(() => addDeployment(projectId, input)),
        ),
      ),
    updateDeployment: (name, input) =>
      visibleDeployment("updateDeployment", name).pipe(
        Effect.flatMap((entry) =>
          Effect.sync(() => {
            if (
              input.reference !== undefined &&
              entry.deployment.kind === "cloud"
            ) {
              entry.deployment = {
                ...entry.deployment,
                reference: DeploymentReference.DeploymentReference.make(
                  input.reference,
                ),
              };
            }
          }),
        ),
      ),
    deleteDeployment: (name) =>
      visibleDeployment("deleteDeployment", name).pipe(
        Effect.map(() => remove(name)),
      ),
    createDeployKey: (name, input) =>
      visibleDeployment("createDeployKey", name).pipe(
        Effect.map(() => ({
          deployKey: issueKey(name, input.name, input.allowedActions).deployKey,
        })),
      ),
    listDeployKeys: (name) =>
      visibleDeployment("listDeployKeys", name).pipe(
        Effect.map((entry) => Array.map(entry.keys, (k) => k.metadata)),
      ),
    deleteDeployKey: (name, id) =>
      visibleDeployment("deleteDeployKey", name).pipe(
        Effect.flatMap((entry) => {
          const index = Array.findFirstIndex(entry.keys, (issued) =>
            typeof id === "string"
              ? issued.metadata.name === id
              : issued.secret === Redacted.value(id),
          );
          if (index._tag === "None") {
            return Effect.fail(
              notFound("deleteDeployKey", "DeployKeyNotFound"),
            );
          }
          entry.keys.splice(index.value, 1);
          return Effect.void;
        }),
      ),
    listEnvironmentVariables: (url, key) =>
      hostedAt("listEnvironmentVariables", url, key).pipe(
        Effect.map((entry) => ({ ...entry.env })),
      ),
    updateEnvironmentVariables: (url, key, changes) =>
      hostedAt("updateEnvironmentVariables", url, key).pipe(
        Effect.flatMap((entry) =>
          Effect.sync(() => {
            for (const [name, value] of Record.toEntries(changes)) {
              if (value === null) {
                delete entry.env[name];
              } else {
                entry.env[name] =
                  typeof value === "string" ? Redacted.make(value) : value;
              }
            }
          }),
        ),
      ),
    getCanonicalUrls: (url, key) =>
      hostedAt("getCanonicalUrls", url, key).pipe(
        Effect.as({
          convexCloudUrl: url,
          convexSiteUrl: String.replace(
            /\.convex\.cloud$/u,
            ".convex.site",
          )(url),
        }),
      ),
  };

  const recorded =
    <Args extends ReadonlyArray<unknown>, R>(
      op: Operation,
      implementation: (...args: Args) => R,
      handler: () => ((proceed: R, ...args: Args) => R) | undefined,
    ) =>
    (...args: Args): R => {
      calls.push(op);
      const proceed = implementation(...args);
      const replacement = handler();
      return replacement === undefined
        ? proceed
        : replacement(proceed, ...args);
    };
  const client = Api.ConvexClient.of({
    streamProjects: recorded(
      "streamProjects",
      real.streamProjects,
      () => handlers.streamProjects,
    ),
    getProject: recorded(
      "getProject",
      real.getProject,
      () => handlers.getProject,
    ),
    createProject: recorded(
      "createProject",
      real.createProject,
      () => handlers.createProject,
    ),
    updateProject: recorded(
      "updateProject",
      real.updateProject,
      () => handlers.updateProject,
    ),
    deleteProject: recorded(
      "deleteProject",
      real.deleteProject,
      () => handlers.deleteProject,
    ),
    listDeployments: recorded(
      "listDeployments",
      real.listDeployments,
      () => handlers.listDeployments,
    ),
    getDeployment: recorded(
      "getDeployment",
      real.getDeployment,
      () => handlers.getDeployment,
    ),
    createDeployment: recorded(
      "createDeployment",
      real.createDeployment,
      () => handlers.createDeployment,
    ),
    updateDeployment: recorded(
      "updateDeployment",
      real.updateDeployment,
      () => handlers.updateDeployment,
    ),
    deleteDeployment: recorded(
      "deleteDeployment",
      real.deleteDeployment,
      () => handlers.deleteDeployment,
    ),
    createDeployKey: recorded(
      "createDeployKey",
      real.createDeployKey,
      () => handlers.createDeployKey,
    ),
    listDeployKeys: recorded(
      "listDeployKeys",
      real.listDeployKeys,
      () => handlers.listDeployKeys,
    ),
    deleteDeployKey: recorded(
      "deleteDeployKey",
      real.deleteDeployKey,
      () => handlers.deleteDeployKey,
    ),
    listEnvironmentVariables: recorded(
      "listEnvironmentVariables",
      real.listEnvironmentVariables,
      () => handlers.listEnvironmentVariables,
    ),
    updateEnvironmentVariables: recorded(
      "updateEnvironmentVariables",
      real.updateEnvironmentVariables,
      () => handlers.updateEnvironmentVariables,
    ),
    getCanonicalUrls: recorded(
      "getCanonicalUrls",
      real.getCanonicalUrls,
      () => handlers.getCanonicalUrls,
    ),
  });

  return {
    layer: Layer.succeed(Api.ConvexClient, client),
    client,
    calls,
    projects: () => [...projects.values()],
    deployments: () => Array.map([...hosted.values()], (e) => e.deployment),
    keys: (deploymentName: string) =>
      Array.map(hosted.get(deploymentName)?.keys ?? [], (k) => k.metadata),
    env: (deploymentName: string) => ({ ...hosted.get(deploymentName)?.env }),
    addProject,
    addDeployment,
    issueKey,
    setEnv: (deploymentName: string, name: string, value: string) => {
      const entry = hosted.get(deploymentName);
      if (entry === undefined) {
        throw new Error(`No deployment ${deploymentName}`);
      }
      entry.env[name] = Redacted.make(value);
    },
    deleteProject: removeProject,
    deleteDeployment: remove,
    settle: () => deleting.clear(),
    useTeam: (...teamIds) => {
      teams = Array.map(teamIds, (teamId) => TeamId.TeamId.make(teamId));
    },
    on: <Op extends Operation>(op: Op, handler: Handler<Op> | undefined) => {
      Object.assign(handlers, { [op]: handler });
    },
  };
};
