import type { GenericDocument } from "convex/server";
import { getDocumentSize } from "convex/values";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Pull from "effect/Pull";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as Tuple from "effect/Tuple";

/**
 * @experimental
 *
 * @internal
 */
export interface QueryStreamReadBudget {
  readonly isUnlimited: Effect.Effect<boolean>;
  readonly isStopped: Effect.Effect<boolean>;
  readonly isExhausted: Effect.Effect<boolean>;
  readonly getReadCounts: Effect.Effect<ReadCounts>;
  /**
   * Returns a stream that records reads against this budget and stops
   * requesting further batches once exhausted. Apply directly to the document
   * source before buffering, filtering, or combining its output.
   */
  readonly accountFor: (
    encodedDocuments: Stream.Stream<unknown>,
  ) => Stream.Stream<unknown>;
}

const ReadLimit = Schema.Natural.pipe(
  Schema.brand("~@confect/server/QueryStreamReadBudget/ReadLimit"),
);

/**
 * @experimental
 *
 * @internal
 */
export const Limits = Schema.Struct({
  maximumRowsRead: Schema.OptionFromOptionalKey(ReadLimit),
  maximumBytesRead: Schema.OptionFromOptionalKey(ReadLimit),
});
/**
 * @experimental
 *
 * @internal
 */
export type Limits = typeof Limits.Type;

const InvalidReadLimitErrorTypeId =
  "~@confect/server/QueryStreamReadBudget/InvalidReadLimitError";

/**
 * Defect from `QueryStream.paginate` when `maximumRowsRead` or
 * `maximumBytesRead` is not a nonnegative integer. The `cause` describes the
 * invalid option; exhausting a valid budget is a separate condition.
 *
 * @category Errors
 *
 * @experimental
 */
export class InvalidReadLimitError extends Schema.TaggedError<InvalidReadLimitError>()(
  "InvalidReadLimitError",
  {
    /**
     * SchemaError describing the invalid limit options.
     *
     * @category Getters
     */
    cause: Schema.declare<Schema.SchemaError>(Schema.isSchemaError),
  },
) {
  /**
   * Marks this value as an invalid read limit error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidReadLimitErrorTypeId] = InvalidReadLimitErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidReadLimitError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidReadLimitError {
    return Predicate.hasProperty(u, InvalidReadLimitErrorTypeId);
  }

  /**
   * Returns a message describing the invalid read limit.
   *
   * @category Getters
   */
  override get message(): string {
    return `Invalid read limits: ${this.cause.message}`;
  }
}

/**
 * @experimental
 *
 * @internal
 */
export interface ReadCounts {
  readonly rowsRead: number;
  readonly bytesRead: number;
}

type State = Data.TaggedEnum<{
  Active: ReadCounts;
  Stopped: ReadCounts;
}>;

const State = Data.taggedEnum<State>();

/**
 * @experimental
 *
 * @internal
 */
export const QueryStreamReadBudget =
  // oxlint-disable-next-line effecttsgo/service-not-as-class -- Preserve the public structural Identifier and Effect requirement types; class identifiers would change those contracts.
  Context.Service<QueryStreamReadBudget>(
    "@confect/server/QueryStreamReadBudget",
  );

const isExhausted = (state: State, limits: Limits): boolean =>
  State.$match(state, {
    Stopped: () => true,
    Active: ({ rowsRead, bytesRead }) =>
      Option.exists(limits.maximumRowsRead, (limit) => rowsRead >= limit) ||
      Option.exists(limits.maximumBytesRead, (limit) => bytesRead >= limit),
  });

const readCounts = ({ rowsRead, bytesRead }: ReadCounts): ReadCounts => ({
  rowsRead,
  bytesRead,
});

const record = (
  counts: ReadCounts,
  documents: Array.NonEmptyReadonlyArray<unknown>,
): ReadCounts => ({
  rowsRead: counts.rowsRead + documents.length,
  bytesRead: Array.reduce(
    documents,
    counts.bytesRead,
    (bytes, document) => bytes + getDocumentSize(document as GenericDocument),
  ),
});

/**
 * @experimental
 *
 * @internal
 */
export const make = Effect.fnUntraced(function* (
  limits: Limits,
): Effect.fn.Return<QueryStreamReadBudget> {
  const unlimited =
    Option.isNone(limits.maximumRowsRead) &&
    Option.isNone(limits.maximumBytesRead);
  const stateRef = yield* SynchronizedRef.make<State>(
    State.Active({ rowsRead: 0, bytesRead: 0 }),
  );
  const accountForPull: (
    pull: Pull.Pull<Array.NonEmptyReadonlyArray<unknown>>,
  ) => Pull.Pull<Array.NonEmptyReadonlyArray<unknown>> = unlimited
    ? (pull) =>
        Effect.uninterruptibleMask((restore) =>
          restore(pull).pipe(
            Effect.tap((documents) =>
              SynchronizedRef.update(stateRef, (state) =>
                State.Active(record(state, documents)),
              ),
            ),
          ),
        )
    : (pull) =>
        SynchronizedRef.modifyEffect(stateRef, (state) =>
          Effect.gen(function* () {
            if (isExhausted(state, limits)) {
              return Tuple.make(
                Option.none(),
                State.Stopped(readCounts(state)),
              );
            }
            const documents = yield* pull;
            return Tuple.make(
              Option.some(documents),
              State.Active(record(state, documents)),
            );
          }),
        ).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Cause.done(),
              onSome: Effect.succeed,
            }),
          ),
        );
  return QueryStreamReadBudget.of({
    isUnlimited: Effect.succeed(unlimited),
    isStopped: stateRef.pipe(
      SynchronizedRef.get,
      Effect.map(State.$is("Stopped")),
    ),
    isExhausted: stateRef.pipe(
      SynchronizedRef.get,
      Effect.map((state) => isExhausted(state, limits)),
    ),
    getReadCounts: stateRef.pipe(SynchronizedRef.get, Effect.map(readCounts)),
    accountFor: (encodedDocuments) =>
      Stream.transformPull(encodedDocuments, (pull) =>
        pull.pipe(accountForPull, Effect.succeed),
      ).pipe(Stream.scoped),
  });
});
