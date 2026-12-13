/**
 * Effect UI Command services that run Confect mutations and actions.
 *
 * A service defined here is an `effect/ui` `Command.Service`, so a component
 * issues it from `update` and the runtime feeds the outcome back as a message.
 * A mutation can also predict changes to loaded queries on the shared client.
 */
import type * as Ref from "@confect/core/Ref";
import type * as CodecError from "@confect/js/CodecError";
import type * as OptimisticUpdate from "@confect/js/OptimisticUpdate";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import type * as Query from "effect/ui/Query";
import * as refSchemas from "./internal/refSchemas";

/**
 * Failures a Command service can end with: an error declared by the ref or its
 * middleware, a `WebSocketClientError` for any other failure of the request,
 * `CodecError.ArgsEncodingError` when the arguments do not encode, or
 * `CodecError.ReturnsDecodingError` when the result does not decode.
 *
 * @category Errors
 */
export type Error<Ref_ extends Ref.AnyConfect> =
  | Ref.Error<Ref_>
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

type ArgsSchema<Ref_ extends Ref.AnyConfect> = Schema.Struct<
  Ref.ArgsFields<Ref_>
>;

type Args<Ref_ extends Ref.AnyConfect> = Command.ArgsOf<ArgsSchema<Ref_>>;

/**
 * The class type {@link Mutation} and {@link Action} return for a ref: a
 * {@link Service} typed by the ref's arguments, result, and {@link Error}.
 *
 * @category Utility Types
 */
export type FromRef<
  Self,
  Key extends string,
  Ref_ extends Ref.AnyConfect,
  GroupField_ extends string = never,
> = Service<Self, Key, Args<Ref_>, Ref.Returns<Ref_>, Error<Ref_>, GroupField_>;

/**
 * Argument fields of a ref that a Command's `group` may name: those whose
 * encoded form is JSON.
 *
 * @category Utility Types
 */
export type GroupField<Ref_ extends Ref.AnyConfect> = Command.GroupField<
  ArgsSchema<Ref_>
>;

/**
 * Effect UI Command options shared by {@link Mutation} and {@link Action}.
 *
 * @category Configuration
 */
export interface Options<
  Ref_ extends Ref.AnyConfect,
  GroupField_ extends string = never,
> {
  /**
   * How a new run relates to runs of the same group that are still going.
   * Defaults to `"concurrent"`.
   *
   * @category Configuration
   */
  readonly mode?: Command.Mode | undefined;
  /**
   * Argument fields whose values split runs into groups, so that `mode` applies
   * within a group. Without it, all runs of the Command in one component
   * instance are one group.
   *
   * **Gotchas**
   *
   * `make` throws if a group field cannot be encoded. Validate user input with
   * `Schema.encodeResult(ref.args)` before constructing the Command.
   *
   * @category Configuration
   */
  readonly group?: ReadonlyArray<GroupField_> | undefined;
  /**
   * Queries to invalidate when the run settles. A query defined with
   * `Query.Service` follows the server on its own, so this is for entries that
   * hold a failure and for queries from other sources.
   *
   * @category Configuration
   */
  readonly invalidates?:
    | ((args: Args<Ref_>) => ReadonlyArray<Query.Target>)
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
      ) => ReadonlyArray<Query.Write>)
    | undefined;
}

/**
 * Options for a {@link Mutation}, including optimistic changes to queries on the
 * same WebSocket client.
 *
 * @category Configuration
 */
export interface MutationOptions<
  Ref_ extends Ref.AnyConfectPublicMutation,
  GroupField_ extends string = never,
> extends Options<Ref_, GroupField_> {
  /**
   * Builds patches with a query's `patch` or `patchAll`, or a page query's
   * `patchItems`. Convex applies them when the mutation starts, replays them
   * over incoming results, and removes them on confirmation or rejection.
   *
   * **Gotchas**
   *
   * Use pure synchronous callbacks. A thrown exception or codec failure skips
   * the prediction, not the mutation. Predictions are visible to all readers on
   * this client, not only to the component that issued the Command.
   *
   * @category Configuration
   */
  readonly optimisticUpdate?:
    | ((args: Args<Ref_>) => ReadonlyArray<OptimisticUpdate.Patch>)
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
  GroupField_ extends string = never,
> extends Command.Service<
  Self,
  Key,
  Args_,
  Schema.Codec<Success, unknown>,
  false,
  Schema.Codec<Failure, unknown>,
  GroupField_
> {
  /**
   * Layer that runs the ref through the application's `WebSocketClient`.
   *
   * @category Layers
   */
  readonly layer: Layer.Layer<Self, never, WebSocketClient.WebSocketClient>;
}

const make =
  <AnyRef extends Ref.AnyConfect>(
    call: (
      client: WebSocketClient.WebSocketClient,
    ) => <Ref_ extends AnyRef>(
      ref: Ref_,
      args: Ref.Args<Ref_>,
      optimisticUpdate:
        | (() => ReadonlyArray<OptimisticUpdate.Patch>)
        | undefined,
    ) => Effect.Effect<Ref.Returns<Ref_>, Error<Ref_>>,
  ) =>
  <Self>() =>
  <
    const Key extends string,
    Ref_ extends AnyRef,
    const GroupField_ extends GroupField<Ref_> = never,
  >(
    key: Key,
    ref: Ref_,
    options?: Options<Ref_, GroupField_> & {
      readonly optimisticUpdate?:
        | ((args: Args<Ref_>) => ReadonlyArray<OptimisticUpdate.Patch>)
        | undefined;
    },
  ): FromRef<Self, Key, Ref_, GroupField_> => {
    const success: Schema.Codec<Ref.Returns<Ref_>, unknown> = ref.returns;
    const Base = Command.Service<Self>()<
      Key,
      ArgsSchema<Ref_>,
      Schema.Codec<Ref.Returns<Ref_>, unknown>,
      Schema.Codec<Error<Ref_>, unknown>,
      GroupField_
    >(key, {
      mode: options?.mode,
      group: options?.group,
      invalidates: options?.invalidates,
      writes: options?.writes,
      args: ref.args as ArgsSchema<Ref_>,
      success,
      error: refSchemas.failure(ref),
    });
    const optimisticUpdate = options?.optimisticUpdate;
    return Object.assign(Base, {
      layer: Base.toLayer(
        Effect.map(
          WebSocketClient.WebSocketClient,
          (client) => (args: Args<Ref_>) =>
            call(client)(
              ref,
              args as Ref.Args<Ref_>,
              optimisticUpdate && (() => optimisticUpdate(args)),
            ),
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
 * `key` names the Command in the message log and its service, so it must be
 * unique among the application's Commands. `Mutation` returns a class to
 * extend, with the extending class as `Self`: `class DeleteNote extends
 * Command.Mutation<DeleteNote>()(...) {}`.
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
 * import * as Command_ from "effect/ui/Command";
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
 *     optimisticUpdate: ({ noteId }) => [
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
 *   Command_.match(DeleteNote.make({ noteId }), {
 *     onSuccess: () => Message.SucceededDeleteNote(),
 *     onFailure: (error) =>
 *       Message.FailedDeleteNote({ reason: error._tag }),
 *   });
 * ```
 *
 * @category Constructors
 *
 * @see {@link Action} for Confect actions
 */
export const Mutation: <Self>() => <
  const Key extends string,
  Mutation_ extends Ref.AnyConfectPublicMutation,
  const GroupField_ extends GroupField<Mutation_> = never,
>(
  key: Key,
  ref: Mutation_,
  options?: MutationOptions<Mutation_, GroupField_>,
) => FromRef<Self, Key, Mutation_, GroupField_> =
  make<Ref.AnyConfectPublicMutation>(
    (client) => (ref, args, optimisticUpdate) =>
      client.mutation(ref, args, { optimisticUpdate }),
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
 * `key` names the Command in the message log and its service, so it must be
 * unique among the application's Commands. `Action` returns a class to extend,
 * as `class GetNumber extends Command.Action<GetNumber>()(...) {}`.
 *
 * **Gotchas**
 *
 * - Interrupting a run does not cancel work already running on the server.
 * - Defining the class reads the ref's argument, result, and error schemas, which
 *   builds them.
 *
 * @category Constructors
 *
 * @see {@link Mutation} for Confect mutations
 */
export const Action: <Self>() => <
  const Key extends string,
  Action_ extends Ref.AnyConfectPublicAction,
  const GroupField_ extends GroupField<Action_> = never,
>(
  key: Key,
  ref: Action_,
  options?: Options<Action_, GroupField_>,
) => FromRef<Self, Key, Action_, GroupField_> =
  make<Ref.AnyConfectPublicAction>(
    (client) => (ref, args) => client.action(ref, args),
  );
