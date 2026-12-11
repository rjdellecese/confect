import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import { DatabaseReader, DatabaseWriter } from "../_generated/services";
import pagedItemsTable from "../_generated/tables/pagedItems";
import paginationSpec from "./pagination.spec";

const itemsOf = (caseId: string) =>
  Effect.flatMap(DatabaseReader, (reader) =>
    reader
      .table(pagedItemsTable)
      .index("by_caseId_rank", (q) => q.eq("caseId", caseId))
      .collect(),
  );

const insertAll = (caseId: string, ranks: ReadonlyArray<number>) =>
  Effect.flatMap(DatabaseWriter, (writer) =>
    Effect.forEach(
      ranks,
      (rank) => writer.table(pagedItemsTable).insert({ caseId, rank }),
      { concurrency: 1 },
    ),
  );

const list = FunctionImpl.make(
  paginationSpec,
  "list",
  ({ caseId, paginationOpts }) =>
    Effect.gen(function* () {
      const reader = yield* DatabaseReader;
      const result = yield* reader
        .table(pagedItemsTable)
        .index("by_caseId_rank", (q) => q.eq("caseId", caseId))
        .paginate(paginationOpts);
      return { ...result, page: Array.map(result.page, (item) => item.rank) };
    }).pipe(Effect.orDie),
);

const seed = FunctionImpl.make(paginationSpec, "seed", ({ caseId, ranks }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    const items = yield* itemsOf(caseId);
    yield* Effect.forEach(
      items,
      (item) => writer.table(pagedItemsTable).delete(item._id),
      { concurrency: 1 },
    );
    yield* insertAll(caseId, ranks);
    return null;
  }).pipe(Effect.orDie),
);

const insert = FunctionImpl.make(
  paginationSpec,
  "insert",
  ({ caseId, ranks }) =>
    insertAll(caseId, ranks).pipe(Effect.as(null), Effect.orDie),
);

const remove = FunctionImpl.make(
  paginationSpec,
  "remove",
  ({ caseId, ranks }) =>
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      const items = yield* itemsOf(caseId);
      yield* Effect.forEach(
        Array.filter(items, (item) => Array.contains(ranks, item.rank)),
        (item) => writer.table(pagedItemsTable).delete(item._id),
        { concurrency: 1 },
      );
      return null;
    }).pipe(Effect.orDie),
);

export default GroupImpl.make(paginationSpec).pipe(
  Layer.provide(list),
  Layer.provide(seed),
  Layer.provide(insert),
  Layer.provide(remove),
  GroupImpl.finalize,
);
