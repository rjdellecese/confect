import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

/**
 * The implementation handles both response modes. The generated overloads
 * narrow the return type when a caller selects one.
 *
 * @internal
 */
export type Implementation<Api> = {
  readonly [K in keyof Api]: Api[K] extends (
    ...args: infer Args
  ) => infer Output
    ? (...args: Args) => Output
    : Api[K];
};

/**
 * @internal
 */
export const withResponse =
  <E, R>(
    httpClient: HttpClient.HttpClient.With<E, R>,
    options: {
      readonly transformClient?:
        | ((
            client: HttpClient.HttpClient.With<E, R>,
          ) => Effect.Effect<HttpClient.HttpClient.With<E, R>>)
        | undefined;
    },
  ) =>
  (config?: { readonly includeResponse?: boolean | undefined }) =>
  <A, Failure>(
    decode: (
      response: HttpClientResponse.HttpClientResponse,
    ) => Effect.Effect<A, Failure>,
  ) =>
  (request: HttpClientRequest.HttpClientRequest) => {
    const execute =
      options.transformClient === undefined
        ? httpClient.execute(request)
        : Effect.flatMap(options.transformClient(httpClient), (client) =>
            client.execute(request),
          );
    return Effect.flatMap(execute, (response) =>
      Effect.map(
        decode(response),
        (value): A | [A, HttpClientResponse.HttpClientResponse] =>
          config?.includeResponse === true ? [value, response] : value,
      ),
    );
  };
