/**
 * Effect UI Command services that run Confect mutations and actions.
 *
 * A service defined here is an `effect/ui` `Command.Service`, so a component
 * issues it from `update` and the runtime feeds the outcome back as a message.
 * Its options declare what the run does to the query cache, such as an
 * optimistic patch of a query defined with `Query.Service`.
 */
import type * as Ref from "@confect/core/Ref";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as UiCommand from "effect/ui/Command";
import type * as UiQuery from "effect/ui/Query";
import * as refSchemas from "./internal/refSchemas";

/**
 * Failures a Command service can end with: an error declared by the ref or its
 * middleware, a `WebSocketClientError` for any other failure of the request, or
 * a `Schema.SchemaError` from encoding arguments or decoding the result.
 *
 * @category Errors
 */
export type Error<Ref_ extends Ref.AnyConfect> =
  | Ref.Error<Ref_>
  | WebSocketClient.WebSocketClientError
  | Schema.SchemaError;

type ArgsSchema<Ref_ extends Ref.AnyConfect> = Schema.Struct<
  Ref.ArgsFields<Ref_>
>;

type Args<Ref_ extends Ref.AnyConfect> = UiCommand.ArgsOf<ArgsSchema<Ref_>>;

type ServiceOf<
  Self,
  Key extends string,
  Ref_ extends Ref.AnyConfect,
  G extends string,
> = Service<
  Self,
  Key,
  Args<Ref_>,
  Ref.Returns<Ref_>,
  Ref.Error<Ref_> | WebSocketClient.WebSocketClientError | Schema.SchemaError,
  G
>;

/**
 * Argument fields of a ref that a Command's `group` may name: those whose
 * encoded form is JSON.
 *
 * @category Utility Types
 */
export type GroupField<Ref_ extends Ref.AnyConfect> = UiCommand.GroupField<
  ArgsSchema<Ref_>
>;

/**
 * Options of the Effect UI Command that {@link Mutation} and {@link Action}
 * define. They are the options of `Command.Service` from `effect/ui`, without
 * the schemas that the ref supplies.
 *
 * @category Configuration
 */
export interface Options<
  Ref_ extends Ref.AnyConfect,
  G extends string = never,
> {
  /**
   * How a new run relates to runs of the same group that are still going.
   * Defaults to `"concurrent"`.
   *
   * @category Configuration
   */
  readonly mode?: UiCommand.Mode | undefined;
  /**
   * Argument fields whose values split runs into groups, so that `mode` applies
   * within a group. Without it, all runs of the Command in one component
   * instance are one group.
   *
   * @category Configuration
   */
  readonly group?: ReadonlyArray<G> | undefined;
  /**
   * Queries to invalidate when the run succeeds. A query defined with
   * `Query.Service` follows the server on its own, so this is for entries that
   * hold a failure and for queries from other sources.
   *
   * @category Configuration
   */
  readonly invalidates?:
    | ((args: Args<Ref_>) => ReadonlyArray<UiQuery.Target>)
    | undefined;
  /**
   * Patches shown over query entries from the moment the Command is issued. A
   * failed run drops them, and after a successful run the query's next result
   * replaces them.
   *
   * @category Configuration
   */
  readonly optimistic?:
    | ((args: Args<Ref_>) => ReadonlyArray<UiQuery.Patch>)
    | undefined;
  /**
   * Values to write into query entries from the run's decoded result.
   *
   * @category Configuration
   */
  readonly writes?:
    | ((
        success: Ref.Returns<Ref_>,
        args: Args<Ref_>,
      ) => ReadonlyArray<UiQuery.Write>)
    | undefined;
}

/**
 * Effect UI Command service class for a Confect mutation or action ref, as
 * returned by the {@link Mutation} and {@link Action} constructors. It has every
 * static member of a `Command.Service` from `effect/ui`, typed by the ref.
 *
 * @category Models
 */
export interface Service<
  Self,
  Key extends string,
  Args_,
  Success,
  Failure,
  G extends string = never,
> extends UiCommand.Service<
  Self,
  Key,
  Args_,
  Schema.Codec<Success, unknown>,
  false,
  Schema.Codec<Failure, unknown>,
  G
> {
  /**
   * Layer that runs the ref through the application's `WebSocketClient`.
   *
   * @category Layers
   */
  readonly layer: Layer.Layer<Self, never, WebSocketClient.WebSocketClient>;
}

const make =
  <Kind extends Ref.AnyConfect>(
    call: (
      client: WebSocketClient.WebSocketClient,
    ) => <Ref_ extends Kind>(
      ref: Ref_,
      args: Ref.Args<Ref_>,
    ) => Effect.Effect<Ref.Returns<Ref_>, Error<Ref_>>,
  ) =>
  <Self>() =>
  <
    const Key extends string,
    Ref_ extends Kind,
    const G extends GroupField<Ref_> = never,
  >(
    key: Key,
    ref: Ref_,
    options?: Options<Ref_, G>,
  ): ServiceOf<Self, Key, Ref_, G> => {
    const success: Schema.Codec<Ref.Returns<Ref_>, unknown> = ref.returns;
    const Base = UiCommand.Service<Self>()<
      Key,
      ArgsSchema<Ref_>,
      Schema.Codec<Ref.Returns<Ref_>, unknown>,
      Schema.Codec<Error<Ref_>, unknown>,
      G
    >(key, {
      ...options,
      args: ref.args as ArgsSchema<Ref_>,
      success,
      error: refSchemas.failure(ref),
    });
    return Object.assign(Base, {
      layer: Base.toLayer(
        Effect.map(
          WebSocketClient.WebSocketClient,
          (client) => (args: Args<Ref_>) =>
            call(client)(ref, args as Ref.Args<Ref_>),
        ),
      ),
    });
  };

/**
 * Defines an Effect UI Command service that runs a public Confect mutation. The
 * ref supplies the argument, result, and error schemas, and the class's `layer`
 * runs the mutation through `WebSocketClient`.
 *
 * **Details**
 *
 * Every run can fail, so `make` returns a Command that `$.run` rejects until
 * `Command.match` from `effect/ui` maps its result and its failure to the
 * component's messages. Use the class's `toLayer` instead of `layer` to supply
 * outcomes from another source, such as a fake in a test.
 *
 * **Gotchas**
 *
 * - Interrupting a run does not undo a mutation already sent to the server.
 * - Defining the class reads the ref's argument, result, and error schemas, which
 *   builds them.
 *
 * **Example** (Deleting a note with an optimistic patch)
 *
 * ```ts
 * import * as Command from "@confect/ui/Command";
 * import * as Query from "@confect/ui/Query";
 * import type { Id } from "confect/_generated/id";
 * import refs from "confect/_generated/refs";
 * import * as Schema from "effect/Schema";
 * import * as UiCommand from "effect/ui/Command";
 * import * as UiSchema from "effect/ui/UiSchema";
 *
 * class ListNotes extends Query.Service<ListNotes>()(
 *   "notes/list",
 *   refs.public.notes_and_random.notes.list,
 * ) {}
 *
 * class DeleteNote extends Command.Mutation<DeleteNote>()(
 *   "notes/delete",
 *   refs.public.notes_and_random.notes.delete_,
 *   {
 *     // The note leaves the list at once, and returns if the run fails.
 *     optimistic: ({ noteId }) => [
 *       ListNotes.patch({}, (notes) =>
 *         notes.filter((note) => note._id !== noteId),
 *       ),
 *     ],
 *   },
 * ) {}
 *
 * const Message = UiSchema.TaggedEnum({
 *   SucceededDeleteNote: {},
 *   FailedDeleteNote: { reason: Schema.String },
 * });
 *
 * // In `update`: `$.run(deleteNote(noteId))`.
 * export const deleteNote = (noteId: Id<"notes">) =>
 *   UiCommand.match(DeleteNote.make({ noteId }), {
 *     onSuccess: () => Message.SucceededDeleteNote(),
 *     onFailure: (error) =>
 *       Message.FailedDeleteNote({ reason: error._tag }),
 *   });
 * ```
 *
 * @category Constructors
 *
 * @param key - Name of the Command in the message log and of its service. It
 *   must be unique among the application's Commands.
 * @param ref - Public Confect mutation ref; plain Convex refs lack the schemas
 *   required here.
 * @param options - Run mode and grouping, and what a run does to the query
 *   cache.
 *
 * @returns A class to extend, as `class DeleteNote extends
 *   Command.Mutation<DeleteNote>()(...) {}`.
 *
 * @see {@link Action} for Confect actions
 */
export const Mutation: <Self>() => <
  const Key extends string,
  Mutation_ extends Ref.AnyConfectPublicMutation,
  const G extends GroupField<Mutation_> = never,
>(
  key: Key,
  ref: Mutation_,
  options?: Options<Mutation_, G>,
) => ServiceOf<Self, Key, Mutation_, G> = make<Ref.AnyConfectPublicMutation>(
  (client) => (ref, args) => client.mutation(ref, args),
);

/**
 * Defines an Effect UI Command service that runs a public Confect action. The
 * ref supplies the argument, result, and error schemas, and the class's `layer`
 * runs the action through `WebSocketClient`.
 *
 * **Details**
 *
 * Every run can fail, so `make` returns a Command that `$.run` rejects until
 * `Command.match` from `effect/ui` maps its result and its failure to the
 * component's messages. Use the class's `toLayer` instead of `layer` to supply
 * outcomes from another source, such as a fake in a test.
 *
 * **Gotchas**
 *
 * - Interrupting a run does not cancel work already running on the server.
 * - Defining the class reads the ref's argument, result, and error schemas, which
 *   builds them.
 *
 * @category Constructors
 *
 * @param key - Name of the Command in the message log and of its service. It
 *   must be unique among the application's Commands.
 * @param ref - Public Confect action ref; plain Convex refs lack the schemas
 *   required here.
 * @param options - Run mode and grouping, and what a run does to the query
 *   cache.
 *
 * @returns A class to extend, as `class GetNumber extends
 *   Command.Action<GetNumber>()(...) {}`.
 *
 * @see {@link Mutation} for Confect mutations
 */
export const Action: <Self>() => <
  const Key extends string,
  Action_ extends Ref.AnyConfectPublicAction,
  const G extends GroupField<Action_> = never,
>(
  key: Key,
  ref: Action_,
  options?: Options<Action_, G>,
) => ServiceOf<Self, Key, Action_, G> = make<Ref.AnyConfectPublicAction>(
  (client) => (ref, args) => client.action(ref, args),
);
