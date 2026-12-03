import { AdoptPolicy } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { deepEqual } from "alchemy/Diff";
import { Stack } from "alchemy/Stack";
import { State, isActionState } from "alchemy/State";
import type { Attr, PersistedState, Props, ResourceState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import type { PlatformError } from "@confect/platform";
import { RecoveryUnavailable } from "../Errors.js";
import type { InvalidTarget } from "../Errors.js";

/**
 * The resource whose state a journal reads and writes.
 *
 * @internal
 */
export interface Owner {
  readonly fqn: string;
  readonly instanceId: string;
  readonly type: string;
}

/**
 * Whether a resource is applying its desired state or deleting itself. A delete
 * may change Convex only while Alchemy records the resource as deleting.
 *
 * @internal
 */
export type Phase = "apply" | "delete";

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
 * What a resource's state says about a create that may not have finished, as
 * `read` sees it when the resource has no attributes yet.
 *
 * - `Unrecorded`: no state exists, so Alchemy is asking whether a resource exists
 *   to adopt.
 * - `Pending`: a create that wrote nothing to Convex, or whose request Convex
 *   rejected.
 * - `Issuing`: a deploy key request whose response was lost, so Convex may have
 *   issued a key whose secret was never saved.
 *
 * @internal
 */
export type Entry = Data.TaggedEnum<{
  Unrecorded: Record<never, never>;
  Pending: Record<never, never>;
  Issuing: Record<never, never>;
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Entry}.
 *
 * @internal
 */
export const Entry = Data.taggedEnum<Entry>();

/**
 * Write access to a resource's current state.
 *
 * @internal
 */
export interface Journal {
  readonly row: Row;
  readonly record: (
    snapshot: Snapshot,
  ) => Effect.Effect<void, RecoveryUnavailable>;
}

type Row = Extract<
  ResourceState,
  { status: "creating" | "updating" | "created" | "updated" | "deleting" }
>;

const issuingKey = "~confect/issuing";

const currentRow = (
  row: PersistedState | undefined,
  owner: Owner,
  phase: Phase,
): Result.Result<Row, RecoveryUnavailable> =>
  row === undefined ||
  isActionState(row) ||
  row.fqn !== owner.fqn ||
  row.resourceType !== owner.type ||
  row.instanceId !== owner.instanceId ||
  row.status === "replacing" ||
  row.status === "replaced" ||
  (phase === "delete" && row.status !== "deleting")
    ? Result.fail(RecoveryUnavailable.make({ reason: "not current" }))
    : Result.succeed(row);

/**
 * Opens the resource's current state for checkpoints. It fails, so the caller
 * changes nothing in Convex, when the stack's state is unavailable or does not
 * hold this resource's current entry for `phase`.
 *
 * @internal
 */
export const open = Effect.fn("Convex.Journal.open")(function* (
  owner: Owner,
  phase: Phase,
) {
  const stack = yield* Effect.serviceOption(Stack);
  const service = yield* Effect.serviceOption(State);
  if (Option.isNone(stack) || Option.isNone(service)) {
    return yield* RecoveryUnavailable.make({ reason: "missing services" });
  }
  const address = {
    stack: stack.value.name,
    stage: stack.value.stage,
    fqn: owner.fqn,
  };
  const state = yield* service.value;
  const read = Effect.suspend(() => state.get(address)).pipe(
    Effect.mapError(() => RecoveryUnavailable.make({ reason: "read failed" })),
    Effect.flatMap((row) => Effect.fromResult(currentRow(row, owner, phase))),
  );
  const row = yield* read;
  const record = Effect.fn("Convex.Journal.record")(function* (next: Snapshot) {
    const current = yield* read;
    const value: ResourceState = {
      fqn: current.fqn,
      logicalId: current.logicalId,
      namespace: current.namespace,
      instanceId: current.instanceId,
      resourceType: current.resourceType,
      bindings: current.bindings,
      downstream: current.downstream,
      providerVersion: current.providerVersion,
      status: "creating",
      props: next.props,
      attr: next.attr,
    };
    if (current.removalPolicy !== undefined) {
      value.removalPolicy = current.removalPolicy;
    }
    if (current.adoptionBlocked !== undefined) {
      value.adoptionBlocked = current.adoptionBlocked;
    }
    yield* state
      .set({ ...address, value })
      .pipe(
        Effect.mapError(() =>
          RecoveryUnavailable.make({ reason: "checkpoint failed" }),
        ),
      );
    const saved = yield* read;
    const confirmed = Result.try(
      () =>
        deepEqual(saved.props, next.props) && deepEqual(saved.attr, next.attr),
    );
    if (!Result.isSuccess(confirmed) || !confirmed.success) {
      return yield* RecoveryUnavailable.make({ reason: "checkpoint failed" });
    }
  });
  return { row, record } satisfies Journal;
});

/**
 * How a write can fail: Convex's response, or a target that the deployment
 * client refused before sending anything.
 *
 * @internal
 */
export type WriteFailure = PlatformError.RequestFailure | InvalidTarget;

const rejected = (error: WriteFailure) =>
  Match.value(error).pipe(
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
    Match.tag("HttpError", ({ status }) =>
      Array.contains([405, 410, 413, 415, 422], status),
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
 * Records `during` before `write` runs, so a lost response leaves a state that
 * says the write may have happened. When Convex rejects the request, which
 * proves nothing changed, it records `rollback` instead.
 *
 * @internal
 */
export const attempt = Effect.fn("Convex.Journal.attempt")(function* <
  A,
  E extends WriteFailure,
>(
  journal: Journal,
  during: Snapshot,
  rollback: Snapshot,
  write: () => Effect.Effect<A, E>,
) {
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* journal.record(during);
      return yield* restore(Effect.suspend(write)).pipe(
        Effect.tapError((error) =>
          rejected(error) ? journal.record(rollback) : Effect.void,
        ),
      );
    }),
  );
});

/**
 * Marks props as belonging to a deploy key request whose outcome is not yet
 * known. {@link inspect} reports such props as `Issuing`.
 *
 * @internal
 */
export const issuing = <P extends object>(props: P): Props => ({
  ...props,
  [issuingKey]: true,
});

/**
 * Reports what the state says about a resource that has no attributes yet.
 *
 * @internal
 */
export const inspect = <Olds extends object>(owner: Owner, olds: Olds) =>
  Predicate.hasProperty(olds, issuingKey) && olds[issuingKey] === true
    ? Effect.succeed(Entry.Issuing())
    : open(owner, "apply").pipe(
        Effect.as(Entry.Pending()),
        Effect.catchTag("RecoveryUnavailable", () =>
          Effect.succeed(Entry.Unrecorded()),
        ),
      );

/**
 * Returns whether the stack allows this resource to take over an existing
 * Convex resource: `adopt(...)` on the resource, then an `AdoptPolicy`, then
 * the CLI's `--adopt`. A logical ID reused after a rename never adopts.
 *
 * @internal
 */
export const mayAdopt = Effect.fn("Convex.Journal.mayAdopt")(function* (
  owner: Owner,
) {
  const { row } = yield* open(owner, "apply");
  if (row.adoptionBlocked === "migrated-fqn") {
    return false;
  }
  const stack = yield* Effect.serviceOption(Stack);
  const local = Option.isSome(stack)
    ? stack.value.resources[owner.fqn]?.Adopt
    : undefined;
  if (local !== undefined) {
    return local;
  }
  const policy = yield* Effect.serviceOption(AdoptPolicy);
  if (Option.isSome(policy)) {
    return policy.value;
  }
  const run = yield* Effect.serviceOption(AlchemyContext);
  return Option.isSome(run) && run.value.adopt;
});
