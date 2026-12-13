/**
 * Effect UI stream queries backed by reactive Confect queries.
 *
 * A service defined here is an `effect/ui` `Query.StreamService`. Effect UI's
 * query cache opens one Convex subscription for each set of arguments, shares
 * it between every component that watches it, and closes it once nothing has
 * asked for it for the query's idle time.
 */
import type * as Ref from "@confect/core/Ref";
import type * as CodecError from "@confect/js/CodecError";
import * as OptimisticUpdate from "@confect/js/OptimisticUpdate";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import * as refSchemas from "./internal/refSchemas";

/**
 * Failures a query service stores for an entry: an error declared by the ref or
 * its middleware, a `WebSocketClientError` for any other failure of the
 * subscription, `CodecError.ArgsEncodingError` when the arguments do not
 * encode, or `CodecError.ReturnsDecodingError` when a result does not decode.
 *
 * @category Errors
 */
export type Error<Query_ extends Ref.AnyConfectPublicQuery> =
  | Ref.Error<Query_>
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

/**
 * The class type {@link Service} returns for a query ref, with its arguments,
 * result, and {@link Error}.
 *
 * @category Utility Types
 */
export type FromRef<
  Self,
  Name extends string,
  Query_ extends Ref.AnyConfectPublicQuery,
> = Service<Self, Name, Ref.Args<Query_>, Ref.Returns<Query_>, Error<Query_>>;

/**
 * Controls how Effect UI retains results for a {@link Service}. Convex pushes
 * updates while the subscription is open.
 *
 * @category Configuration
 */
export interface Options {
  /**
   * How long Effect UI's query cache keeps an entry and its Convex subscription
   * after the entry was last watched or requested. Defaults to the cache's idle
   * time, which is 5 minutes unless the application changes it.
   *
   * @category Configuration
   */
  readonly idleTimeToLive?: Duration.Input | undefined;
}

/**
 * Effect UI stream query class for a Confect query ref, as returned by the
 * {@link Service} constructor. It has every static member of a
 * `Query.StreamService` from `effect/ui`, typed by the ref.
 *
 * @category Models
 */
export interface Service<
  Self,
  Name extends string,
  Args,
  Success,
  Failure,
> extends Query.StreamService<
  Self,
  Name,
  Schema.Codec<Args, unknown>,
  Schema.Codec<Success, unknown>,
  Schema.Codec<Failure, unknown>
> {
  /**
   * Layer that subscribes to the ref through the application's
   * `WebSocketClient`.
   *
   * @category Layers
   */
  readonly layer: Layer.Layer<Self, never, WebSocketClient.WebSocketClient>;
  /**
   * Describes an optimistic change to one loaded result. Return the patch from
   * a mutation's `optimisticUpdate` to apply it on the shared client.
   *
   * @category Optimistic updates
   */
  patch(
    args: Args,
    update: (value: Success) => Success,
  ): Query.Patch<Query.Query<Args, Success, Failure>> & OptimisticUpdate.Patch;
  /**
   * Describes an optimistic change to all loaded results for this ref. Return
   * the original value for argument sets that should not change.
   *
   * @category Optimistic updates
   */
  patchAll(
    update: (value: Success, args: Args) => Success,
  ): Query.Patch<Query.Query<Args, Success, Failure>> & OptimisticUpdate.Patch;
}

/**
 * Defines an Effect UI stream query for a public Confect query ref. The ref
 * supplies the argument, result, and error schemas, and the class's `layer`
 * subscribes to the query through `WebSocketClient`.
 *
 * **When to use**
 *
 * Use to read a reactive Convex query from Effect UI components, through a
 * component's `queries` or the class's own `get`, `changes`, and `patch`.
 *
 * **Details**
 *
 * Each result from the shared client replaces the entry's value, including
 * optimistic changes from pending mutations. An argument-free ref takes `{}`.
 * Use the class's `toLayer` instead of `layer` to supply results from another
 * source, such as a fake in a test.
 *
 * `name` names the query in the cache, the message log, and hydrated state, so
 * it must be unique among the application's queries. `Service` returns a class
 * to extend, as `class ListNotes extends Query.Service<ListNotes>()(...) {}`.
 *
 * **Gotchas**
 *
 * - Effect UI encodes args to build a cache key before subscribing. Invalid args
 *   can throw here instead of producing an `ArgsEncodingError`. Check user
 *   input with `Schema.encodeResult(ref.args)` first.
 * - A failure closes the subscription. Joining an already watched entry does not
 *   retry it. Call `get`, invalidate the entry, or let all watchers leave and
 *   watch it again.
 * - Defining the class reads the ref's argument, result, and error schemas, which
 *   builds them.
 *
 * **Example** (Listing notes in a component)
 *
 * ```ts
 * import * as WebSocketClient from "@confect/js/WebSocketClient";
 * import * as Query from "@confect/ui/Query";
 * import refs from "confect/_generated/refs";
 * import * as Layer from "effect/Layer";
 * import * as Schema from "effect/Schema";
 * import * as AsyncResult from "effect/reactivity/AsyncResult";
 * import * as Component from "effect/ui/Component";
 *
 * class ListNotes extends Query.Service<ListNotes>()(
 *   "notes/list",
 *   refs.public.notes_and_random.notes.list,
 * ) {}
 *
 * const NoteCount = Component.define({
 *   name: "NoteCount",
 *   model: Schema.Null,
 *   message: Schema.Never,
 *   queries: { notes: { query: ListNotes, args: () => ({}) } },
 * }).make({
 *   init: () => null,
 *   update: ($) => $.model,
 *   view: (h) =>
 *     h.el("p").children(
 *       AsyncResult.match(h.queries.notes, {
 *         onInitial: () => "Loading",
 *         onFailure: () => "Could not load notes",
 *         onSuccess: ({ value }) => `${value.length} notes`,
 *       }),
 *     ),
 * });
 *
 * // One client serves every query and command of the application.
 * export const NoteCountLive = NoteCount.pipe(
 *   Component.provide(
 *     ListNotes.layer.pipe(
 *       Layer.provide(
 *         WebSocketClient.layer("https://example.convex.cloud"),
 *       ),
 *     ),
 *   ),
 * );
 * ```
 *
 * @category Constructors
 */
export const Service =
  <Self>() =>
  <const Name extends string, Query_ extends Ref.AnyConfectPublicQuery>(
    name: Name,
    ref: Query_,
    options?: Options,
  ): FromRef<Self, Name, Query_> => {
    const success: Schema.Codec<Ref.Returns<Query_>, unknown> = ref.returns;
    const Base = Query.StreamService<Self>()(name, {
      idleTimeToLive: options?.idleTimeToLive,
      args: refSchemas.queryArgs<Ref.Args<Query_>>(ref.args),
      success,
      error: refSchemas.failure(ref),
    });
    const patch = Base.patch.bind(Base);
    const patchAll = Base.patchAll.bind(Base);
    return Object.assign(Base, {
      patch: (
        queryArgs: Ref.Args<Query_>,
        update: (value: Ref.Returns<Query_>) => Ref.Returns<Query_>,
      ) => ({
        ...patch(queryArgs, update),
        ...OptimisticUpdate.patch(ref, queryArgs, update),
      }),
      patchAll: (
        update: (
          value: Ref.Returns<Query_>,
          queryArgs: Ref.Args<Query_>,
        ) => Ref.Returns<Query_>,
      ) => ({
        ...patchAll(update),
        ...OptimisticUpdate.patchAll(ref, update),
      }),
      layer: Base.toLayer(
        Effect.map(
          WebSocketClient.WebSocketClient,
          (client) => (queryArgs: Ref.Args<Query_>) =>
            client.reactiveQuery(ref, queryArgs),
        ),
      ),
    });
  };
