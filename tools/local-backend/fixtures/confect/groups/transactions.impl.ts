import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import refs from "../_generated/refs";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import {
  DatabaseReader,
  DatabaseWriter,
  MutationRunner,
  QueryRunner,
  TransactionMetadata,
} from "../_generated/services";
import commitLogTable from "../_generated/tables/commitLog";
import transactionNotesTable from "../_generated/tables/transactionNotes";
import transactionsSpec, { RejectedWrite } from "./transactions.spec";

const read = FunctionImpl.make(transactionsSpec, "read", ({ caseId }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const notes = yield* reader
      .table(transactionNotesTable)
      .index("by_caseId", (q) => q.eq("caseId", caseId))
      .collect();
    return Array.map(notes, (note) => note.value);
  }).pipe(Effect.orDie),
);

const write = FunctionImpl.make(
  transactionsSpec,
  "write",
  ({ caseId, value, fail }) =>
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      yield* writer
        .table(transactionNotesTable)
        .insert({ caseId, value })
        .pipe(Effect.orDie);
      if (fail) {
        return yield* RejectedWrite.make({ value });
      }
      return null;
    }),
);

const seed = FunctionImpl.make(transactionsSpec, "seed", ({ caseId, count }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    const reader = yield* DatabaseReader;
    const notes = yield* reader
      .table(transactionNotesTable)
      .index("by_caseId", (q) => q.eq("caseId", caseId))
      .collect();
    for (const note of notes) {
      yield* writer.table(transactionNotesTable).delete(note._id);
    }
    for (let i = 0; i < count; i++) {
      yield* writer
        .table(transactionNotesTable)
        .insert({ caseId, value: `seed-${i}` });
    }
    return null;
  }).pipe(Effect.orDie),
);

const limitedRead = FunctionImpl.make(
  transactionsSpec,
  "limitedRead",
  ({ caseId, limit }) =>
    Effect.gen(function* () {
      const queries = yield* QueryRunner;
      return yield* queries.runQuery(
        refs.internal.groups.transactions.read,
        { caseId },
        {
          transactionLimits: { documentsRead: limit },
        },
      );
    }).pipe(Effect.orDie),
);

const limitedReadFromMutation = FunctionImpl.make(
  transactionsSpec,
  "limitedReadFromMutation",
  ({ caseId, limit }) =>
    Effect.gen(function* () {
      const queries = yield* QueryRunner;
      return yield* queries.runQuery(
        refs.internal.groups.transactions.read,
        { caseId },
        {
          transactionLimits: { documentsRead: limit },
        },
      );
    }).pipe(Effect.orDie),
);

const limitedWrite = FunctionImpl.make(
  transactionsSpec,
  "limitedWrite",
  ({ caseId, limit }) =>
    Effect.gen(function* () {
      const mutations = yield* MutationRunner;
      return yield* mutations.runMutation(
        refs.internal.groups.transactions.write,
        { caseId, value: "child", fail: false },
        {
          transactionLimits: { documentsWritten: limit },
        },
      );
    }).pipe(Effect.orDie),
);

const rollback = FunctionImpl.make(transactionsSpec, "rollback", ({ caseId }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    yield* writer
      .table(transactionNotesTable)
      .insert({ caseId, value: "parent" });
    const mutations = yield* MutationRunner;
    return yield* mutations
      .runMutation(
        refs.internal.groups.transactions.write,
        { caseId, value: "child", fail: true },
        {
          transactionLimits: { documentsWritten: 10 },
        },
      )
      .pipe(
        Effect.as(false),
        Effect.catchTag("RejectedWrite", () => Effect.succeed(true)),
      );
  }).pipe(Effect.orDie),
);

const staleRead = FunctionImpl.make(
  transactionsSpec,
  "staleRead",
  ({ caseId, stale }) =>
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      yield* writer
        .table(transactionNotesTable)
        .insert({ caseId, value: "uncommitted" });
      const queries = yield* QueryRunner;
      return yield* queries.runQuery(
        refs.internal.groups.transactions.read,
        { caseId },
        {
          useStaleSnapshot: stale,
          transactionLimits: { documentsRead: 10 },
        },
      );
    }).pipe(Effect.orDie),
);

const stamp = FunctionImpl.make(
  transactionsSpec,
  "stamp",
  ({ caseId, label, at }) =>
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      const reader = yield* DatabaseReader;
      const id = yield* writer
        .table(commitLogTable)
        .insert({ caseId, label, committedAt: at });
      const inserted = yield* reader.table(commitLogTable).get(id);
      return inserted.committedAt;
    }).pipe(Effect.orDie),
);

const recordCommit = FunctionImpl.make(
  transactionsSpec,
  "recordCommit",
  ({ caseId, label }) =>
    Effect.gen(function* () {
      const transaction = yield* TransactionMetadata;
      const writer = yield* DatabaseWriter;
      const reader = yield* DatabaseReader;
      const mutations = yield* MutationRunner;

      const commitTimestamp = yield* transaction.commitTimestamp;
      const id = yield* writer
        .table(commitLogTable)
        .insert({ caseId, label, committedAt: commitTimestamp });
      const inserted = yield* reader.table(commitLogTable).get(id);
      yield* writer
        .table(commitLogTable)
        .patch(id, { label: `${label} (patched)` });
      const patched = yield* reader.table(commitLogTable).get(id);
      const nested = yield* mutations.runMutation(
        refs.internal.groups.transactions.stamp,
        { caseId, label: `${label} (nested)`, at: patched.committedAt },
      );

      return {
        committedAt: patched.committedAt,
        nested,
        pendingWhileRunning:
          inserted.committedAt === commitTimestamp &&
          patched.committedAt === commitTimestamp &&
          nested === commitTimestamp,
      };
    }).pipe(Effect.orDie),
);

const commits = FunctionImpl.make(transactionsSpec, "commits", ({ caseId }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const documents = yield* reader
      .table(commitLogTable)
      .index("by_caseId_and_committedAt", (q) => q.eq("caseId", caseId))
      .collect();
    return Array.map(documents, ({ label, committedAt }) => ({
      label,
      committedAt,
    }));
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(transactionsSpec).pipe(
  Layer.provide(read),
  Layer.provide(write),
  Layer.provide(seed),
  Layer.provide(limitedRead),
  Layer.provide(limitedReadFromMutation),
  Layer.provide(limitedWrite),
  Layer.provide(rollback),
  Layer.provide(staleRead),
  Layer.provide(stamp),
  Layer.provide(recordCommit),
  Layer.provide(commits),
  GroupImpl.finalize,
);
