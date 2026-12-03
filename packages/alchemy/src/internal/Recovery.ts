import { AdoptPolicy } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { Stack } from "alchemy/Stack";
import { deepEqual } from "alchemy/Diff";
import { State, isActionState } from "alchemy/State";
import type { Attr, PersistedState, Props, ResourceState } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import type { ConvexClientError } from "../ConvexClient.js";

/**
 * @internal
 */
export interface Owner {
  readonly fqn: string;
  readonly instanceId: string;
  readonly type: string;
}
type Row = Extract<
  ResourceState,
  { status: "creating" | "updating" | "created" | "updated" | "deleting" }
>;
const RecoveryUnavailableTypeId =
  "~@confect/alchemy/internal/Recovery/RecoveryUnavailable";

/**
 * @internal
 */
export class RecoveryUnavailable extends Schema.TaggedError<RecoveryUnavailable>()(
  "RecoveryUnavailable",
  {
    reason: Schema.Literals([
      "missing services",
      "not current",
      "read failed",
      "checkpoint failed",
    ]),
  },
) {
  /**
   * Marks this value as a `RecoveryUnavailable` for runtime guards.
   */
  readonly [RecoveryUnavailableTypeId] = RecoveryUnavailableTypeId;

  /**
   * Returns `true` when the value is a `RecoveryUnavailable`.
   */
  static is(u: unknown): u is RecoveryUnavailable {
    return Predicate.hasProperty(u, RecoveryUnavailableTypeId);
  }

  override get message() {
    return `Convex mutation refused: durable recovery state ${this.reason}.`;
  }
}

const ownedRow = (
  row: PersistedState | undefined,
  owner: Owner,
  deleting: boolean,
): Result.Result<Row, RecoveryUnavailable> => {
  if (
    row === undefined ||
    isActionState(row) ||
    row.fqn !== owner.fqn ||
    row.resourceType !== owner.type ||
    row.instanceId !== owner.instanceId ||
    row.status === "replacing" ||
    row.status === "replaced" ||
    (deleting && row.status !== "deleting")
  ) {
    return Result.fail(RecoveryUnavailable.make({ reason: "not current" }));
  }
  return Result.succeed(row);
};

/**
 * @internal
 */
export const access = Effect.fn("Convex.recoveryAccess")(function* (
  owner: Owner,
  deleting: boolean = false,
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
    Effect.flatMap((row) => Effect.fromResult(ownedRow(row, owner, deleting))),
  );
  const row = yield* read;
  const checkpoint = Effect.fn("Convex.checkpoint")(function* (next: Snapshot) {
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
  return { row, checkpoint };
});

/**
 * @internal
 */
export interface Snapshot {
  readonly props: Props;
  readonly attr: Attr | undefined;
}
/**
 * @internal
 */
export type Ownership =
  | { readonly _tag: "Unclaimed"; readonly desired: Snapshot }
  | { readonly _tag: "Managed"; readonly previous: Snapshot };
const previous = (ownership: Ownership): Snapshot =>
  ownership._tag === "Managed" ? ownership.previous : ownership.desired;
const rejected = (e: ConvexClientError) =>
  Match.value(e).pipe(
    Match.tag("ConvexNotFound", "ConvexConflict", () => true),
    Match.tag(
      "ConvexApiError",
      (api) =>
        api.code === "InvalidRequest" ||
        api.code === "InvalidConfiguration" ||
        (api.code === "HttpError" &&
          api.status !== undefined &&
          [400, 401, 403, 405, 410, 413, 415, 422, 429].includes(api.status)),
    ),
    Match.exhaustive,
  );

/**
 * @internal
 */
export const attempt = Effect.fn("Convex.attempt")(function* <A>(
  owner: Owner,
  before: Ownership,
  uncertain: Snapshot,
  write: () => Effect.Effect<A, ConvexClientError>,
) {
  const journal = yield* access(owner);
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* journal.checkpoint(uncertain);
      return yield* restore(Effect.suspend(write)).pipe(
        Effect.tapError((e) =>
          rejected(e) ? journal.checkpoint(previous(before)) : Effect.void,
        ),
      );
    }),
  );
});

/**
 * @internal
 */
export const allowDiscovery = Effect.fn("Convex.allowDiscovery")(function* (
  owner: Owner,
) {
  const { row } = yield* access(owner);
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

/**
 * @internal
 */
export const isRecorded = (owner: Owner) =>
  access(owner).pipe(
    Effect.as(true),
    Effect.catchTag("RecoveryUnavailable", () => Effect.succeed(false)),
  );
