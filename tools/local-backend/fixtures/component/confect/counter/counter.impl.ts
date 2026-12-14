import * as Component from "@confect/core/Component";
import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import archive from "../../../archive/confect/_generated/contract";
import { components } from "../_generated/components";
import refs from "../_generated/refs";
import { FunctionImpl, GroupImpl, MiddlewareImpl } from "../_generated/server";
import {
  DatabaseReader,
  DatabaseWriter,
  ExecutionMetadata,
  MutationRunner,
  QueryRunner,
  Scheduler,
  Storage,
} from "../_generated/services";
import entries from "../_generated/tables/entries";
import counter, { Limit, OverLimit, RejectedEntry } from "./counter.spec";

const history = Component.bind(components.history, archive).events;

const limit = MiddlewareImpl.make(
  Limit,
  (handler, { options, invocation: { args } }) =>
    Predicate.hasProperty(args, "amount") &&
    typeof args.amount === "number" &&
    args.amount > options.limit
      ? Effect.fail(OverLimit.make({ limit: options.limit }))
      : handler,
);

const create = FunctionImpl.make(counter, "create", (entry) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    const mutations = yield* MutationRunner;
    const id = yield* writer.table(entries).insert(entry).pipe(Effect.orDie);
    yield* mutations.runMutation(history.append, entry).pipe(Effect.orDie);
    if (entry.amount < 0) {
      return yield* RejectedEntry.make({ amount: entry.amount });
    }
    return id;
  }),
);

const lookup = FunctionImpl.make(counter, "lookup", ({ id }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const entry = yield* reader.table(entries).get(id);
    return entry.amount;
  }).pipe(Effect.orDie),
);

const componentPath = Effect.gen(function* () {
  const metadata = yield* ExecutionMetadata;
  return (yield* metadata.getFunction()).componentPath;
});

const read = FunctionImpl.make(counter, "read", ({ caseId }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const queries = yield* QueryRunner;
    const rows = yield* reader
      .table(entries)
      .index("by_caseId", (q) => q.eq("caseId", caseId))
      .collect();
    return {
      path: yield* componentPath,
      entries: Array.map(rows, ({ amount }) => amount),
      history: yield* queries.runQuery(history.list, { caseId }),
    };
  }).pipe(Effect.orDie),
);

const page = FunctionImpl.make(counter, "page", ({ caseId, paginationOpts }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const result = yield* reader
      .table(entries)
      .index("by_caseId", (q) => q.eq("caseId", caseId))
      .paginate(paginationOpts);
    return { ...result, page: Array.map(result.page, ({ amount }) => amount) };
  }).pipe(Effect.orDie),
);

const store = FunctionImpl.make(counter, "store", ({ text }) =>
  Effect.gen(function* () {
    const storage = yield* Storage;
    const id = yield* storage.store(new Blob([text]));
    yield* storage.get(id);
    return id;
  }).pipe(Effect.orDie),
);

const consume = FunctionImpl.make(counter, "consume", ({ id }) =>
  Effect.gen(function* () {
    const storage = yield* Storage;
    const queries = yield* QueryRunner;
    const blob = yield* storage.get(id);
    const text = yield* Effect.promise(() => blob.text());
    yield* storage.delete(id);
    const path = yield* queries.runQuery(
      refs.internal.counter.counter.location,
    );
    return { path, text };
  }).pipe(Effect.orDie),
);

const enqueue = FunctionImpl.make(counter, "enqueue", ({ caseId }) =>
  Effect.gen(function* () {
    const scheduler = yield* Scheduler;
    return yield* scheduler.runAfter(Duration.zero, history.append, {
      caseId,
      amount: 42,
    });
  }),
);

export default GroupImpl.make(counter).pipe(
  Layer.provide(limit),
  Layer.provide(create),
  Layer.provide(lookup),
  Layer.provide(read),
  Layer.provide(page),
  Layer.provide(store),
  Layer.provide(FunctionImpl.make(counter, "location", () => componentPath)),
  Layer.provide(consume),
  Layer.provide(enqueue),
  GroupImpl.finalize,
);
