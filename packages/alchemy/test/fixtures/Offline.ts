import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";

/**
 * A connection for a test whose stack must stop before it reaches Convex: its
 * client records each request and then dies instead of sending it.
 */
export interface Offline {
  /**
   * An `HttpClient` that never sends a request. Pass it to `stackFixture` as
   * `httpClient`.
   */
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
  /**
   * Every request the client refused to send, in order.
   */
  readonly requests: ReadonlyArray<HttpClientRequest.HttpClientRequest>;
}

/**
 * Makes an {@link Offline} connection.
 */
export const make = (): Offline => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  return {
    layer: Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => requests.push(request)).pipe(
          Effect.andThen(
            Effect.die(
              `Unexpected request ${request.method} ${new URL(request.url).pathname}`,
            ),
          ),
        ),
      ),
    ),
    requests,
  };
};
