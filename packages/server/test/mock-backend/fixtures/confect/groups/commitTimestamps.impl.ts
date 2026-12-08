import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import refs from "../_generated/refs";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import {
  DatabaseReader,
  DatabaseWriter,
  MutationRunner,
  TransactionMetadata,
} from "../_generated/services";
import commitLogTable from "../_generated/tables/commitLog";
import commitTimestampsSpec from "./commitTimestamps.spec";

const stamp = FunctionImpl.make(
  commitTimestampsSpec,
  "stamp",
  ({ label, at }) =>
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      const reader = yield* DatabaseReader;
      const id = yield* writer
        .table(commitLogTable)
        .insert({ label, committedAt: at });
      const inserted = yield* reader.table(commitLogTable).get(id);
      return inserted.committedAt;
    }).pipe(Effect.orDie),
);

const record = FunctionImpl.make(commitTimestampsSpec, "record", ({ label }) =>
  Effect.gen(function* () {
    const transaction = yield* TransactionMetadata;
    const writer = yield* DatabaseWriter;
    const reader = yield* DatabaseReader;
    const { runMutation } = yield* MutationRunner;

    const commitTimestamp = yield* transaction.commitTimestamp;
    const id = yield* writer
      .table(commitLogTable)
      .insert({ label, committedAt: commitTimestamp });
    const inserted = yield* reader.table(commitLogTable).get(id);
    yield* writer
      .table(commitLogTable)
      .patch(id, { label: `${label} (patched)` });
    const patched = yield* reader.table(commitLogTable).get(id);
    const nested = yield* runMutation(
      refs.internal.groups.commitTimestamps.stamp,
      { label: `${label} (nested)`, at: patched.committedAt },
    );

    return {
      id,
      committedAt: patched.committedAt,
      nested,
      pendingWhileRunning:
        inserted.committedAt === commitTimestamp &&
        patched.committedAt === commitTimestamp &&
        nested === commitTimestamp,
    };
  }).pipe(Effect.orDie),
);

const list = FunctionImpl.make(commitTimestampsSpec, "list", () =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader
      .table(commitLogTable)
      .index("by_committedAt")
      .collect();
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(commitTimestampsSpec).pipe(
  Layer.provide(stamp),
  Layer.provide(record),
  Layer.provide(list),
  GroupImpl.finalize,
);
