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
  FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, mockFetch(run))),
  );
