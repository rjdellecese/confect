import * as CoreRef from "@confect/core/Ref";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

export interface Call {
  readonly method: "query" | "mutation" | "action" | "reactiveQuery";
  readonly name: string;
  readonly args: unknown;
}

type Outcome = Result.Result<unknown, unknown>;

export interface Service {
  readonly calls: Effect.Effect<ReadonlyArray<Call>>;
  readonly openSubscriptions: Effect.Effect<number>;
  /**
   * Delivers an encoded result, or a rejection, to every open subscription and
   * to each one opened later, as a Convex query's current value is.
   */
  readonly push: (outcome: Outcome) => Effect.Effect<void>;
  /**
   * Sets what the next one-shot calls resolve with.
   */
  readonly setNextResult: (
    outcome: Effect.Effect<Outcome>,
  ) => Effect.Effect<void>;
}

export class TestClient extends Context.Service<TestClient, Service>()(
  "@confect/ui/test/TestClient",
) {}

type Failure<Ref_ extends CoreRef.Any> =
  | CoreRef.Error<Ref_>
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

const decode = <Ref_ extends CoreRef.Any>(
  ref: Ref_,
  outcome: Outcome,
): Effect.Effect<CoreRef.Returns<Ref_>, Failure<Ref_>> =>
  Result.match(outcome, {
    onSuccess: (encoded) =>
      CoreRef.decodeReturns(ref, encoded).pipe(
        Effect.mapError((cause) =>
          CodecError.ReturnsDecodingError.make({
            functionName: CoreRef.getConvexFunctionName(ref),
            cause,
          }),
        ),
      ),
    onFailure: (rejection) =>
      Schema.is(WebSocketClient.WebSocketClientError)(rejection)
        ? Effect.fail(rejection)
        : Option.match(CoreRef.decodeErrorOption(ref, rejection), {
            onNone: () => Effect.die(rejection),
            onSome: (error) => Effect.fail(error),
          }),
  });

export const layer = Layer.effectContext(
  Effect.sync(() => {
    const calls: Array<Call> = [];
    const subscriptions = new Set<Queue.Queue<Outcome, Cause.Done>>();
    let current = Option.none<Outcome>();
    let nextResult: Effect.Effect<Outcome> = Effect.succeed(Result.succeed({}));

    const invoke = <Ref_ extends CoreRef.Any>(
      method: "query" | "mutation" | "action",
      ref: Ref_,
      args: unknown,
    ) =>
      Effect.suspend(() => {
        calls.push({ method, name: CoreRef.getConvexFunctionName(ref), args });
        return nextResult;
      }).pipe(Effect.flatMap((outcome) => decode(ref, outcome)));

    const reactiveQuery = <Query extends CoreRef.AnyPublicQuery>(
      ref: Query,
      ...rest: CoreRef.OptionalArgs<Query>
    ): Stream.Stream<CoreRef.Returns<Query>, Failure<Query>> =>
      Stream.callback<Outcome>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            calls.push({
              method: "reactiveQuery",
              name: CoreRef.getConvexFunctionName(ref),
              args: rest[0] ?? {},
            });
            subscriptions.add(queue);
            if (Option.isSome(current)) {
              Queue.offerUnsafe(queue, current.value);
            }
          }),
          () => Effect.sync(() => subscriptions.delete(queue)),
        ),
      ).pipe(Stream.mapEffect((outcome) => decode(ref, outcome)));

    const webSocketClient: WebSocketClient.WebSocketClient = {
      url: "https://test.convex.cloud",
      setAuth: () => Effect.void,
      query: (ref, ...rest) => invoke("query", ref, rest[0] ?? {}),
      mutation: (ref, ...rest) => invoke("mutation", ref, rest[0] ?? {}),
      action: (ref, ...rest) => invoke("action", ref, rest[0] ?? {}),
      reactiveQuery,
      reactiveQueryResult: (ref, ...rest) =>
        reactiveQuery(ref, ...rest).pipe(
          Stream.map(Result.succeed),
          Stream.catchCause((cause) =>
            cause.pipe(
              Cause.findErrorOption,
              Option.match({
                onNone: () => Stream.failCause(cause as Cause.Cause<never>),
                onSome: (error) => Stream.make(Result.fail(error)),
              }),
            ),
          ),
        ),
    };

    return Context.make(TestClient, {
      calls: Effect.sync(() => [...calls]),
      openSubscriptions: Effect.sync(() => subscriptions.size),
      push: (outcome) =>
        Effect.sync(() => {
          current = Option.some(outcome);
          for (const queue of subscriptions) {
            Queue.offerUnsafe(queue, outcome);
          }
        }),
      setNextResult: (outcome) =>
        Effect.sync(() => {
          nextResult = outcome;
        }),
    }).pipe(Context.add(WebSocketClient.WebSocketClient, webSocketClient));
  }),
);

/**
 * Waits real macrotasks so the fibers the query cache forked can run, along
 * with whatever those fork in turn. The test clock would not let them.
 */
export const flush = TestClock.withLive(Effect.sleep("1 millis")).pipe(
  Effect.repeat({ times: 3 }),
  Effect.asVoid,
);
