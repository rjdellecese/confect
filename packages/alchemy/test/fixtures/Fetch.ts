import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

type Run = (...args: Parameters<typeof globalThis.fetch>) => Promise<Response>;

export const mockFetch = (run: Run) =>
  Object.assign(run, { preconnect: () => undefined });

/**
 * A fetch-backed `HttpClient` that sends every request to `run` unless the
 * caller provides another `FetchHttpClient.Fetch` around an operation.
 */
export const httpClient = (run: Run) =>
  Layer.fresh(FetchHttpClient.layer).pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, mockFetch(run))),
  );

/**
 * A fetch-backed `HttpClient` that answers every request with `fetch`. When
 * `fetch` fails, the client sees `fetch` reject, as on a network failure.
 */
export const serve = <E>(
  fetch: (request: Request) => Effect.Effect<Response, E>,
) =>
  httpClient((input, init) =>
    Effect.runPromise(fetch(new Request(input, init))),
  );
