import type { DeploymentApi, ManagementApi } from "@confect/platform";
import * as AccessTokenId from "@confect/platform/AccessTokenId";
import * as DeploymentClient from "@confect/platform/DeploymentClient";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { expect } from "vitest";
import { Credentials } from "../../src/internal/Credentials.js";
import { serve } from "./Fetch.js";

type Project = ManagementApi.ProjectResponse;
type Deployment = ManagementApi.PlatformDeploymentResponse;
type DeployKey = ManagementClient.DeployKey;
type Variables = Readonly<globalThis.Record<string, Redacted.Redacted<string>>>;

/**
 * A response with a non-success status. A \`code\` becomes Convex's JSON \`{
 * code, message }\` error body; without one, the body is empty.
 */
export class HttpFailure extends Schema.TaggedError<HttpFailure>()(
  "HttpFailure",
  { status: Schema.Int, code: Schema.String.pipe(Schema.optionalKey) },
) {}

/**
 * A request that never got a response: \`fetch\` rejects, as on a network
 * failure.
 */
export class TransportFailure extends Schema.TaggedError<TransportFailure>()(
  "TransportFailure",
  {},
) {}

/**
 * How an operation of the fake fails.
 */
export type Failure = HttpFailure | TransportFailure;

/**
 * Answers with \`status\` and, when \`code\` is given, Convex's error body.
 */
export const httpError = (status: number, code?: string): Failure =>
  HttpFailure.make(code === undefined ? { status } : { status, code });

/**
 * Rejects the request without a response.
 */
export const transportError = (): Failure => TransportFailure.make({});

interface DeploymentInput {
  readonly reference: string;
  readonly type?: ManagementApi.CreateDeploymentType | undefined;
  readonly region?: ManagementApi.RegionName | null | undefined;
}

interface Operations {
  readonly streamProjects: (teamId: TeamId.TeamId) => ReadonlyArray<Project>;
  readonly getProject: (projectId: ProjectId.ProjectId) => Project;
  readonly createProject: (
    teamId: TeamId.TeamId,
    projectInput: {
      readonly projectName: string;
      readonly tags?: ReadonlyArray<string> | null | undefined;
    },
  ) => ManagementApi.PlatformCreateProjectResponse;
  readonly updateProject: (
    projectId: ProjectId.ProjectId,
    projectUpdate: {
      readonly name?: string | null | undefined;
      readonly tags?: ReadonlyArray<string> | null | undefined;
    },
  ) => Project;
  readonly deleteProject: (projectId: ProjectId.ProjectId) => void;
  readonly listDeployments: (
    projectId: ProjectId.ProjectId,
  ) => ReadonlyArray<Deployment>;
  readonly getDeployment: (name: DeploymentName.DeploymentName) => Deployment;
  readonly createDeployment: (
    projectId: ProjectId.ProjectId,
    deploymentInput: DeploymentInput,
  ) => Deployment;
  readonly updateDeployment: (
    name: DeploymentName.DeploymentName,
    deploymentUpdate: { readonly reference?: string | null | undefined },
  ) => void;
  readonly deleteDeployment: (name: DeploymentName.DeploymentName) => void;
  readonly createDeployKey: (
    name: DeploymentName.DeploymentName,
    deployKeyInput: {
      readonly name: string;
      readonly allowedActions?: ReadonlyArray<string> | undefined;
    },
  ) => { readonly deployKey: Redacted.Redacted<string> };
  readonly listDeployKeys: (
    name: DeploymentName.DeploymentName,
  ) => ReadonlyArray<DeployKey>;
  readonly deleteDeployKey: (
    name: DeploymentName.DeploymentName,
    keyNameOrSecret: string,
  ) => void;
  readonly listEnvironmentVariables: (
    deploymentUrl: string,
    deployKey: Redacted.Redacted<string>,
  ) => Variables;
  readonly updateEnvironmentVariables: (
    deploymentUrl: string,
    deployKey: Redacted.Redacted<string>,
    changes: Readonly<globalThis.Record<string, string | null>>,
  ) => void;
  readonly getCanonicalUrls: (
    deploymentUrl: string,
    deployKey: Redacted.Redacted<string>,
  ) => DeploymentApi.GetCanonicalUrlsResponse;
}

/**
 * The name of one Convex API operation, as the platform client method that the
 * providers call. \`streamProjects\` reads every project in one page.
 */
export type Operation = keyof Operations;

type Outcome<Op extends Operation> = Effect.Effect<
  ReturnType<Operations[Op]>,
  Failure
>;

/**
 * Replaces one operation. \`proceed\` is the fake's own outcome for the same
 * request, decoded into model values, so a handler can let the request through
 * and then lose its response.
 */
export type Handler<Op extends Operation> = (
  proceed: Outcome<Op>,
  ...operationArguments: Parameters<Operations[Op]>
) => Outcome<Op>;

type Handlers = { [Op in Operation]?: Handler<Op> };

type Model = {
  readonly [Op in Operation]: (
    ...operationArguments: Parameters<Operations[Op]>
  ) => Outcome<Op>;
};

interface IssuedKey {
  readonly metadata: DeployKey;
  readonly secret: string;
}

interface HostedDeployment {
  deployment: Deployment;
  readonly keys: Array<IssuedKey>;
  readonly env: globalThis.Record<string, Redacted.Redacted<string>>;
}

/**
 * The fake's handle for a test.
 */
export interface ConvexFake {
  /**
   * Answers a request the way the Convex management and deployment APIs do.
   * Pass it to \`stackFixture\` as \`fetch\`.
   */
  readonly fetch: (request: Request) => Effect.Effect<Response, Failure>;
  /**
   * Configuration that holds the access token the fake accepts as
   * \`CONVEX_ACCESS_TOKEN\`. Pass it to \`stackFixture\` as \`config\`.
   */
  readonly config: Readonly<globalThis.Record<string, string>>;
  /**
   * An \`HttpClient\` served by {@link ConvexFake.fetch}, with credentials
   * holding the fake's access token, for running a provider outside a stack.
   */
  readonly layer: Layer.Layer<HttpClient.HttpClient | Credentials>;
  /**
   * Platform clients that reach the fake, for changes a test makes outside the
   * stack.
   */
  readonly client: {
    readonly managementClient: ManagementClient.Service;
    readonly makeDeploymentClient: (
      deploymentUrl: string,
      deployKey: Redacted.Redacted<string>,
    ) => DeploymentClient.Service;
  };
  /**
   * Every routed request's operation, in order.
   */
  readonly calls: ReadonlyArray<Operation>;
  readonly projects: () => ReadonlyArray<Project>;
  readonly deployments: () => ReadonlyArray<Deployment>;
  readonly keys: (deploymentName: string) => ReadonlyArray<DeployKey>;
  readonly env: (deploymentName: string) => Variables;
  readonly addProject: (
    name: string,
    teamId?: TeamId.TeamId,
    tags?: ReadonlyArray<string>,
  ) => Project;
  readonly addDeployment: (
    projectId: ProjectId.ProjectId,
    deploymentInput: DeploymentInput,
  ) => Deployment;
  readonly issueKey: (
    deploymentName: string,
    name: string,
    allowedActions?: ReadonlyArray<string>,
  ) => {
    readonly metadata: DeployKey;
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
  readonly deleteProject: (projectId: number) => void;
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
   * Replaces one operation, or restores it with \`undefined\`.
   */
  readonly on: <Op extends Operation>(
    operation: Op,
    handler: Handler<Op> | undefined,
  ) => void;
}

const accessToken = "convex-fake-access-token";

const everyAction = [
  "deployment:deploy",
  "deployment:env:view",
  "deployment:env:write",
  "deployment:logs:view",
];

const maximumProjectTags = 5;

const words = ["happy", "brave", "calm", "eager", "fancy", "grand"];
const animals = ["otter", "llama", "guanaco", "lemur", "heron", "tapir"];

const Body = {
  createProject: Schema.Struct({
    projectName: Schema.String,
    tags: Schema.Array(Schema.String).pipe(Schema.NullOr, Schema.optionalKey),
  }),
  updateProject: Schema.Struct({
    name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    tags: Schema.Array(Schema.String).pipe(Schema.NullOr, Schema.optionalKey),
  }),
  createDeployment: Schema.Struct({
    reference: Schema.String,
    type: Schema.Literals(["dev", "prod", "preview", "custom"]).pipe(
      Schema.optionalKey,
    ),
    region: Schema.Literals([
      "aws-us-east-1",
      "aws-eu-west-1",
      "aws-ca-central-1",
      "aws-ap-southeast-2",
    ]).pipe(Schema.NullOr, Schema.optionalKey),
  }),
  updateDeployment: Schema.Struct({
    reference: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  }),
  createDeployKey: Schema.Struct({
    name: Schema.String,
    allowedActions: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  }),
  deleteDeployKey: Schema.Struct({ id: Schema.String }),
  updateEnvironmentVariables: Schema.Struct({
    changes: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.String.pipe(Schema.NullOr),
      }),
    ),
  }),
};

const body =
  <S extends Schema.Top>(schema: S) =>
  (request: Request) =>
    Effect.promise(() => request.text()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))),
      Effect.mapError(() => httpError(400)),
    );

const jsonResponse = (value: unknown) => Response.json(value);
const empty = () => new Response(null, { status: 200 });

const failed = (failure: HttpFailure) =>
  failure.code === undefined
    ? new Response(null, { status: failure.status })
    : Response.json(
        { code: failure.code, message: failure.code },
        { status: failure.status },
      );

const notFound = (code: string) => Effect.fail(httpError(404, code));

const credential = (request: Request, scheme: string) =>
  Option.fromNullishOr(request.headers.get("authorization")).pipe(
    Option.filter(String.startsWith(`${scheme} `)),
    Option.map(String.slice(scheme.length + 1)),
  );

const management =
  /^\/v1\/(teams|projects|deployments)\/([^/]+)(?:\/([a-z_]+))?$/u;
const deploymentHost = /^([a-z0-9-]+)(?:\.[a-z0-9-]+)?\.convex\.cloud$/u;

/**
 * An in-memory Convex that answers HTTP requests the way the live service does,
 * so the real platform clients encode every request and decode every response.
 *
 * - Management requests need the access token in {@link ConvexFake.config}, and
 *   otherwise answer 401.
 * - The access token belongs to some teams (\`useTeam\` switches them). Another
 *   team's project answers 404 \`TeamNotFound\`, a deleted or unknown project
 *   404 \`ProjectNotFound\`, and a deployment that is deleted, unknown, or
 *   hidden 404 \`DeploymentNotFound\`.
 * - Deleting a project deletes its deployments, their keys, and their variables.
 * - A deleted deployment's URL answers 503 until \`settle()\`, then 404 without a
 *   code.
 * - A key name already used in the team comes back with a \` (<uuid>)\` suffix.
 * - Deployment API requests need a key that Convex issued for that deployment,
 *   and otherwise answer 401.
 * - A request the fake has no route for fails the test.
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
  const projects = new Map<number, Project>();
  const hostedDeployments = new Map<string, HostedDeployment>();
  const deleting = new Set<string>();
  const calls: Array<Operation> = [];
  const handlers: Handlers = {};

  const visibleProject = (projectId: number) =>
    Effect.suspend(() => {
      const project = projects.get(projectId);
      if (project === undefined) {
        return notFound("ProjectNotFound");
      }
      return member(project.teamId)
        ? Effect.succeed(project)
        : notFound("TeamNotFound");
    });
  const visibleDeployment = (name: string) =>
    Effect.suspend(() => {
      const hostedDeployment = hostedDeployments.get(name);
      return hostedDeployment !== undefined &&
        member(projects.get(hostedDeployment.deployment.projectId)?.teamId)
        ? Effect.succeed(hostedDeployment)
        : notFound("DeploymentNotFound");
    });
  const hostedAt = (
    deploymentUrl: string,
    deployKey: Redacted.Redacted<string>,
  ) =>
    Effect.suspend((): Effect.Effect<HostedDeployment, Failure> => {
      const name = deploymentHost.exec(new URL(deploymentUrl).hostname)?.[1];
      if (name === undefined) {
        return Effect.fail(httpError(404));
      }
      if (deleting.has(name)) {
        return Effect.fail(httpError(503));
      }
      const hostedDeployment = hostedDeployments.get(name);
      if (hostedDeployment === undefined) {
        return Effect.fail(httpError(404));
      }
      return Array.some(
        hostedDeployment.keys,
        (issued) => issued.secret === Redacted.value(deployKey),
      )
        ? Effect.succeed(hostedDeployment)
        : Effect.fail(httpError(401));
    });
  const remove = (name: string) => {
    hostedDeployments.delete(name);
    deleting.add(name);
  };
  const removeProject = (projectId: number) => {
    projects.delete(projectId);
    for (const [name, hostedDeployment] of hostedDeployments) {
      if (hostedDeployment.deployment.projectId === projectId) {
        remove(name);
      }
    }
  };
  const addProject = (
    name: string,
    teamId: TeamId.TeamId = teams[0],
    tags: ReadonlyArray<string> = [],
  ) => {
    const projectId = ProjectId.ProjectId.make(nextId++);
    const project: Project = {
      id: projectId,
      teamId,
      name,
      slug: ProjectSlug.ProjectSlug.make(`project-${projectId}`),
      teamSlug: TeamSlug.TeamSlug.make(`team-${teamId}`),
      createTime: 1,
      tags,
    };
    projects.set(projectId, project);
    return project;
  };
  const addDeployment = (
    projectId: ProjectId.ProjectId,
    deploymentInput: DeploymentInput,
  ) => {
    const deploymentId = nextId++;
    const name = DeploymentName.DeploymentName.make(
      `${words[deploymentId % words.length]}-${animals[deploymentId % animals.length]}-${deploymentId}`,
    );
    const deployment: Deployment = {
      kind: "cloud",
      id: DeploymentId.DeploymentId.make(deploymentId),
      name,
      deploymentUrl: `https://${name}.convex.cloud`,
      reference: DeploymentReference.DeploymentReference.make(
        deploymentInput.reference,
      ),
      region: deploymentInput.region ?? "aws-us-east-1",
      deploymentType: deploymentInput.type ?? "prod",
      class: "s16",
      projectId,
      createTime: 1,
      isDefault: false,
    };
    hostedDeployments.set(name, { deployment, keys: [], env: {} });
    return deployment;
  };
  const issueKey = (
    deploymentName: string,
    name: string,
    allowedActions: ReadonlyArray<string> = everyAction,
  ) => {
    const hostedDeployment = hostedDeployments.get(deploymentName);
    if (hostedDeployment === undefined) {
      throw new Error(`No deployment ${deploymentName}`);
    }
    const taken = Array.some(
      [...hostedDeployments.values()],
      (otherDeployment) =>
        Array.some(
          otherDeployment.keys,
          (issued) => issued.metadata.name === name,
        ),
    );
    const keyId = nextId++;
    const secret = `${hostedDeployment.deployment.deploymentType}:${deploymentName}|fake-${keyId}`;
    const metadata: DeployKey = {
      id: AccessTokenId.AccessTokenId.make(keyId),
      name: taken
        ? `${name} (00000000-0000-4000-8000-${String.padStart(12, "0")(keyId.toString(16))})`
        : name,
      creationTime: keyId,
      allowedActions,
    };
    hostedDeployment.keys.push({ metadata, secret });
    return { metadata, deployKey: Redacted.make(secret) };
  };

  const model: Model = {
    streamProjects: (teamId) =>
      member(teamId)
        ? Effect.sync(() =>
            Array.filter(
              [...projects.values()],
              (project) => project.teamId === teamId,
            ),
          )
        : notFound("TeamNotFound"),
    getProject: visibleProject,
    createProject: (teamId, { projectName, tags }) =>
      Effect.suspend(() => {
        if (!member(teamId)) {
          return notFound("TeamNotFound");
        }
        if ((tags?.length ?? 0) > maximumProjectTags) {
          return Effect.fail(httpError(400, "TooManyProjectTags"));
        }
        const project = addProject(projectName, teamId, tags ?? []);
        return Effect.succeed({
          id: project.id,
          projectId: project.id,
          slug: project.slug,
        });
      }),
    updateProject: (projectId, { name, tags }) =>
      visibleProject(projectId).pipe(
        Effect.filterOrFail(
          () => (tags?.length ?? 0) <= maximumProjectTags,
          () => httpError(400, "TooManyProjectTags"),
        ),
        Effect.map((project) => {
          const updated = {
            ...project,
            name: name ?? project.name,
            tags: tags ?? project.tags,
          };
          projects.set(projectId, updated);
          return updated;
        }),
      ),
    deleteProject: (projectId) =>
      visibleProject(projectId).pipe(
        Effect.map(() => removeProject(projectId)),
      ),
    listDeployments: (projectId) =>
      visibleProject(projectId).pipe(
        Effect.map(() =>
          Array.map(
            Array.filter(
              [...hostedDeployments.values()],
              (hostedDeployment) =>
                hostedDeployment.deployment.projectId === projectId,
            ),
            (hostedDeployment) => hostedDeployment.deployment,
          ),
        ),
      ),
    getDeployment: (name) =>
      visibleDeployment(name).pipe(
        Effect.map((hostedDeployment) => hostedDeployment.deployment),
      ),
    createDeployment: (projectId, deploymentInput) =>
      visibleProject(projectId).pipe(
        Effect.flatMap(() =>
          Array.some(
            [...hostedDeployments.values()],
            (hostedDeployment) =>
              hostedDeployment.deployment.kind === "cloud" &&
              hostedDeployment.deployment.projectId === projectId &&
              hostedDeployment.deployment.reference ===
                deploymentInput.reference,
          )
            ? Effect.fail(httpError(400, "DeploymentReferenceAlreadyExists"))
            : Effect.sync(() => addDeployment(projectId, deploymentInput)),
        ),
      ),
    updateDeployment: (name, { reference }) =>
      visibleDeployment(name).pipe(
        Effect.flatMap((hostedDeployment) =>
          Effect.sync(() => {
            if (
              reference !== undefined &&
              reference !== null &&
              hostedDeployment.deployment.kind === "cloud"
            ) {
              hostedDeployment.deployment = {
                ...hostedDeployment.deployment,
                reference:
                  DeploymentReference.DeploymentReference.make(reference),
              };
            }
          }),
        ),
      ),
    deleteDeployment: (name) =>
      visibleDeployment(name).pipe(Effect.map(() => remove(name))),
    createDeployKey: (name, deployKeyInput) =>
      visibleDeployment(name).pipe(
        Effect.map(() => ({
          deployKey: issueKey(
            name,
            deployKeyInput.name,
            deployKeyInput.allowedActions,
          ).deployKey,
        })),
      ),
    listDeployKeys: (name) =>
      visibleDeployment(name).pipe(
        Effect.map((hostedDeployment) =>
          Array.map(hostedDeployment.keys, (issuedKey) => issuedKey.metadata),
        ),
      ),
    deleteDeployKey: (name, keyNameOrSecret) =>
      visibleDeployment(name).pipe(
        Effect.flatMap((hostedDeployment) => {
          const index = Array.findFirstIndex(
            hostedDeployment.keys,
            (issued) =>
              issued.secret === keyNameOrSecret ||
              issued.metadata.name === keyNameOrSecret,
          );
          if (Option.isNone(index)) {
            return notFound("DeployKeyNotFound");
          }
          hostedDeployment.keys.splice(index.value, 1);
          return Effect.void;
        }),
      ),
    listEnvironmentVariables: (deploymentUrl, deployKey) =>
      hostedAt(deploymentUrl, deployKey).pipe(
        Effect.map((hostedDeployment) => ({ ...hostedDeployment.env })),
      ),
    updateEnvironmentVariables: (deploymentUrl, deployKey, changes) =>
      hostedAt(deploymentUrl, deployKey).pipe(
        Effect.flatMap((hostedDeployment) =>
          Effect.sync(() => {
            for (const [name, value] of Record.toEntries(changes)) {
              if (value === null) {
                delete hostedDeployment.env[name];
              } else {
                hostedDeployment.env[name] = Redacted.make(value);
              }
            }
          }),
        ),
      ),
    getCanonicalUrls: (deploymentUrl, deployKey) =>
      hostedAt(deploymentUrl, deployKey).pipe(
        Effect.as({
          convexCloudUrl: deploymentUrl,
          convexSiteUrl: String.replace(
            /\.convex\.cloud$/u,
            ".convex.site",
          )(deploymentUrl),
        }),
      ),
  };

  const answer = <Op extends Operation>(
    operation: Op,
    authorized: Effect.Effect<void, Failure>,
    decodeArguments: Effect.Effect<Parameters<Operations[Op]>, Failure>,
    encode: (value: ReturnType<Operations[Op]>) => Response,
  ) =>
    Effect.gen(function* () {
      calls.push(operation);
      const decoded = yield* decodeArguments;
      const runOperation: (
        ...operationArguments: Parameters<Operations[Op]>
      ) => Outcome<Op> = model[operation];
      const proceed = authorized.pipe(Effect.andThen(runOperation(...decoded)));
      const handler: Handler<Op> | undefined = handlers[operation];
      const outcome =
        handler === undefined ? proceed : handler(proceed, ...decoded);
      return yield* outcome.pipe(Effect.map(encode));
    }).pipe(
      Effect.catchTag("HttpFailure", (failure) =>
        failure.pipe(failed, Effect.succeed),
      ),
    );

  const manage = (request: Request, requestUrl: URL) => {
    const route = management.exec(requestUrl.pathname);
    if (route === null) {
      return undefined;
    }
    const [, collection, encodedSegment, action] = route;
    const segment = decodeURIComponent(encodedSegment);
    const authorized = Option.match(credential(request, "Bearer"), {
      onNone: () => Effect.fail(httpError(401)),
      onSome: (token) =>
        token === accessToken ? Effect.void : Effect.fail(httpError(401)),
    });
    const numeric = /^\d+$/u.test(segment) ? Number(segment) : undefined;
    const name = DeploymentName.DeploymentName.make(segment);
    const route2 = `${request.method} ${collection}/${action ?? ""}`;
    if (collection === "teams" && numeric !== undefined) {
      const teamId = TeamId.TeamId.make(numeric);
      switch (route2) {
        case "GET teams/projects":
          return answer(
            "streamProjects",
            authorized,
            Effect.succeed([teamId] as const),
            (items) => jsonResponse({ items, pagination: { hasMore: false } }),
          );
        case "POST teams/create_project":
          return answer(
            "createProject",
            authorized,
            body(Body.createProject)(request).pipe(
              Effect.map((requestBody) => [teamId, requestBody] as const),
            ),
            jsonResponse,
          );
      }
    }
    if (collection === "projects" && numeric !== undefined) {
      const projectId = ProjectId.ProjectId.make(numeric);
      switch (route2) {
        case "GET projects/":
          return answer(
            "getProject",
            authorized,
            Effect.succeed([projectId] as const),
            jsonResponse,
          );
        case "PATCH projects/":
          return answer(
            "updateProject",
            authorized,
            body(Body.updateProject)(request).pipe(
              Effect.map((requestBody) => [projectId, requestBody] as const),
            ),
            jsonResponse,
          );
        case "POST projects/delete":
          return answer(
            "deleteProject",
            authorized,
            Effect.succeed([projectId] as const),
            empty,
          );
        case "GET projects/list_deployments":
          return answer(
            "listDeployments",
            authorized,
            Effect.succeed([projectId] as const),
            jsonResponse,
          );
        case "POST projects/create_deployment":
          return answer(
            "createDeployment",
            authorized,
            body(Body.createDeployment)(request).pipe(
              Effect.map((requestBody) => [projectId, requestBody] as const),
            ),
            jsonResponse,
          );
      }
    }
    if (collection === "deployments") {
      switch (route2) {
        case "GET deployments/":
          return answer(
            "getDeployment",
            authorized,
            Effect.succeed([name] as const),
            jsonResponse,
          );
        case "PATCH deployments/":
          return answer(
            "updateDeployment",
            authorized,
            body(Body.updateDeployment)(request).pipe(
              Effect.map((requestBody) => [name, requestBody] as const),
            ),
            empty,
          );
        case "POST deployments/delete":
          return answer(
            "deleteDeployment",
            authorized,
            Effect.succeed([name] as const),
            empty,
          );
        case "POST deployments/create_deploy_key":
          return answer(
            "createDeployKey",
            authorized,
            body(Body.createDeployKey)(request).pipe(
              Effect.map((requestBody) => [name, requestBody] as const),
            ),
            ({ deployKey }) =>
              jsonResponse({ deployKey: Redacted.value(deployKey) }),
          );
        case "GET deployments/list_deploy_keys":
          return answer(
            "listDeployKeys",
            authorized,
            Effect.succeed([name] as const),
            jsonResponse,
          );
        case "POST deployments/delete_deploy_key":
          return answer(
            "deleteDeployKey",
            authorized,
            body(Body.deleteDeployKey)(request).pipe(
              Effect.map(
                ({ id: keyNameOrSecret }) => [name, keyNameOrSecret] as const,
              ),
            ),
            empty,
          );
      }
    }
    return undefined;
  };

  const deploy = (request: Request, requestUrl: URL) => {
    if (
      requestUrl.protocol !== "https:" ||
      !deploymentHost.test(requestUrl.hostname)
    ) {
      return undefined;
    }
    const deployKey: Effect.Effect<
      Redacted.Redacted<string>,
      Failure
    > = Option.match(credential(request, "Convex"), {
      onNone: () => Effect.fail(httpError(403)),
      onSome: (value) => Effect.succeed(Redacted.make(value)),
    });
    switch (`${request.method} ${requestUrl.pathname}`) {
      case "GET /api/v1/list_environment_variables":
        return answer(
          "listEnvironmentVariables",
          Effect.void,
          deployKey.pipe(
            Effect.map(
              (requestDeployKey) =>
                [requestUrl.origin, requestDeployKey] as const,
            ),
          ),
          (variables) =>
            jsonResponse({
              environmentVariables: Record.map(variables, Redacted.value),
            }),
        );
      case "POST /api/v1/update_environment_variables":
        return answer(
          "updateEnvironmentVariables",
          Effect.void,
          Effect.all(
            [deployKey, body(Body.updateEnvironmentVariables)(request)],
            { concurrency: 1 },
          ).pipe(
            Effect.map(
              ([requestDeployKey, { changes }]) =>
                [
                  requestUrl.origin,
                  requestDeployKey,
                  Record.fromEntries(
                    Array.map(
                      changes,
                      ({ name, value }) => [name, value] as const,
                    ),
                  ),
                ] as const,
            ),
          ),
          empty,
        );
      case "GET /api/v1/get_canonical_urls":
        return answer(
          "getCanonicalUrls",
          Effect.void,
          deployKey.pipe(
            Effect.map(
              (requestDeployKey) =>
                [requestUrl.origin, requestDeployKey] as const,
            ),
          ),
          jsonResponse,
        );
    }
    return undefined;
  };

  const fetch = (request: Request): Effect.Effect<Response, Failure> =>
    Effect.suspend(() => {
      const requestUrl = new URL(request.url);
      const routed =
        requestUrl.origin === "https://api.convex.dev"
          ? manage(request, requestUrl)
          : deploy(request, requestUrl);
      if (routed !== undefined) {
        return routed;
      }
      expect
        .soft(
          `${request.method} ${request.url}`,
          "The Convex fake has no route for this request",
        )
        .toBeUndefined();
      return Effect.succeed(new Response(null, { status: 501 }));
    });

  const config = { CONVEX_ACCESS_TOKEN: accessToken };
  const http = serve(fetch);
  const runWithFakeHttpClient = <A>(
    effect: Effect.Effect<A, never, HttpClient.HttpClient>,
  ) => Effect.runSync(effect.pipe(Effect.provide(http)));

  return {
    fetch,
    config,
    layer: Layer.mergeAll(
      http,
      Layer.succeed(
        Credentials,
        Effect.succeed({ accessToken: Redacted.make(accessToken) }),
      ),
    ),
    client: {
      managementClient: runWithFakeHttpClient(
        Redacted.make(accessToken).pipe(ManagementClient.make),
      ),
      makeDeploymentClient: (deploymentUrl, deployKey) =>
        runWithFakeHttpClient(DeploymentClient.make(deploymentUrl, deployKey)),
    },
    calls,
    projects: () => [...projects.values()],
    deployments: () =>
      Array.map(
        [...hostedDeployments.values()],
        (hostedDeployment) => hostedDeployment.deployment,
      ),
    keys: (deploymentName: string) =>
      Array.map(
        hostedDeployments.get(deploymentName)?.keys ?? [],
        (issuedKey) => issuedKey.metadata,
      ),
    env: (deploymentName: string) => ({
      ...hostedDeployments.get(deploymentName)?.env,
    }),
    addProject,
    addDeployment,
    issueKey,
    setEnv: (deploymentName: string, name: string, value: string) => {
      const hostedDeployment = hostedDeployments.get(deploymentName);
      if (hostedDeployment === undefined) {
        throw new Error(`No deployment ${deploymentName}`);
      }
      hostedDeployment.env[name] = Redacted.make(value);
    },
    deleteProject: removeProject,
    deleteDeployment: remove,
    settle: () => deleting.clear(),
    useTeam: (...teamIds) => {
      teams = Array.map(teamIds, (teamId) => TeamId.TeamId.make(teamId));
    },
    on: <Op extends Operation>(
      operation: Op,
      handler: Handler<Op> | undefined,
    ) => {
      Object.assign(handlers, { [operation]: handler });
    },
  };
};
