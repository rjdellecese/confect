import { QueryStream } from "@confect/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import { DatabaseReader, DatabaseWriter } from "../_generated/services";
import queryStreamNotesTable from "../_generated/tables/queryStreamNotes";
import queryStreamSpec from "./queryStream.spec";

const seed = FunctionImpl.make(queryStreamSpec, "seed", ({ caseId, notes }) =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const writer = yield* DatabaseWriter;
    const table = writer.table(queryStreamNotesTable);
    const existing = yield* reader
      .table(queryStreamNotesTable)
      .index("by_caseId_and_constructor", (q) => q.eq("caseId", caseId))
      .collect();
    yield* Effect.forEach(existing, (note) => table.delete(note._id), {
      concurrency: 1,
    });
    yield* Effect.forEach(notes, (note) => table.insert({ caseId, ...note }), {
      concurrency: 1,
    });
    return null;
  }).pipe(Effect.orDie),
);

const paginateByConstructor = FunctionImpl.make(
  queryStreamSpec,
  "paginateByConstructor",
  ({ caseId, paginationOpts }) =>
    Effect.gen(function* () {
      const reader = yield* DatabaseReader;
      return yield* reader
        .table(queryStreamNotesTable)
        .stream("by_caseId_and_constructor", (q) => q.eq("caseId", caseId))
        .pipe(QueryStream.paginate(paginationOpts));
    }).pipe(Effect.orDie),
);

export default GroupImpl.make(queryStreamSpec).pipe(
  Layer.provide(seed),
  Layer.provide(paginateByConstructor),
  GroupImpl.finalize,
);
