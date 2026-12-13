import { ConvexClient } from "convex/browser";
import * as Context from "effect/Context";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Ref from "@confect/core/Ref";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import type * as CodecError from "./CodecError";
import * as OptimisticUpdate from "./OptimisticUpdate";
import * as Codec from "./internal/codec";

const WebSocketClientErrorTypeId =
  "~@confect/js/WebSocketClient/WebSocketClientError";

/**
 * A WebSocket request or subscription failure that could not be decoded as one
 * of the ref's declared errors. The client preserves the original failure in
 * `cause`.
 *
 * **Details**
 *
 * `reactiveQueryResult` emits this error inside a failed `Result`; one-shot
 * requests and `reactiveQuery` fail in their error channels. Arguments that do
 * not encode and results that do not decode use `CodecError.ArgsEncodingError`
 * and `CodecError.ReturnsDecodingError` instead.
 *
 * @category Errors
 */
export class WebSocketClientError extends Schema.TaggedError<WebSocketClientError>()(
  "WebSocketClientError",
  {
    /**
     * The original failure, encoded with Effect's defect schema when
     * serialized.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a WebSocket client error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [WebSocketClientErrorTypeId] = WebSocketClientErrorTypeId;

  /**
   * Returns `true` when the value is a `WebSocketClientError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/js` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is WebSocketClientError {
    return Predicate.hasProperty(u, WebSocketClientErrorTypeId);
  }
}

const runQuery = Effect.fn("WebSocketClient.query")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const runMutation = Effect.fn("WebSocketClient.mutation")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const runAction = Effect.fn("WebSocketClient.action")(
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => effect,
);

const mapUnknownError = (cause: unknown) =>
  WebSocketClientError.make({ cause });

/**
 * Options for a mutation on the shared WebSocket client.
 *
 * @category Configuration
 */
export interface MutationOptions<Mutation extends Ref.AnyPublicMutation> {
  /**
   * Builds patches from the decoded arguments when Convex starts or replays
   * this mutation. Use pure synchronous callbacks. Every reader on the same
   * client can see the prediction, including one-shot queries.
   *
   * **Gotchas**
   *
   * If a callback throws or a codec fails, the client skips that prediction and
   * logs a warning. The mutation still runs.
   *
   * @category Configuration
   */
  readonly optimisticUpdate?:
    | ((args: Ref.Args<Mutation>) => ReadonlyArray<OptimisticUpdate.Patch>)
    | undefined;
}

const make = (
  address: string,
  options?: ConstructorParameters<typeof ConvexClient>[1],
) =>
  Effect.gen(function* () {
    const convexClient = yield* Effect.acquireRelease(
      Effect.sync(() => new ConvexClient(address, options)),
      (client) => Effect.promise(() => client.close()),
    );
    const clientContext = yield* Effect.context<never>();
    const runClientEffect = Effect.runForkWith(clientContext);
    const setAuth = <R1 = never, R2 = never>(
      fetchToken: (args: {
        /**
         * Whether Convex needs a fresh token rather than a cached token.
         *
         * @category Authentication
         */
        forceRefreshToken: boolean;
      }) => Effect.Effect<string | null | undefined, never, R1>,
      onChange?: (isAuthenticated: boolean) => Effect.Effect<void, never, R2>,
    ): Effect.Effect<void, never, R1 | R2> =>
      Effect.gen(function* () {
        const context = yield* Effect.context<R1 | R2>();
        const runPromise = Effect.runPromiseWith(context);
        const runFork = Effect.runForkWith(context);
        convexClient.setAuth(
          (args) => runPromise(Effect.suspend(() => fetchToken(args))),
          ...(onChange !== undefined
            ? [
                (isAuthenticated: boolean) => {
                  runFork(Effect.suspend(() => onChange(isAuthenticated)));
                },
              ]
            : []),
        );
      });

    const query = <Query extends Ref.AnyPublicQuery>(
      ref: Query,
      ...rest: Ref.OptionalArgs<Query>
    ): Effect.Effect<
      Ref.Returns<Query>,
      | Ref.Error<Query>
      | WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    > => {
      const args = Ref.argsOrEmpty<Query>(rest);
      return runQuery(
        Codec.run(
          ref,
          args,
          (functionReference, encodedArgs) =>
            convexClient.query(functionReference, encodedArgs),
          mapUnknownError,
        ),
      );
    };

    const mutation = <Mutation extends Ref.AnyPublicMutation>(
      ref: Mutation,
      ...rest: keyof Ref.Args<Mutation> extends never
        ? [args?: Ref.Args<Mutation>, options?: MutationOptions<Mutation>]
        : [args: Ref.Args<Mutation>, options?: MutationOptions<Mutation>]
    ): Effect.Effect<
      Ref.Returns<Mutation>,
      | Ref.Error<Mutation>
      | WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    > => {
      const args = rest[0] ?? ({} as Ref.Args<Mutation>);
      const optimisticUpdate = rest[1]?.optimisticUpdate;
      return runMutation(
        Codec.run(
          ref,
          args,
          (functionReference, encodedArgs) =>
            optimisticUpdate === undefined
              ? convexClient.mutation(functionReference, encodedArgs)
              : convexClient.mutation(functionReference, encodedArgs, {
                  optimisticUpdate: (store) => {
                    const prediction = OptimisticUpdate.apply(store, () =>
                      optimisticUpdate(args),
                    );
                    if (Result.isFailure(prediction)) {
                      runClientEffect(
                        Effect.logWarning(
                          `Skipped invalid optimistic update for ${Ref.getConvexFunctionName(ref)}`,
                        ),
                      );
                    }
                  },
                }),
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
      | WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    > => {
      const args = Ref.argsOrEmpty<Action>(rest);
      return runAction(
        Codec.run(
          ref,
          args,
          (functionReference, encodedArgs) =>
            convexClient.action(functionReference, encodedArgs),
          mapUnknownError,
        ),
      );
    };

    type ReactiveQueryError<Query extends Ref.AnyPublicQuery> =
      | Ref.Error<Query>
      | WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError;

    const reactiveQueryResult = <Query extends Ref.AnyPublicQuery>(
      ref: Query,
      ...rest: Ref.OptionalArgs<Query>
    ): Stream.Stream<
      Result.Result<Ref.Returns<Query>, ReactiveQueryError<Query>>
    > => {
      type QueryResult = Result.Result<
        Ref.Returns<Query>,
        ReactiveQueryError<Query>
      >;
      const args = Ref.argsOrEmpty<Query>(rest);
      const functionReference = Ref.getFunctionReference(ref);
      const onError = Ref.decodeErrorOrElse(ref, mapUnknownError);

      return Codec.encodeArgs(ref, args).pipe(
        Effect.match({
          onFailure: (error) =>
            pipe(error, Result.fail, Stream.succeed<QueryResult>),
          onSuccess: (encodedArgs) =>
            Stream.callback<Result.Result<unknown, ReactiveQueryError<Query>>>(
              (queue) =>
                Effect.gen(function* () {
                  const unsubscribe = convexClient.onUpdate(
                    functionReference,
                    encodedArgs,
                    (result) => {
                      Queue.offerUnsafe(queue, Result.succeed(result));
                    },
                    (error) => {
                      Queue.offerUnsafe(queue, Result.fail(onError(error)));
                    },
                  );
                  yield* Effect.addFinalizer(() =>
                    Effect.sync(() => unsubscribe()),
                  );
                }),
            ),
        }),
        Stream.unwrap,
        Stream.mapEffect((result): Effect.Effect<QueryResult> =>
          Result.match(result, {
            onFailure: (error) => Effect.succeed(Result.fail(error)),
            onSuccess: (encodedReturns) =>
              Codec.decodeReturns(ref, encodedReturns).pipe(Effect.result),
          }),
        ),
      );
    };

    const reactiveQuery = <Query extends Ref.AnyPublicQuery>(
      ref: Query,
      ...rest: Ref.OptionalArgs<Query>
    ): Stream.Stream<Ref.Returns<Query>, ReactiveQueryError<Query>> =>
      reactiveQueryResult(ref, ...rest).pipe(
        Stream.mapEffect(
          Result.match({
            onFailure: Effect.fail,
            onSuccess: Effect.succeed,
          }),
        ),
      );

    return {
      /**
       * The deployment address passed to the layer.
       *
       * @category Getters
       */
      url: address,
      /**
       * Installs an Effect-based token provider and optional
       * authentication-change callback on the shared client.
       *
       * **Details**
       *
       * Convex calls `fetchToken` when it needs a token. Honor
       * `forceRefreshToken` by bypassing a cached token, and return `null` or
       * `undefined` when no token is available. The optional `onChange`
       * receives whether Convex accepted authentication and runs in a forked
       * Effect. Running the returned Effect requires both callbacks' services
       * and captures them for later calls; it has no typed failure.
       * Installation does not wait for Convex to accept the token.
       *
       * **Gotchas**
       *
       * Neither callback may have typed failures; handle recoverable
       * token-fetch failures inside `fetchToken`. All callers using this client
       * share the registration. Provide separate client instances for
       * independent sessions.
       *
       * @category Authentication
       */
      setAuth,
      /**
       * Runs a public query once with decoded arguments, omitted only for an
       * argument-free ref; use `reactiveQuery` to observe later updates.
       *
       * **Details**
       *
       * Like a subscription, this can see optimistic results from pending
       * mutations on the same client.
       *
       * The Effect fails with the ref's typed error, `WebSocketClientError` for
       * other request failures, `CodecError.ArgsEncodingError` when the
       * arguments do not encode, or `CodecError.ReturnsDecodingError` when the
       * result does not decode.
       *
       * @category Running
       */
      query,
      /**
       * Runs a public mutation, encoding its decoded arguments and decoding its
       * result. Omit the arguments only for an argument-free ref.
       *
       * **Details**
       *
       * Pass `optimisticUpdate` in the third argument to predict changes to
       * loaded queries. Use `{}` as the second argument for an argument-free
       * mutation. Convex reconciles each prediction even when the mutation does
       * not change the query's result.
       *
       * The Effect fails with the ref's typed error, `WebSocketClientError` for
       * other request failures, `CodecError.ArgsEncodingError` when the
       * arguments do not encode, or `CodecError.ReturnsDecodingError` when the
       * result does not decode.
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
       * The Effect fails with the ref's typed error, `WebSocketClientError` for
       * other request failures, `CodecError.ArgsEncodingError` when the
       * arguments do not encode, or `CodecError.ReturnsDecodingError` when the
       * result does not decode.
       *
       * @category Running
       */
      action,
      /**
       * Subscribes to decoded updates of a public query and fails the stream on
       * the first query or codec error. Omit the arguments only for an
       * argument-free ref.
       *
       * **Details**
       *
       * The stream fails with the ref's typed error, `WebSocketClientError`,
       * `CodecError.ArgsEncodingError`, or `CodecError.ReturnsDecodingError`;
       * use `reactiveQueryResult` to keep listening after a query failure. Each
       * consumption opens its own listener and releases it when the stream ends
       * or is interrupted. Consume the stream while the client layer is in
       * scope.
       *
       * @category Subscriptions
       */
      reactiveQuery,
      /**
       * Subscribes to query updates as `Result` values so a later success can
       * follow a query or decoding failure. Omit the arguments only for an
       * argument-free ref.
       *
       * **Details**
       *
       * The stream has no typed error channel; each `Result` holds a decoded
       * value, the ref's typed error, `WebSocketClientError`,
       * `CodecError.ArgsEncodingError`, or `CodecError.ReturnsDecodingError`.
       * Each consumption owns a listener that stays open after failed updates
       * and is removed when the stream ends or is interrupted. Keep the client
       * layer in scope while consuming it.
       *
       * **Gotchas**
       *
       * An argument encoding failure emits one failed `Result` and completes
       * without subscribing.
       *
       * @category Subscriptions
       */
      reactiveQueryResult,
    };
  });

/**
 * Service tag for one-shot function calls and reactive queries over a shared
 * WebSocket connection. Provide {@link layer} to use Confect refs with
 * [ConvexClient](https://docs.convex.dev/api/classes/browser.ConvexClient).
 *
 * @category Tags
 */
export const WebSocketClient =
  // oxlint-disable-next-line effecttsgo/service-not-as-class -- Preserve the public structural Identifier and Effect requirement types; class identifiers would change those contracts.
  Context.Service<Effect.Success<ReturnType<typeof make>>>(
    "@confect/js/WebSocketClient",
  );

/**
 * Service requirement for Effects that use {@link WebSocketClient}; {@link layer}
 * supplies the client.
 *
 * @category Services
 */
export type WebSocketClient = typeof WebSocketClient.Identifier;

/**
 * Creates a layer that constructs a WebSocket client for the Convex deployment
 * at `address`, such as `https://example.convex.cloud`, when built and closes
 * it when the layer's scope ends. `options` are forwarded to Convex's
 * `ConvexClient` constructor.
 *
 * **Gotchas**
 *
 * Consume reactive query streams inside that scope. Exceptions from opening or
 * closing the connection are defects rather than `WebSocketClientError`
 * failures.
 *
 * **Example** (Reading the address of a scoped WebSocket client)
 *
 * ```ts
 * import { WebSocketClient } from "@confect/js";
 * import * as Effect from "effect/Effect";
 *
 * const deploymentUrl = Effect.gen(function* () {
 *   const client = yield* WebSocketClient.WebSocketClient;
 *   return client.url;
 * }).pipe(
 *   Effect.provide(WebSocketClient.layer("https://example.convex.cloud")),
 * );
 * ```
 *
 * @category Layers
 */
export const layer = (
  address: string,
  options?: ConstructorParameters<typeof ConvexClient>[1],
) => Layer.effect(WebSocketClient, make(address, options));
