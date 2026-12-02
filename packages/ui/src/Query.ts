/**
 * Effect UI stream queries backed by reactive Confect queries.
 *
 * A service defined here is an `effect/ui` `Query.StreamService`. Effect UI's
 * query cache opens one Convex subscription for each set of arguments, shares
 * it between every component that watches it, and closes it once nothing has
 * asked for it for the query's idle time.
 */
import type * as Ref from "@confect/core/Ref";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as UiQuery from "effect/ui/Query";
import * as refSchemas from "./internal/refSchemas";

/**
 * Failures a query service stores for an entry: an error declared by the ref or
 * its middleware, a `WebSocketClientError` for any other failure of the
 * subscription, or a `Schema.SchemaError` from encoding arguments or decoding a
 * result.
 *
 * @category Errors
 */
export type Error<Query extends Ref.AnyConfectPublicQuery> =
  | Ref.Error<Query>
  | WebSocketClient.WebSocketClientError
  | Schema.SchemaError;

/**
 * Options of the Effect UI stream query that {@link Service} defines. They are
 * the options of `Query.StreamService` from `effect/ui`, without the schemas
 * that the ref supplies.
 *
 * @category Configuration
 */
export interface Options<Query extends Ref.AnyConfectPublicQuery> {
  /**
   * How long the subscription stays open after the entry was last watched or
   * asked for. Without it the query cache's default applies, which is 5 minutes
   * unless the application configures the cache otherwise.
   *
   * @category Configuration
   */
  readonly idleTimeToLive?: Duration.Input | undefined;
  /**
   * Invalidation tags the query belongs to.
   *
   * @category Configuration
   */
  readonly tags?: ReadonlyArray<UiQuery.Tag> | undefined;
  /**
   * Saves the latest result and restores it after a reload when the application
   * provides Effect UI's query persistence layer.
   *
   * @category Configuration
   */
  readonly persist?: boolean | undefined;
  /**
   * Maps arguments to reactivity keys. Publishing a matching key closes the
   * entry's subscription, and a watched entry opens a new one.
   *
   * @category Configuration
   */
  readonly reactivityKeys?:
    | ((args: Ref.Args<Query>) => Reactivity.KeysInput)
    | undefined;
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
> extends UiQuery.StreamService<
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
 * Each result the server pushes replaces the entry's value, so every watcher
 * sees the whole current result. An argument-free ref takes `{}`. Use the
 * class's `toLayer` instead of `layer` to supply results from another source,
 * such as a fake in a test.
 *
 * **Gotchas**
 *
 * - A failure closes the subscription and stays in the entry. A later successful
 *   result on the server does not replace it until the entry is requested
 *   again, for example by a component that mounts, or is invalidated.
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
 *
 * @param name - Name of the query in the cache, the message log, and hydrated
 *   state. It must be unique among the application's queries.
 * @param ref - Public Confect query ref; plain Convex refs lack the schemas
 *   required here.
 * @param options - Idle time, tags, persistence, and reactivity keys of the
 *   stream query.
 *
 * @returns A class to extend, as `class ListNotes extends
 *   Query.Service<ListNotes>()(...) {}`.
 */
export const Service =
  <Self>() =>
  <const Name extends string, Query extends Ref.AnyConfectPublicQuery>(
    name: Name,
    ref: Query,
    options?: Options<Query>,
  ): Service<
    Self,
    Name,
    Ref.Args<Query>,
    Ref.Returns<Query>,
    Ref.Error<Query> | WebSocketClient.WebSocketClientError | Schema.SchemaError
  > => {
    const args: Schema.Codec<Ref.Args<Query>, unknown> = ref.args;
    const success: Schema.Codec<Ref.Returns<Query>, unknown> = ref.returns;
    const Base = UiQuery.StreamService<Self>()(name, {
      ...options,
      args,
      success,
      error: refSchemas.failure(ref),
    });
    return Object.assign(Base, {
      layer: Base.toLayer(
        Effect.map(
          WebSocketClient.WebSocketClient,
          (client) => (queryArgs: Ref.Args<Query>) =>
            client.reactiveQuery(ref, queryArgs),
        ),
      ),
    });
  };
