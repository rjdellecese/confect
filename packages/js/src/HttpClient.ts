import * as Ref from "@confect/core/Ref";
import { ConvexHttpClient } from "convex/browser";
import type { HttpMutationOptions } from "convex/browser";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import type * as CodecError from "./CodecError";
import * as Codec from "./internal/codec";

const HttpClientErrorTypeId = "~@confect/js/HttpClient/HttpClientError";

/**
 * An HTTP request failure that could not be decoded as one of the ref's
 * declared errors. Handle it with `Effect.catchTag("HttpClientError", ...)` and
 * inspect `cause` for the original rejection.
 *
 * **Details**
 *
 * A matching declared error appears directly in the Effect's error channel.
 * Arguments that do not encode and results that do not decode use
 * `CodecError.ArgsEncodingError` and `CodecError.ReturnsDecodingError`
 * instead.
 *
 * @category Errors
 */
export class HttpClientError extends Schema.TaggedError<HttpClientError>()(
  "HttpClientError",
  {
    /**
     * The original rejected value, including undeclared Convex errors.
     *
     * @category Errors
     */
    cause: Schema.Unknown,
  },
) {
  /**
   * Marks this value as an HTTP client error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [HttpClientErrorTypeId] = HttpClientErrorTypeId;

  /**
   * Returns `true` when the value is an `HttpClientError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/js` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is HttpClientError {
    return Predicate.hasProperty(u, HttpClientErrorTypeId);
  }
}

const runQuery = Effect.fn("HttpClient.query")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const runMutation = Effect.fn("HttpClient.mutation")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const runAction = Effect.fn("HttpClient.action")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const mapUnknownError = (cause: unknown) => HttpClientError.make({ cause });

const make = (
  address: string,
  options?: ConstructorParameters<typeof ConvexHttpClient>[1],
) => {
  const client = new ConvexHttpClient(address, options);
  const setAuth = (token: string) =>
    Effect.sync(() => {
      client.setAuth(token);
    });

  const clearAuth = Effect.sync(() => {
    client.clearAuth();
  });

  const query = <Query extends Ref.AnyPublicQuery>(
    ref: Query,
    ...rest: Ref.OptionalArgs<Query>
  ): Effect.Effect<
    Ref.Returns<Query>,
    | Ref.Error<Query>
    | HttpClientError
    | CodecError.ArgsEncodingError
    | CodecError.ReturnsDecodingError
  > => {
    const args = Ref.argsOrEmpty<Query>(rest);
    return runQuery(
      Codec.run(
        ref,
        args,
        (functionReference, encodedArgs) =>
          client.query(functionReference, encodedArgs),
        mapUnknownError,
      ),
    );
  };

  const mutation = <Mutation extends Ref.AnyPublicMutation>(
    ref: Mutation,
    ...rest: [...Ref.OptionalArgs<Mutation>, options?: HttpMutationOptions]
  ): Effect.Effect<
    Ref.Returns<Mutation>,
    | Ref.Error<Mutation>
    | HttpClientError
    | CodecError.ArgsEncodingError
    | CodecError.ReturnsDecodingError
  > => {
    const args = Ref.argsOrEmpty<Mutation>(rest);
    const mutationOptions: HttpMutationOptions = rest[1] ?? {
      skipQueue: false,
    };
    return runMutation(
      Codec.run(
        ref,
        args,
        (functionReference, encodedArgs) =>
          client.mutation(functionReference, encodedArgs, mutationOptions),
        mapUnknownError,
      ),
    );
  };

  const action = <Action extends Ref.AnyPublicAction>(
    ref: Action,
    ...rest: Ref.OptionalArgs<Action>
  ): Effect.Effect<
    Ref.Returns<Action>,
    | Ref.Error<Action>
    | HttpClientError
    | CodecError.ArgsEncodingError
    | CodecError.ReturnsDecodingError
  > => {
    const args = Ref.argsOrEmpty<Action>(rest);
    return runAction(
      Codec.run(
        ref,
        args,
        (functionReference, encodedArgs) =>
          client.action(functionReference, encodedArgs),
        mapUnknownError,
      ),
    );
  };

  return {
    /**
     * The deployment URL used by the underlying Convex HTTP client.
     *
     * @category Getters
     */
    url: client.url,
    /**
     * Sets `token` as the JWT for subsequent requests when the returned Effect
     * runs. The Effect only updates the client locally and has no typed
     * failure.
     *
     * **Gotchas**
     *
     * All callers using this client share the token. Provide separate client
     * instances for independent sessions.
     *
     * @category Authentication
     */
    setAuth,
    /**
     * Effect that clears the client's shared token so subsequent requests are
     * unauthenticated. It has no typed failure.
     *
     * **Gotchas**
     *
     * Yield the Effect itself (`yield* client.clearAuth`); this property is not
     * a method.
     *
     * @category Authentication
     */
    clearAuth,
    /**
     * Runs a public query `ref`, usually from generated `refs`, once, encoding
     * its decoded arguments and decoding its result. Omit the arguments only
     * for an argument-free ref.
     *
     * **Details**
     *
     * The Effect fails with the ref's typed error, `HttpClientError` for other
     * request failures, `CodecError.ArgsEncodingError` when the arguments do
     * not encode, or `CodecError.ReturnsDecodingError` when the result does not
     * decode.
     *
     * @category Running
     */
    query,
    /**
     * Runs a public mutation with decoded arguments and queues it behind
     * earlier mutations on the same HTTP client by default.
     *
     * **Details**
     *
     * The decoded arguments may be followed by optional Convex
     * `HttpMutationOptions`. The Effect fails with the ref's typed error,
     * `HttpClientError` for other request failures,
     * `CodecError.ArgsEncodingError` when the arguments do not encode, or
     * `CodecError.ReturnsDecodingError` when the result does not decode.
     *
     * **Gotchas**
     *
     * To bypass the queue for one call, pass `{ skipQueue: true }` after the
     * arguments. For an argument-free mutation, pass `{}` or `undefined` before
     * the options.
     *
     * @category Running
     */
    mutation,
    /**
     * Runs a public action, encoding its decoded arguments and decoding its
     * result. Omit the arguments only for an argument-free ref.
     *
     * **Details**
     *
     * The Effect fails with the ref's typed error, `HttpClientError` for other
     * request failures, `CodecError.ArgsEncodingError` when the arguments do
     * not encode, or `CodecError.ReturnsDecodingError` when the result does not
     * decode.
     *
     * @category Running
     */
    action,
  };
};

/**
 * Service tag for one-shot queries, mutations, and actions over HTTP. Provide
 * {@link layer} to use Confect refs with
 * [ConvexHttpClient](https://docs.convex.dev/api/classes/browser.ConvexHttpClient)
 * in a runtime that supports `fetch`.
 *
 * @category Tags
 */
export const HttpClient =
  // oxlint-disable-next-line effecttsgo/service-not-as-class -- Preserve the public structural Identifier and Effect requirement types; class identifiers would change those contracts.
  Context.Service<ReturnType<typeof make>>("@confect/js/HttpClient");

/**
 * Service requirement for Effects that use {@link HttpClient}; {@link layer}
 * supplies the client.
 *
 * @category Services
 */
export type HttpClient = typeof HttpClient.Identifier;

/**
 * Creates a layer that provides an HTTP client for the Convex deployment at
 * `address`, such as `https://example.convex.cloud`, with its own
 * authentication state and mutation queue.
 *
 * **Details**
 *
 * Building the layer constructs the client, forwarding `options` to Convex's
 * `ConvexHttpClient` constructor; declaring the layer makes no request and
 * opens no WebSocket connection. The layer registers no connection finalizer.
 *
 * **Gotchas**
 *
 * A constructor exception is a defect, not an `HttpClientError`.
 *
 * **Example** (Providing an HTTP client to read its deployment URL)
 *
 * ```ts
 * import { HttpClient } from "@confect/js";
 * import * as Effect from "effect/Effect";
 *
 * const deploymentUrl = Effect.gen(function* () {
 *   const client = yield* HttpClient.HttpClient;
 *   return client.url;
 * }).pipe(
 *   Effect.provide(HttpClient.layer("https://example.convex.cloud")),
 * );
 * ```
 *
 * @category Layers
 */
export const layer = (
  address: string,
  options?: ConstructorParameters<typeof ConvexHttpClient>[1],
) => Layer.sync(HttpClient, () => make(address, options));
