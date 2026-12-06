import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { DatabaseReader, DatabaseWriter } from "./_generated/services";
import notesTable from "./_generated/tables/notes";
import ledgerSpec, { Rejected } from "./ledger.spec";

const next = FunctionImpl.make(ledgerSpec, "next", ({ entry }) =>
  Effect.succeed({
    at: DateTime.add(entry.at, { days: 1 }),
    count: entry.count + 1n,
  }),
);

const record = FunctionImpl.make(ledgerSpec, "record", ({ body }) =>
  Effect.gen(function* () {
    if (body === "") {
      return yield* new Rejected({ reason: "empty body" });
    }
    const writer = yield* DatabaseWriter;
    const reader = yield* DatabaseReader;
    yield* writer.table(notesTable).insert({ body }).pipe(Effect.orDie);
    const notes = yield* reader
      .table(notesTable)
      .index("by_creation_time")
      .collect()
      .pipe(Effect.orDie);
    return notes.length;
  }),
);

const shout = FunctionImpl.make(ledgerSpec, "shout", ({ body }) =>
  Effect.succeed(body.toUpperCase()),
);

export default GroupImpl.make(ledgerSpec).pipe(
  Layer.provide(next),
  Layer.provide(record),
  Layer.provide(shout),
  GroupImpl.finalize,
);
