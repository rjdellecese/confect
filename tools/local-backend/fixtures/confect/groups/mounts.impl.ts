import * as Component from "@confect/core/Component";
import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import ledger from "../../component/confect/_generated/contract";
import { components } from "../_generated/components";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import {
  ActionRunner,
  DatabaseReader,
  DatabaseWriter,
  MutationRunner,
  QueryCtx,
  QueryRunner,
  Scheduler,
} from "../_generated/services";
import receipts from "../_generated/tables/receipts";
import mounts from "./mounts.spec";

const left = Component.bind(components.left, ledger).counter.counter;
const right = Component.bind(components.right, ledger).counter.counter;
const append = Component.native(components.audit.events.append);

const seed = FunctionImpl.make(mounts, "seed", ({ caseId }) =>
  Effect.gen(function* () {
    const mutations = yield* MutationRunner;
    const queries = yield* QueryRunner;
    const reader = yield* DatabaseReader;
    const writer = yield* DatabaseWriter;
    const id = yield* mutations.runMutation(left.create, { caseId, amount: 7 });
    yield* mutations.runMutation(left.create, { caseId, amount: 8 });
    yield* mutations.runMutation(right.create, { caseId, amount: 19 });
    yield* mutations.runMutation(append, { caseId, amount: 33 });
    const receiptId = yield* writer
      .table(receipts)
      .insert({ entries: [{ id }] });
    const receipt = yield* reader.table(receipts).get(receiptId);
    const entry = yield* Effect.fromOption(Array.head(receipt.entries));
    return yield* queries.runQuery(left.lookup, entry);
  }).pipe(Effect.orDie),
);

const lookup = FunctionImpl.make(mounts, "lookup", (args) =>
  Effect.gen(function* () {
    const ctx = yield* QueryCtx;
    return yield* Effect.promise(() =>
      ctx.runQuery(components.left.counter.counter.lookup, args),
    );
  }),
);

const snapshot = FunctionImpl.make(mounts, "snapshot", (args) =>
  Effect.gen(function* () {
    const queries = yield* QueryRunner;
    const ctx = yield* QueryCtx;
    const native = yield* Effect.promise(() =>
      ctx.runQuery(components.left.counter.counter.read, args),
    );
    const events = yield* queries.runQuery(
      Component.native(components.audit.events.list),
      args,
    );
    return {
      raw: native.entries,
      left: yield* queries.runQuery(left.read, args),
      right: yield* queries.runQuery(right.read, args),
      audit: Array.map(events, (entry) => entry.amount),
    };
  }).pipe(Effect.orDie),
);

const attempt = FunctionImpl.make(mounts, "attempt", (args) =>
  Effect.gen(function* () {
    const mutations = yield* MutationRunner;
    yield* mutations.runMutation(append, args);
    const error = yield* Effect.flip(mutations.runMutation(left.create, args));
    if (error._tag === "RejectedEntry") {
      return { tag: error._tag, value: error.amount };
    }
    if (error._tag === "OverLimit") {
      return { tag: error._tag, value: error.limit };
    }
    return yield* Effect.die(error);
  }).pipe(Effect.orDie),
);

const page = FunctionImpl.make(mounts, "page", ({ twice, ...args }) =>
  Effect.gen(function* () {
    const queries = yield* QueryRunner;
    const result = yield* queries.runQuery(left.page, args);
    if (twice) {
      yield* queries.runQuery(right.page, args);
    }
    return result;
  }).pipe(Effect.orDie),
);

const blob = FunctionImpl.make(mounts, "blob", (args) =>
  Effect.gen(function* () {
    const mutations = yield* MutationRunner;
    const actions = yield* ActionRunner;
    const id = yield* mutations.runMutation(right.store, args);
    return yield* actions.runAction(right.consume, { id });
  }).pipe(Effect.orDie),
);

const schedule = FunctionImpl.make(mounts, "schedule", (args) =>
  Effect.gen(function* () {
    const mutations = yield* MutationRunner;
    const scheduler = yield* Scheduler;
    yield* scheduler.runAfter(Duration.zero, left.create, {
      ...args,
      amount: 11,
    });
    yield* mutations.runMutation(right.enqueue, args);
    return null;
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(mounts).pipe(
  Layer.provide(seed),
  Layer.provide(lookup),
  Layer.provide(snapshot),
  Layer.provide(attempt),
  Layer.provide(page),
  Layer.provide(blob),
  Layer.provide(schedule),
  GroupImpl.finalize,
);
