import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";

const routes = [
  {
    operation: "getTokenDetails",
    method: "GET",
    path: /^\/v1\/token_details$/u,
  },
  {
    operation: "listProjects",
    method: "GET",
    path: /^\/v1\/teams\/\d+\/projects$/u,
  },
  {
    operation: "createProject",
    method: "POST",
    path: /^\/v1\/teams\/\d+\/create_project$/u,
  },
  { operation: "getProject", method: "GET", path: /^\/v1\/projects\/\d+$/u },
  {
    operation: "updateProject",
    method: "PATCH",
    path: /^\/v1\/projects\/\d+$/u,
  },
  {
    operation: "deleteProject",
    method: "POST",
    path: /^\/v1\/projects\/\d+\/delete$/u,
  },
  {
    operation: "listDeployments",
    method: "GET",
    path: /^\/v1\/projects\/\d+\/list_deployments$/u,
  },
  {
    operation: "getProjectDeployment",
    method: "GET",
    path: /^\/v1\/projects\/\d+\/deployment$/u,
  },
  {
    operation: "createDeployment",
    method: "POST",
    path: /^\/v1\/projects\/\d+\/create_deployment$/u,
  },
  {
    operation: "getDeployment",
    method: "GET",
    path: /^\/v1\/deployments\/[^/]+$/u,
  },
  {
    operation: "updateDeployment",
    method: "PATCH",
    path: /^\/v1\/deployments\/[^/]+$/u,
  },
  {
    operation: "deleteDeployment",
    method: "POST",
    path: /^\/v1\/deployments\/[^/]+\/delete$/u,
  },
  {
    operation: "createDeployKey",
    method: "POST",
    path: /^\/v1\/deployments\/[^/]+\/create_deploy_key$/u,
  },
  {
    operation: "listDeployKeys",
    method: "GET",
    path: /^\/v1\/deployments\/[^/]+\/list_deploy_keys$/u,
  },
  {
    operation: "deleteDeployKey",
    method: "POST",
    path: /^\/v1\/deployments\/[^/]+\/delete_deploy_key$/u,
  },
  {
    operation: "listEnvironmentVariables",
    method: "GET",
    path: /^\/api\/v1\/list_environment_variables$/u,
  },
  {
    operation: "updateEnvironmentVariables",
    method: "POST",
    path: /^\/api\/v1\/update_environment_variables$/u,
  },
  {
    operation: "getCanonicalUrls",
    method: "GET",
    path: /^\/api\/v1\/get_canonical_urls$/u,
  },
] as const;

/**
 * A Convex API operation that the providers call, named after the platform
 * client method that sends it.
 */
export type Operation = (typeof routes)[number]["operation"];

/**
 * Identifies the Convex API operation that `request` calls, or `None` for a
 * request the providers never send.
 */
export const identifyOperation = (
  request: HttpClientRequest.HttpClientRequest,
) => {
  const requestPath = new URL(request.url).pathname;
  return Array.findFirst(
    routes,
    (route) => route.method === request.method && route.path.test(requestPath),
  ).pipe(Option.map((route) => route.operation));
};

type ConvexResponse = Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError
>;

/**
 * Replaces how one operation reaches Convex. `forward` sends the request to
 * Convex and yields its real response, so a handler can let the request through
 * and then lose the response.
 */
export type Handler = (
  forward: ConvexResponse,
  request: HttpClientRequest.HttpClientRequest,
) => ConvexResponse;

/**
 * A test's connection to Convex: every request reaches the real API unless a
 * handler replaces its operation.
 */
export interface Network {
  /**
   * Wraps a client that reaches Convex so that each request goes through its
   * operation's handler.
   */
  readonly intercept: (
    httpClient: HttpClient.HttpClient,
  ) => HttpClient.HttpClient;
  /**
   * Every request's operation, in order.
   */
  readonly calls: ReadonlyArray<Operation>;
  /**
   * Replaces one operation's handler, or restores it with `undefined`.
   */
  readonly on: (operation: Operation, handler: Handler | undefined) => void;
  /**
   * Forgets the recorded calls and restores every handler, so that a network
   * shared by several tests starts each one unchanged.
   */
  readonly reset: () => void;
}

/**
 * Makes a {@link Network} whose intercepted client dies on any request outside
 * the Convex operations that the providers call.
 */
export const make = (): Network => {
  const calls: Array<Operation> = [];
  const handlers = new Map<Operation, Handler>();
  const intercept = HttpClient.transform(
    (forward: ConvexResponse, request: HttpClientRequest.HttpClientRequest) =>
      identifyOperation(request).pipe(
        Option.match({
          onNone: () =>
            Effect.die(
              `Unexpected request ${request.method} ${new URL(request.url).pathname}`,
            ),
          onSome: (operation) => {
            calls.push(operation);
            const handler = handlers.get(operation);
            return handler === undefined ? forward : handler(forward, request);
          },
        }),
      ),
  );
  return {
    intercept,
    calls,
    on: (operation, handler) => {
      if (handler === undefined) {
        handlers.delete(operation);
      } else {
        handlers.set(operation, handler);
      }
    },
    reset: () => {
      calls.length = 0;
      handlers.clear();
    },
  };
};

/**
 * Sends the request to Convex, then loses its response.
 */
export const loseResponse: Handler = (forward, request) =>
  forward.pipe(
    Effect.andThen(
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request,
            description: "The response was lost",
          }),
        }),
      ),
    ),
  );

/**
 * Answers without reaching Convex: with `status` and, when `code` is given,
 * Convex's JSON `{ code, message }` error body.
 */
export const respond =
  (status: number, code?: string): Handler =>
  (_forward, request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        code === undefined
          ? new Response(null, { status })
          : Response.json({ code, message: code }, { status }),
      ),
    );
