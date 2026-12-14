import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { DatabaseReader, DatabaseWriter } from "./_generated/services";
import entries from "./_generated/tables/entries";
import events from "./events.spec";

const append = FunctionImpl.make(events, "append", (entry) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    return yield* writer.table(entries).insert(entry);
  }).pipe(Effect.orDie),
);

const list = FunctionImpl.make(events, "list", ({ caseId }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const rows = yield* reader
      .table(entries)
      .index("by_caseId", (q) => q.eq("caseId", caseId))
      .collect();
    return Array.map(rows, ({ amount }) => amount);
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(events).pipe(
  Layer.provide(append),
  Layer.provide(list),
  GroupImpl.finalize,
);
