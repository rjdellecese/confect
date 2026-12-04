import { AdoptPolicy } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { deepEqual } from "alchemy/Diff";
import { Stack } from "alchemy/Stack";
import { State, isActionState } from "alchemy/State";
import type { Attr, PersistedState, Props, ResourceState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { PlatformError } from "@confect/platform";
import { RecoveryUnavailable } from "../Errors.js";
import type { InvalidTarget } from "../Errors.js";

/**
 * The resource whose state a journal reads and writes.
 */
interface JournalOwner {
  readonly fullyQualifiedName: string;
  readonly instanceId: string;
  readonly type: string;
}

/**
 * Whether a resource is applying its desired state or deleting itself. A delete
 * may change Convex only while Alchemy records the resource as deleting.
 */
type JournalPhase = "apply" | "delete";

/**
 * Props and attributes that a checkpoint writes to the resource's state.
 *
 * @internal
 */
export interface Snapshot {
  readonly props: Props;
  readonly attr: Attr | undefined;
}

/**
 * Write access to a resource's current state.
 */
interface Journal {
  readonly currentStateRow: CurrentStateRow;
  readonly record: (
    snapshot: Snapshot,
  ) => Effect.Effect<void, RecoveryUnavailable>;
}

type CurrentStateRow = Extract<
  ResourceState,
  { status: "creating" | "updating" | "created" | "updated" | "deleting" }
>;

const requireCurrentStateRow = (
  persistedState: PersistedState | undefined,
  journalOwner: JournalOwner,
  journalPhase: JournalPhase,
): Result.Result<CurrentStateRow, RecoveryUnavailable> =>
  persistedState === undefined ||
  isActionState(persistedState) ||
  persistedState.fqn !== journalOwner.fullyQualifiedName ||
  persistedState.resourceType !== journalOwner.type ||
  persistedState.instanceId !== journalOwner.instanceId ||
  persistedState.status === "replacing" ||
  persistedState.status === "replaced" ||
  (journalPhase === "delete" && persistedState.status !== "deleting")
    ? Result.fail(RecoveryUnavailable.make({ reason: "not current" }))
    : Result.succeed(persistedState);

/**
 * Opens the resource's current state for checkpoints. It fails, so the caller
 * changes nothing in Convex, when the stack's state is unavailable or does not
 * hold this resource's current entry for `phase`.
 *
 * @internal
 */
export const open = Effect.fn(function* (
  journalOwner: JournalOwner,
  journalPhase: JournalPhase,
) {
  const stackService = yield* Effect.serviceOption(Stack);
  const stateService = yield* Effect.serviceOption(State);
  if (Option.isNone(stackService) || Option.isNone(stateService)) {
    return yield* RecoveryUnavailable.make({ reason: "missing services" });
  }
  const stateAddress = {
    stack: stackService.value.name,
    stage: stackService.value.stage,
    fqn: journalOwner.fullyQualifiedName,
  };
  const stateStore = yield* stateService.value;
  const readCurrentStateRow = Effect.suspend(() =>
    stateStore.get(stateAddress),
  ).pipe(
    Effect.mapError(() => RecoveryUnavailable.make({ reason: "read failed" })),
    Effect.flatMap((persistedState) =>
      Effect.fromResult(
        requireCurrentStateRow(persistedState, journalOwner, journalPhase),
      ),
    ),
  );
  const currentStateRow = yield* readCurrentStateRow;
  const recordSnapshot = Effect.fn(function* (nextSnapshot: Snapshot) {
    const rowBeforeCheckpoint = yield* readCurrentStateRow;
    const checkpointRow: ResourceState = {
      fqn: rowBeforeCheckpoint.fqn,
      logicalId: rowBeforeCheckpoint.logicalId,
      namespace: rowBeforeCheckpoint.namespace,
      instanceId: rowBeforeCheckpoint.instanceId,
      resourceType: rowBeforeCheckpoint.resourceType,
      bindings: rowBeforeCheckpoint.bindings,
      downstream: rowBeforeCheckpoint.downstream,
      providerVersion: rowBeforeCheckpoint.providerVersion,
      status: "creating",
      props: nextSnapshot.props,
      attr: nextSnapshot.attr,
    };
    if (rowBeforeCheckpoint.removalPolicy !== undefined) {
      checkpointRow.removalPolicy = rowBeforeCheckpoint.removalPolicy;
    }
    if (rowBeforeCheckpoint.adoptionBlocked !== undefined) {
      checkpointRow.adoptionBlocked = rowBeforeCheckpoint.adoptionBlocked;
    }
    yield* stateStore
      .set({ ...stateAddress, value: checkpointRow })
      .pipe(
        Effect.mapError(() =>
          RecoveryUnavailable.make({ reason: "checkpoint failed" }),
        ),
      );
    const rowAfterCheckpoint = yield* readCurrentStateRow;
    const checkpointConfirmed = Result.try(
      () =>
        deepEqual(rowAfterCheckpoint.props, nextSnapshot.props) &&
        deepEqual(rowAfterCheckpoint.attr, nextSnapshot.attr),
    );
    if (
      !Result.isSuccess(checkpointConfirmed) ||
      !checkpointConfirmed.success
    ) {
      return yield* RecoveryUnavailable.make({ reason: "checkpoint failed" });
    }
  });
  return { currentStateRow, record: recordSnapshot } satisfies Journal;
});

/**
 * How a write can fail: Convex's response, or a target that the deployment
 * client refused before sending anything.
 */
type WriteFailure = PlatformError.RequestFailure | InvalidTarget;

const isRejectedByConvex = (writeFailure: WriteFailure) =>
  Match.value(writeFailure).pipe(
    Match.tag(
      "InvalidTarget",
      "InvalidRequest",
      "BadRequest",
      "Unauthorized",
      "Forbidden",
      "NotFound",
      "Conflict",
      "TooManyRequests",
      () => true,
    ),
    Match.tag("HttpError", ({ status: httpStatus }) =>
      Array.contains([405, 410, 413, 415, 422], httpStatus),
    ),
    Match.tag(
      "RequestTimeout",
      "InternalServerError",
      "ServiceUnavailable",
      "TransportError",
      "InvalidResponse",
      () => false,
    ),
    Match.exhaustive,
  );

/**
 * Records `snapshotDuringWrite` before `writeToConvex` runs, so a lost response
 * leaves a state that says the write may have happened. When Convex rejects the
 * request, which proves nothing changed, it records `snapshotAfterRejection`
 * instead.
 *
 * @internal
 */
export const attemptWrite = Effect.fn(function* <A, E extends WriteFailure>(
  journal: Journal,
  snapshotDuringWrite: Snapshot,
  snapshotAfterRejection: Snapshot,
  writeToConvex: () => Effect.Effect<A, E>,
) {
  return yield* Effect.uninterruptibleMask((restoreInterruptibility) =>
    Effect.gen(function* () {
      yield* journal.record(snapshotDuringWrite);
      return yield* restoreInterruptibility(Effect.suspend(writeToConvex)).pipe(
        Effect.tapError((writeFailure) =>
          isRejectedByConvex(writeFailure)
            ? journal.record(snapshotAfterRejection)
            : Effect.void,
        ),
      );
    }),
  );
});

/**
 * Returns whether the stack allows this resource to take over an existing
 * Convex resource: `adopt(...)` on the resource, then an `AdoptPolicy`, then
 * the CLI's `--adopt`. A logical ID reused after a rename never adopts.
 *
 * @internal
 */
export const isAdoptionAllowed = Effect.fn(function* (
  journalOwner: JournalOwner,
) {
  const { currentStateRow } = yield* open(journalOwner, "apply");
  if (currentStateRow.adoptionBlocked === "migrated-fqn") {
    return false;
  }
  const stackService = yield* Effect.serviceOption(Stack);
  const resourceAdoptSetting = Option.isSome(stackService)
    ? stackService.value.resources[journalOwner.fullyQualifiedName]?.Adopt
    : undefined;
  if (resourceAdoptSetting !== undefined) {
    return resourceAdoptSetting;
  }
  const adoptPolicy = yield* Effect.serviceOption(AdoptPolicy);
  if (Option.isSome(adoptPolicy)) {
    return adoptPolicy.value;
  }
  const alchemyContext = yield* Effect.serviceOption(AlchemyContext);
  return Option.isSome(alchemyContext) && alchemyContext.value.adopt;
});
