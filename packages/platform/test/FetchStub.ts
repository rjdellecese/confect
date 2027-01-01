import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

export type Fetch = (request: Request) => Promise<Response>;

/**
 * Builds a fetch-backed `HttpClient` whose every request reaches `fetch` as the
 * `Request` the runtime would send.
 */
export const make = (fetch: Fetch) =>
  FetchHttpClient.layer.pipe(
    Layer.build,
    Effect.map((context) =>
      Context.get(context, HttpClient.HttpClient).pipe(
        HttpClient.transformResponse(
          Effect.provideService(
            FetchHttpClient.Fetch,
            Object.assign(
              (input: RequestInfo | URL, init?: RequestInit) =>
                fetch(new Request(input, init)),
              { preconnect: () => {} },
            ),
          ),
        ),
      ),
    ),
  );

export const layer = (fetch: Fetch) =>
  Layer.effect(HttpClient.HttpClient, make(fetch));
