import { DeploymentClient, ManagementClient } from "@confect/platform";
import type { ManagementApi, PlatformError } from "@confect/platform";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { cloudOrigin } from "./internal/Target.js";
import {
  PlatformClients,
  ConvexApiError,
  apiFailure,
  streamProjects,
  environment,
} from "./internal/PlatformClients.js";
import type { ConvexClientError } from "./internal/PlatformClients.js";
export {
  ConvexApiError,
  ConvexNotFound,
  ConvexConflict,
  type ConvexClientError,
} from "./internal/PlatformClients.js";

/**
 * A Convex project as the management API returns it.
 *
 * @category Models
 */
export type Project = ManagementApi.ProjectResponse;
/**
 * The management API's response to creating a project.
 *
 * @category Models
 */
export type CreatedProject = ManagementApi.PlatformCreateProjectResponse;
/**
 * A Convex deployment as the management API returns it.
 *
 * @category Models
 */
export type Deployment = ManagementApi.PlatformDeploymentResponse;
/**
 * Metadata of a deploy key as the management API lists it, without the key
 * itself.
 *
 * @category Models
 */
export type DeployKey = ManagementClient.DeployKey;
/**
 * The project name that {@link ConvexClient} sends when it creates a project.
 *
 * @category Models
 */
export type CreateProjectInput = Pick<
  ManagementApi.PlatformCreateProjectArgs,
  "projectName"
>;
/**
 * The project name that {@link ConvexClient} sends when it renames a project.
 *
 * @category Models
 */
export type UpdateProjectInput = Pick<
  ManagementApi.PlatformUpdateProjectArgs,
  "name"
>;
/**
 * The deployment settings that {@link ConvexClient} sends when it creates a
 * deployment. Unlike the management API, it requires a `reference`.
 *
 * @category Models
 */
export type CreateDeploymentInput = Pick<
  ManagementApi.PlatformCreateDeploymentArgs,
  "type" | "region" | "class"
> & { readonly reference: string };
/**
 * The deployment fields that {@link ConvexClient} can update.
 *
 * @category Models
 */
export type UpdateDeploymentInput = Pick<
  ManagementApi.PlatformUpdateDeploymentArgs,
  "reference" | "expiresAt" | "sendLogsToClient"
>;
/**
 * The name, allowed actions, and expiration of a deploy key to issue.
 *
 * @category Models
 */
export type CreateDeployKeyInput = ManagementApi.PlatformCreateDeployKeyArgs;
/**
 * A newly issued deploy key.
 *
 * @category Models
 */
export interface CreatedDeployKey {
  /**
   * The key itself, which Convex returns only once.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
}
/**
 * One environment variable write: a `name` with the `value` to set, or with
 * `null` or no `value` to delete the variable.
 *
 * @category Models
 */
export type EnvironmentVariableChange =
  DeploymentClient.UpdateEnvironmentVariablesInput["changes"][number];
/**
 * A deployment's readable environment variables by name, with each value
 * `Redacted`.
 *
 * @category Models
 */
export type EnvironmentVariables = Readonly<
  Record<string, Redacted.Redacted<string>>
>;
interface Options {
  /**
   * The access token for management operations. When omitted, the client reads
   * `CONVEX_ACCESS_TOKEN` from the current `ConfigProvider` each time a
   * management operation runs.
   *
   * @category Configuration
   */
  readonly token?: Redacted.Redacted<string>;
}

type Operation<A> = Effect.Effect<A, ConvexClientError>;

interface Service {
  /**
   * Lists every project of a team, following pagination to the end.
   *
   * @category Projects
   */
  readonly listProjects: (teamId: number) => Operation<Array<Project>>;
  /**
   * Reads a project by ID, failing with `ConvexNotFound` when it does not
   * exist.
   *
   * @category Projects
   */
  readonly getProject: (id: number) => Operation<Project>;
  /**
   * Creates a project without a deployment.
   *
   * @category Projects
   */
  readonly createProject: (
    teamId: number,
    input: CreateProjectInput,
  ) => Operation<CreatedProject>;
  /**
   * Renames a project.
   *
   * @category Projects
   */
  readonly updateProject: (
    id: number,
    input: UpdateProjectInput,
  ) => Operation<Project>;
  /**
   * Deletes a project together with its deployments.
   *
   * @category Projects
   */
  readonly deleteProject: (id: number) => Operation<void>;
  /**
   * Lists a project's deployments.
   *
   * @category Deployments
   */
  readonly listDeployments: (
    projectId: number,
  ) => Operation<ReadonlyArray<Deployment>>;
  /**
   * Reads a deployment by name, failing with `ConvexNotFound` when it does not
   * exist.
   *
   * @category Deployments
   */
  readonly getDeployment: (name: string) => Operation<Deployment>;
  /**
   * Creates a deployment with the given reference.
   *
   * @category Deployments
   */
  readonly createDeployment: (
    projectId: number,
    input: CreateDeploymentInput,
  ) => Operation<Deployment>;
  /**
   * Updates a deployment's reference, expiration, or client log setting.
   *
   * @category Deployments
   */
  readonly updateDeployment: (
    name: string,
    input: UpdateDeploymentInput,
  ) => Operation<void>;
  /**
   * Deletes a deployment and its data.
   *
   * @category Deployments
   */
  readonly deleteDeployment: (name: string) => Operation<void>;
  /**
   * Issues a deploy key for a deployment.
   *
   * @category Deploy keys
   */
  readonly createDeployKey: (
    name: string,
    input: CreateDeployKeyInput,
  ) => Operation<CreatedDeployKey>;
  /**
   * Lists the metadata of a deployment's deploy keys.
   *
   * @category Deploy keys
   */
  readonly listDeployKeys: (
    name: string,
  ) => Operation<ReadonlyArray<DeployKey>>;
  /**
   * Revokes a deploy key identified by the key itself or by its name.
   *
   * @category Deploy keys
   */
  readonly deleteDeployKey: (
    name: string,
    id: string | Redacted.Redacted<string>,
  ) => Operation<void>;
  /**
   * Reads a deployment's environment variables with a deploy key.
   *
   * @category Environment variables
   */
  readonly listEnvironmentVariables: (
    url: string,
    key: Redacted.Redacted<string>,
  ) => Operation<EnvironmentVariables>;
  /**
   * Sets and deletes environment variables of a deployment in one request.
   *
   * @category Environment variables
   */
  readonly updateEnvironmentVariables: (
    url: string,
    key: Redacted.Redacted<string>,
    changes: ReadonlyArray<EnvironmentVariableChange>,
  ) => Operation<void>;
}
/**
 * Service tag for the Convex API operations that the resource providers use.
 *
 * **When to use**
 *
 * Use to replace the providers' Convex access, for example with `Layer.mock` in
 * a test. `Convex.providers()` uses a `ConvexClient` that is already provided
 * and otherwise builds one with {@link layer}.
 *
 * **Details**
 *
 * Each operation fails with a {@link ConvexClientError}: `ConvexNotFound` for a
 * 404 response, `ConvexConflict` for a 409 response, and `ConvexApiError` for
 * anything else.
 *
 * @category Tags
 */
export class ConvexClient extends Context.Service<ConvexClient, Service>()(
  "@confect/alchemy/ConvexClient",
) {}

const credential = (
  value: Redacted.Redacted<string>,
  operation: keyof Service,
) =>
  Result.try({
    try: () => Redacted.value(value),
    catch: () => ConvexApiError.make({ operation, code: "InvalidRequest" }),
  }).pipe(
    Result.filterOrFail(
      (text) =>
        typeof text === "string" && text.length > 0 && !/\s/u.test(text),
      () => ConvexApiError.make({ operation, code: "InvalidRequest" }),
    ),
  );

/**
 * Creates a layer that provides a {@link ConvexClient} backed by the
 * `@confect/platform` clients.
 *
 * **Details**
 *
 * Management operations use `options.token` or the `CONVEX_ACCESS_TOKEN` config
 * and always call `https://api.convex.dev/v1`. Deployment operations use the
 * URL and deploy key passed to each call, so a stack that only pushes code to
 * an existing deployment needs no access token. Requests go through the
 * `FetchHttpClient.Fetch` implementation in context, and they do not follow
 * redirects.
 *
 * **Gotchas**
 *
 * A missing access token does not fail the layer. Each management operation
 * then fails with a `ConvexApiError` whose `code` is `"InvalidConfiguration"`.
 *
 * @category Layers
 *
 * @param options - An access token that takes precedence over
 *   `CONVEX_ACCESS_TOKEN`.
 *
 * @returns A layer providing {@link ConvexClient}.
 */
export const layer = (options?: Options): Layer.Layer<ConvexClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const fallbackFetch = yield* FetchHttpClient.Fetch;
      const fallbackConfig = yield* ConfigProvider.ConfigProvider;
      const construction = yield* Effect.context<never>();
      const defaults = Context.getOrUndefined(
        construction,
        FetchHttpClient.RequestInit,
      );
      const fetchForCall = Effect.contextWith((ctx: Context.Context<never>) => {
        const send =
          Context.getOrUndefined(ctx, FetchHttpClient.Fetch) ?? fallbackFetch;
        const scoped = Context.getOrUndefined(ctx, FetchHttpClient.RequestInit);
        const init = { ...defaults, ...scoped };
        return Effect.succeed((request: Request) => {
          const headers = new Headers(request.headers);
          for (const source of [defaults?.headers, scoped?.headers]) {
            new Headers(source).forEach((value, key) => {
              if (
                !request.headers.has(key) &&
                !/^(?:authorization|cookie2?|host|origin|referer|forwarded|connection|transfer-encoding|trailer|upgrade|expect|te|via)$|^(?:x-(?:http-method|method|original-url|rewrite-url|forwarded)|content-|sec-|proxy-)/iu.test(
                  key,
                )
              ) {
                headers.set(key, value);
              }
            });
          }
          const forwarded: RequestInit = { redirect: "manual" };
          if (init.cache !== undefined) {
            forwarded.cache = init.cache;
          }
          if (init.credentials !== undefined) {
            forwarded.credentials = init.credentials;
          }
          if (init.keepalive !== undefined) {
            forwarded.keepalive = init.keepalive;
          }
          if (init.mode !== undefined) {
            forwarded.mode = init.mode;
          }
          if (init.priority !== undefined) {
            forwarded.priority = init.priority;
          }
          return send(new Request(request, { headers }), forwarded);
        });
      });
      const managementClient = (operation: keyof Service) =>
        Effect.gen(function* () {
          const callContext = yield* Effect.context<never>();
          const token =
            options?.token ??
            (yield* Config.Redacted("CONVEX_ACCESS_TOKEN")
              .parse(
                Context.getOrUndefined(
                  callContext,
                  ConfigProvider.ConfigProvider,
                ) ?? fallbackConfig,
              )
              .pipe(
                Effect.mapError(() =>
                  ConvexApiError.make({
                    operation,
                    code: "InvalidConfiguration",
                  }),
                ),
              ));
          yield* Effect.fromResult(credential(token, operation));
          const fetch = yield* fetchForCall;
          return ManagementClient.make(token, {
            fetch,
            baseUrl: "https://api.convex.dev/v1",
          });
        });
      const deploymentClient = (
        operation: keyof Service,
        url: string,
        key: Redacted.Redacted<string>,
      ) =>
        Effect.gen(function* () {
          const origin = yield* Effect.fromResult(cloudOrigin(url)).pipe(
            Effect.mapError(() =>
              ConvexApiError.make({ operation, code: "InvalidRequest" }),
            ),
          );
          yield* Effect.fromResult(credential(key, operation));
          const fetch = yield* fetchForCall;
          return DeploymentClient.make(origin, key, { fetch });
        });
      const management = <A>(
        operation: keyof Service,
        perform: (
          c: ManagementClient.Service,
        ) => Effect.Effect<A, PlatformError.RequestFailure>,
      ) =>
        managementClient(operation).pipe(
          Effect.flatMap((client) =>
            perform(client).pipe(
              Effect.mapError((error) => apiFailure(operation, error)),
            ),
          ),
        );
      const client = ConvexClient.of({
        listProjects: (teamId) =>
          Stream.runCollect(
            streamProjects(managementClient("listProjects"), teamId),
          ),
        getProject: (id) => management("getProject", (c) => c.getProject(id)),
        deleteProject: (id) =>
          management("deleteProject", (c) => c.deleteProject(id)),
        listDeployments: (id) =>
          management("listDeployments", (c) => c.listDeployments(id)),
        updateProject: (id, input) =>
          management("updateProject", (c) => c.updateProject(id, input)),
        createProject: (id, input) =>
          management("createProject", (c) => c.createProject(id, input)),
        createDeployment: (id, input) =>
          management("createDeployment", (c) => c.createDeployment(id, input)),
        getDeployment: (name) =>
          management("getDeployment", (c) => c.getDeployment(name)),
        deleteDeployment: (name) =>
          management("deleteDeployment", (c) => c.deleteDeployment(name)),
        listDeployKeys: (name) =>
          management("listDeployKeys", (c) => c.listDeployKeys(name)),
        updateDeployment: (name, input) =>
          management("updateDeployment", (c) =>
            c.updateDeployment(name, input),
          ),
        createDeployKey: (name, input) =>
          management("createDeployKey", (c) => c.createDeployKey(name, input)),
        deleteDeployKey: (name, id) =>
          management("deleteDeployKey", (c) => c.deleteDeployKey(name, { id })),
        listEnvironmentVariables: (url, key) =>
          deploymentClient("listEnvironmentVariables", url, key).pipe(
            Effect.flatMap((native) => environment(native).list),
          ),
        updateEnvironmentVariables: (url, key, changes) =>
          deploymentClient("updateEnvironmentVariables", url, key).pipe(
            Effect.flatMap((native) => environment(native).update(changes)),
          ),
      });
      return Context.make(ConvexClient, client).pipe(
        Context.add(PlatformClients, {
          facade: client,
          management: managementClient,
          deployment: deploymentClient,
        }),
      );
    }),
  );
