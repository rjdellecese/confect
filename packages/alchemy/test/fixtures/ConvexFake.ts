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
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { expect } from "vitest";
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
  readonly getProject: (id: ProjectId.ProjectId) => Project;
  readonly createProject: (
    teamId: TeamId.TeamId,
    input: { readonly projectName: string },
  ) => ManagementApi.PlatformCreateProjectResponse;
  readonly updateProject: (
    id: ProjectId.ProjectId,
    input: { readonly name?: string | null | undefined },
  ) => Project;
  readonly deleteProject: (id: ProjectId.ProjectId) => void;
  readonly listDeployments: (
    projectId: ProjectId.ProjectId,
  ) => ReadonlyArray<Deployment>;
  readonly getDeployment: (name: DeploymentName.DeploymentName) => Deployment;
  readonly createDeployment: (
    projectId: ProjectId.ProjectId,
    input: DeploymentInput,
  ) => Deployment;
  readonly updateDeployment: (
    name: DeploymentName.DeploymentName,
    input: { readonly reference?: string | null | undefined },
  ) => void;
  readonly deleteDeployment: (name: DeploymentName.DeploymentName) => void;
  readonly createDeployKey: (
    name: DeploymentName.DeploymentName,
    input: {
      readonly name: string;
      readonly allowedActions?: ReadonlyArray<string> | undefined;
    },
  ) => { readonly deployKey: Redacted.Redacted<string> };
  readonly listDeployKeys: (
    name: DeploymentName.DeploymentName,
  ) => ReadonlyArray<DeployKey>;
  readonly deleteDeployKey: (
    name: DeploymentName.DeploymentName,
    id: string,
  ) => void;
  readonly listEnvironmentVariables: (
    url: string,
    deployKey: Redacted.Redacted<string>,
  ) => Variables;
  readonly updateEnvironmentVariables: (
    url: string,
    deployKey: Redacted.Redacted<string>,
    changes: Readonly<globalThis.Record<string, string | null>>,
  ) => void;
  readonly getCanonicalUrls: (
    url: string,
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
  ...args: Parameters<Operations[Op]>
) => Outcome<Op>;

type Handlers = { [Op in Operation]?: Handler<Op> };

type Model = {
  readonly [Op in Operation]: (
    ...args: Parameters<Operations[Op]>
  ) => Outcome<Op>;
};

interface IssuedKey {
  readonly metadata: DeployKey;
  readonly secret: string;
}

interface Hosted {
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
   * An \`HttpClient\` served by {@link ConvexFake.fetch}, with
   * {@link
   * ConvexFake.config} as the \`ConfigProvider\`, for running a provider
   * outside a stack.
   */
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
  /**
   * Platform clients that reach the fake, for changes a test makes outside the
   * stack.
   */
  readonly client: {
    readonly management: ManagementClient.Service;
    readonly deployment: (
      url: string,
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
  readonly addProject: (name: string, teamId?: TeamId.TeamId) => Project;
  readonly addDeployment: (
    projectId: ProjectId.ProjectId,
    input: DeploymentInput,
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
   * Replaces one operation, or restores it with \`undefined\`.
   */
  readonly on: <Op extends Operation>(
    op: Op,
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

const words = ["happy", "brave", "calm", "eager", "fancy", "grand"];
const animals = ["otter", "llama", "guanaco", "lemur", "heron", "tapir"];

const Body = {
  createProject: Schema.Struct({ projectName: Schema.String }),
  updateProject: Schema.Struct({
    name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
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

const json = (value: unknown) => Response.json(value);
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
  const hosted = new Map<string, Hosted>();
  const deleting = new Set<string>();
  const calls: Array<Operation> = [];
  const handlers: Handlers = {};

  const visibleProject = (id: number) =>
    Effect.suspend(() => {
      const project = projects.get(id);
      if (project === undefined) {
        return notFound("ProjectNotFound");
      }
      return member(project.teamId)
        ? Effect.succeed(project)
        : notFound("TeamNotFound");
    });
  const visibleDeployment = (name: string) =>
    Effect.suspend(() => {
      const entry = hosted.get(name);
      return entry !== undefined &&
        member(projects.get(entry.deployment.projectId)?.teamId)
        ? Effect.succeed(entry)
        : notFound("DeploymentNotFound");
    });
  const hostedAt = (url: string, key: Redacted.Redacted<string>) =>
    Effect.suspend((): Effect.Effect<Hosted, Failure> => {
      const name = deploymentHost.exec(new URL(url).hostname)?.[1];
      if (name === undefined) {
        return Effect.fail(httpError(404));
      }
      if (deleting.has(name)) {
        return Effect.fail(httpError(503));
      }
      const entry = hosted.get(name);
      if (entry === undefined) {
        return Effect.fail(httpError(404));
      }
      return Array.some(
        entry.keys,
        (issued) => issued.secret === Redacted.value(key),
      )
        ? Effect.succeed(entry)
        : Effect.fail(httpError(401));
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
    const project: Project = {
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
    const deployment: Deployment = {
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
    const metadata: DeployKey = {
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

  const model: Model = {
    streamProjects: (teamId) =>
      member(teamId)
        ? Effect.sync(() =>
            Array.filter([...projects.values()], (p) => p.teamId === teamId),
          )
        : notFound("TeamNotFound"),
    getProject: visibleProject,
    createProject: (teamId, { projectName }) =>
      Effect.suspend(() => {
        if (!member(teamId)) {
          return notFound("TeamNotFound");
        }
        const project = addProject(projectName, teamId);
        return Effect.succeed({
          id: project.id,
          projectId: project.id,
          slug: project.slug,
        });
      }),
    updateProject: (id, { name }) =>
      visibleProject(id).pipe(
        Effect.map((project) => {
          const renamed =
            name === undefined || name === null
              ? project
              : { ...project, name };
          projects.set(id, renamed);
          return renamed;
        }),
      ),
    deleteProject: (id) =>
      visibleProject(id).pipe(Effect.map(() => removeProject(id))),
    listDeployments: (projectId) =>
      visibleProject(projectId).pipe(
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
      visibleDeployment(name).pipe(Effect.map((entry) => entry.deployment)),
    createDeployment: (projectId, input) =>
      visibleProject(projectId).pipe(
        Effect.flatMap(() =>
          Array.some(
            [...hosted.values()],
            (entry) =>
              entry.deployment.kind === "cloud" &&
              entry.deployment.projectId === projectId &&
              entry.deployment.reference === input.reference,
          )
            ? Effect.fail(httpError(409))
            : Effect.sync(() => addDeployment(projectId, input)),
        ),
      ),
    updateDeployment: (name, { reference }) =>
      visibleDeployment(name).pipe(
        Effect.flatMap((entry) =>
          Effect.sync(() => {
            if (
              reference !== undefined &&
              reference !== null &&
              entry.deployment.kind === "cloud"
            ) {
              entry.deployment = {
                ...entry.deployment,
                reference:
                  DeploymentReference.DeploymentReference.make(reference),
              };
            }
          }),
        ),
      ),
    deleteDeployment: (name) =>
      visibleDeployment(name).pipe(Effect.map(() => remove(name))),
    createDeployKey: (name, input) =>
      visibleDeployment(name).pipe(
        Effect.map(() => ({
          deployKey: issueKey(name, input.name, input.allowedActions).deployKey,
        })),
      ),
    listDeployKeys: (name) =>
      visibleDeployment(name).pipe(
        Effect.map((entry) => Array.map(entry.keys, (k) => k.metadata)),
      ),
    deleteDeployKey: (name, id) =>
      visibleDeployment(name).pipe(
        Effect.flatMap((entry) => {
          const index = Array.findFirstIndex(
            entry.keys,
            (issued) => issued.secret === id || issued.metadata.name === id,
          );
          if (Option.isNone(index)) {
            return notFound("DeployKeyNotFound");
          }
          entry.keys.splice(index.value, 1);
          return Effect.void;
        }),
      ),
    listEnvironmentVariables: (url, key) =>
      hostedAt(url, key).pipe(Effect.map((entry) => ({ ...entry.env }))),
    updateEnvironmentVariables: (url, key, changes) =>
      hostedAt(url, key).pipe(
        Effect.flatMap((entry) =>
          Effect.sync(() => {
            for (const [name, value] of Record.toEntries(changes)) {
              if (value === null) {
                delete entry.env[name];
              } else {
                entry.env[name] = Redacted.make(value);
              }
            }
          }),
        ),
      ),
    getCanonicalUrls: (url, key) =>
      hostedAt(url, key).pipe(
        Effect.as({
          convexCloudUrl: url,
          convexSiteUrl: String.replace(
            /\.convex\.cloud$/u,
            ".convex.site",
          )(url),
        }),
      ),
  };

  const answer = <Op extends Operation>(
    op: Op,
    authorized: Effect.Effect<void, Failure>,
    args: Effect.Effect<Parameters<Operations[Op]>, Failure>,
    encode: (value: ReturnType<Operations[Op]>) => Response,
  ) =>
    Effect.gen(function* () {
      calls.push(op);
      const decoded = yield* args;
      const run: (...args: Parameters<Operations[Op]>) => Outcome<Op> =
        model[op];
      const proceed = authorized.pipe(Effect.andThen(run(...decoded)));
      const handler: Handler<Op> | undefined = handlers[op];
      const outcome =
        handler === undefined ? proceed : handler(proceed, ...decoded);
      return yield* outcome.pipe(Effect.map(encode));
    }).pipe(
      Effect.catchTag("HttpFailure", (failure) =>
        failure.pipe(failed, Effect.succeed),
      ),
    );

  const manage = (request: Request, url: URL) => {
    const route = management.exec(url.pathname);
    if (route === null) {
      return undefined;
    }
    const [, collection, rawId, action] = route;
    const segment = decodeURIComponent(rawId);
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
            (items) => json({ items, pagination: { hasMore: false } }),
          );
        case "POST teams/create_project":
          return answer(
            "createProject",
            authorized,
            body(Body.createProject)(request).pipe(
              Effect.map((input) => [teamId, input] as const),
            ),
            json,
          );
      }
    }
    if (collection === "projects" && numeric !== undefined) {
      const id = ProjectId.ProjectId.make(numeric);
      switch (route2) {
        case "GET projects/":
          return answer(
            "getProject",
            authorized,
            Effect.succeed([id] as const),
            json,
          );
        case "PATCH projects/":
          return answer(
            "updateProject",
            authorized,
            body(Body.updateProject)(request).pipe(
              Effect.map((input) => [id, input] as const),
            ),
            json,
          );
        case "POST projects/delete":
          return answer(
            "deleteProject",
            authorized,
            Effect.succeed([id] as const),
            empty,
          );
        case "GET projects/list_deployments":
          return answer(
            "listDeployments",
            authorized,
            Effect.succeed([id] as const),
            json,
          );
        case "POST projects/create_deployment":
          return answer(
            "createDeployment",
            authorized,
            body(Body.createDeployment)(request).pipe(
              Effect.map((input) => [id, input] as const),
            ),
            json,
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
            json,
          );
        case "PATCH deployments/":
          return answer(
            "updateDeployment",
            authorized,
            body(Body.updateDeployment)(request).pipe(
              Effect.map((input) => [name, input] as const),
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
              Effect.map((input) => [name, input] as const),
            ),
            ({ deployKey }) => json({ deployKey: Redacted.value(deployKey) }),
          );
        case "GET deployments/list_deploy_keys":
          return answer(
            "listDeployKeys",
            authorized,
            Effect.succeed([name] as const),
            json,
          );
        case "POST deployments/delete_deploy_key":
          return answer(
            "deleteDeployKey",
            authorized,
            body(Body.deleteDeployKey)(request).pipe(
              Effect.map(({ id }) => [name, id] as const),
            ),
            empty,
          );
      }
    }
    return undefined;
  };

  const deploy = (request: Request, url: URL) => {
    if (url.protocol !== "https:" || !deploymentHost.test(url.hostname)) {
      return undefined;
    }
    const deployKey: Effect.Effect<
      Redacted.Redacted<string>,
      Failure
    > = Option.match(credential(request, "Convex"), {
      onNone: () => Effect.fail(httpError(403)),
      onSome: (value) => Effect.succeed(Redacted.make(value)),
    });
    switch (`${request.method} ${url.pathname}`) {
      case "GET /api/v1/list_environment_variables":
        return answer(
          "listEnvironmentVariables",
          Effect.void,
          deployKey.pipe(Effect.map((key) => [url.origin, key] as const)),
          (variables) =>
            json({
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
              ([key, { changes }]) =>
                [
                  url.origin,
                  key,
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
          deployKey.pipe(Effect.map((key) => [url.origin, key] as const)),
          json,
        );
    }
    return undefined;
  };

  const fetch = (request: Request): Effect.Effect<Response, Failure> =>
    Effect.suspend(() => {
      const url = new URL(request.url);
      const routed =
        url.origin === "https://api.convex.dev"
          ? manage(request, url)
          : deploy(request, url);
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
  const run = <A>(effect: Effect.Effect<A, never, HttpClient.HttpClient>) =>
    Effect.runSync(effect.pipe(Effect.provide(http)));

  return {
    fetch,
    config,
    layer: Layer.mergeAll(
      http,
      ConfigProvider.layer(ConfigProvider.fromUnknown(config)),
    ),
    client: {
      management: run(Redacted.make(accessToken).pipe(ManagementClient.make)),
      deployment: (url, deployKey) =>
        run(DeploymentClient.make(url, deployKey)),
    },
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
