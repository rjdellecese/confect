import * as Ref from "@confect/core/Ref";
import * as HttpClient from "@confect/js/HttpClient";
import type * as Convex from "@alchemy.run/convex";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import { convexToJson, jsonToConvex, type Value } from "convex/values";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

interface Rejection {
  readonly _tag: "ConvexFunctionError";
  readonly data?: unknown;
}

const call = <Ref_ extends Ref.Any, E extends { readonly _tag: string }>(
  ref: Ref_,
  args: Ref.Args<Ref_>,
  send: (
    path: string,
    args: Record<string, unknown>,
  ) => Effect.Effect<unknown, E, RuntimeContext>,
): Effect.Effect<
  Ref.Returns<Ref_>,
  Ref.Error<Ref_> | E | Schema.SchemaError,
  RuntimeContext
> =>
  Effect.gen(function* () {
    const encoded = yield* Ref.encodeArgs(ref, args);
    const json = yield* send(
      Ref.getConvexFunctionName(ref),
      convexToJson(encoded as Value) as Record<string, unknown>,
    ).pipe(
      Effect.catch((error): Effect.Effect<never, Ref.Error<Ref_> | E> => {
        const rejection = error as unknown as Rejection;
        if (
          rejection._tag !== "ConvexFunctionError" ||
          rejection.data === undefined ||
          rejection.data === null
        ) {
          return Effect.fail(error);
        }
        return Ref.decodeError(ref, jsonToConvex(rejection.data as never)).pipe(
          Effect.orElseSucceed(() => Option.none<Ref.Error<Ref_>>()),
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(error),
              onSome: (typed) => Effect.fail(typed),
            }),
          ),
        );
      }),
    );
    return yield* Ref.decodeReturns(ref, jsonToConvex(json as never));
  });

/**
 * Calls a Confect query ref through Alchemy's `Convex.RunQuery` client.
 */
export const query =
  (run: Convex.RunQueryClient) =>
  <Query extends Ref.AnyPublicQuery>(
    ref: Query,
    ...rest: Ref.OptionalArgs<Query>
  ) =>
    call(ref, Ref.argsOrEmpty<Query>(rest), (path, args) => run(path, args));

/**
 * Calls a Confect mutation ref through Alchemy's `Convex.RunMutation` client.
 */
export const mutation =
  (run: Convex.RunMutationClient) =>
  <Mutation extends Ref.AnyPublicMutation>(
    ref: Mutation,
    ...rest: Ref.OptionalArgs<Mutation>
  ) =>
    call(ref, Ref.argsOrEmpty<Mutation>(rest), (path, args) => run(path, args));

/**
 * Calls a Confect action ref through Alchemy's `Convex.RunAction` client.
 */
export const action =
  (run: Convex.RunActionClient) =>
  <Action extends Ref.AnyPublicAction>(
    ref: Action,
    ...rest: Ref.OptionalArgs<Action>
  ) =>
    call(ref, Ref.argsOrEmpty<Action>(rest), (path, args) => run(path, args));

/**
 * Builds Confect's own HTTP client from Alchemy's `Convex.Connect` binding, so
 * Alchemy supplies only the deployment URL and Confect does the calling.
 */
export const httpClient = (connect: Convex.ConnectClient) =>
  Effect.gen(function* () {
    const url = yield* connect.url;
    return yield* HttpClient.HttpClient.pipe(
      Effect.provide(HttpClient.layer(url)),
    );
  });
