import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

type FetchHandler = (
  ...fetchArguments: Parameters<typeof globalThis.fetch>
) => Promise<Response>;

export const mockFetch = (handleFetch: FetchHandler) =>
  Object.assign(handleFetch, { preconnect: () => undefined });

/**
 * A fetch-backed `HttpClient` that sends every request to `run` unless the
 * caller provides another `FetchHttpClient.Fetch` around an operation.
 */
export const httpClient = (handleFetch: FetchHandler) =>
  Layer.fresh(FetchHttpClient.layer).pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, mockFetch(handleFetch))),
  );

/**
 * A fetch-backed `HttpClient` that answers every request with `fetch`. When
 * `fetch` fails, the client sees `fetch` reject, as on a network failure.
 */
export const serve = <E>(
  fetch: (request: Request) => Effect.Effect<Response, E>,
) =>
  httpClient((requestInput, requestInit) =>
    Effect.runPromise(fetch(new Request(requestInput, requestInit))),
  );
