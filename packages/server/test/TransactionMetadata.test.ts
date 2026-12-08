import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { TransactionMetadata as BarrelTransactionMetadata } from "@confect/server";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import * as TransactionMetadata from "@confect/server/TransactionMetadata";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { QueryMeta, TransactionMetrics } from "convex/server";
import { CommitTsPlaceholder } from "convex/values";
import * as Effect from "effect/Effect";
import { vi } from "vitest";

describe("TransactionMetadata", () => {
  it("exports the same service through the barrel and leaf module", () => {
    expect(BarrelTransactionMetadata.TransactionMetadata).toBe(
      TransactionMetadata.TransactionMetadata,
    );
    expectTypeOf<TransactionMetadata.TransactionMetrics>().toEqualTypeOf<TransactionMetrics>();
  });

  it.effect(
    "observes fresh transaction metrics on every execution without eager reads",
    () => {
      const before: TransactionMetrics = {
        bytesRead: { used: 0, remaining: 1000 },
        bytesWritten: { used: 0, remaining: 1000 },
        databaseQueries: { used: 0, remaining: 100 },
        documentsRead: { used: 0, remaining: 100 },
        documentsWritten: { used: 0, remaining: 100 },
        filesWritten: { used: 0, remaining: 100 },
        fileWriteBytes: { used: 0, remaining: 1000 },
        filesRead: { used: 0, remaining: 100 },
        fileReadBytes: { used: 0, remaining: 1000 },
        functionsScheduled: { used: 0, remaining: 100 },
        scheduledFunctionArgsBytes: { used: 0, remaining: 1000 },
      };
      const after: TransactionMetrics = {
        ...before,
        bytesRead: { used: 150, remaining: 850 },
        databaseQueries: { used: 1, remaining: 99 },
        documentsRead: { used: 2, remaining: 98 },
        filesWritten: { used: 1, remaining: 99 },
        fileWriteBytes: { used: 200, remaining: 800 },
        filesRead: { used: 1, remaining: 99 },
        fileReadBytes: { used: 150, remaining: 850 },
      };
      let current = before;
      const getTransactionMetrics = vi.fn<QueryMeta["getTransactionMetrics"]>(
        () => Promise.resolve(current),
      );
      const meta = {
        getTransactionMetrics,
        getSnapshotTs: () => 1n,
      } satisfies Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">;
      const layer = TransactionMetadata.layer(meta);

      expect(getTransactionMetrics).not.toHaveBeenCalled();

      return Effect.gen(function* () {
        const services = yield* Layer.build(layer);
        const transaction = Context.get(
          services,
          TransactionMetadata.TransactionMetadata,
        );
        const getMetrics = transaction.getMetrics();

        expectTypeOf(getMetrics).toEqualTypeOf<
          Effect.Effect<TransactionMetrics>
        >();
        expect(getTransactionMetrics).not.toHaveBeenCalled();
        const getMetricsResult = yield* getMetrics;
        expect(getMetricsResult).toBe(before);
        current = after;
        const getMetricsResult2 = yield* getMetrics;
        expect(getMetricsResult2).toBe(after);
        expect(before.documentsRead).toEqual({ used: 0, remaining: 100 });
        expect(getTransactionMetrics).toHaveBeenCalledTimes(2);
        expect(getTransactionMetrics.mock.contexts[0]).toBe(meta);
        expect(getTransactionMetrics.mock.contexts[1]).toBe(meta);
      });
    },
  );

  it.effect("preserves rejected native promises as defects", () => {
    const failure = new Error("Transaction metrics unavailable");
    const meta = {
      getTransactionMetrics: () => Promise.reject(failure),
      getSnapshotTs: () => 1n,
    } satisfies Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">;

    return Effect.gen(function* () {
      const services = yield* Layer.build(TransactionMetadata.layer(meta));
      const transaction = Context.get(
        services,
        TransactionMetadata.TransactionMetadata,
      );
      const pipeResult = yield* transaction
        .getMetrics()
        .pipe(Effect.catchDefect(Effect.succeed));
      expect(pipeResult).toBe(failure);
    });
  });

  it.effect(
    "reads exact bigint snapshot timestamps lazily on every execution",
    () => {
      const first = 1_800_000_000_000_000_001n;
      const getSnapshotTs = vi.fn<QueryMeta["getSnapshotTs"]>(() => first);
      const getTransactionMetrics = vi.fn<QueryMeta["getTransactionMetrics"]>();
      const meta = { getTransactionMetrics, getSnapshotTs };
      const layer = TransactionMetadata.layer(meta);
      expect(getSnapshotTs).not.toHaveBeenCalled();

      return Effect.gen(function* () {
        const services = yield* Layer.build(layer);
        const transaction = Context.get(
          services,
          TransactionMetadata.TransactionMetadata,
        );
        const snapshot = transaction.getSnapshotTs();
        expectTypeOf(snapshot).toEqualTypeOf<Effect.Effect<bigint>>();
        expect(getSnapshotTs).not.toHaveBeenCalled();
        const firstSnapshot = yield* snapshot;
        expect(firstSnapshot).toBe(first);
        getSnapshotTs.mockReturnValueOnce(first + 1n);
        const secondSnapshot = yield* snapshot;
        expect(secondSnapshot).toBe(first + 1n);
        expect(getSnapshotTs.mock.contexts).toEqual([meta, meta]);
        expect(getTransactionMetrics).not.toHaveBeenCalled();
      });
    },
  );

  it.effect("preserves synchronous snapshot failures as defects", () => {
    const failure = new Error("Snapshot unavailable");
    const getSnapshotTs = vi.fn<QueryMeta["getSnapshotTs"]>((): bigint => {
      throw failure;
    });
    return Effect.gen(function* () {
      const services = yield* Layer.build(
        TransactionMetadata.layer({
          getSnapshotTs,
          getTransactionMetrics: vi.fn<QueryMeta["getTransactionMetrics"]>(),
        }),
      );
      const transaction = Context.get(
        services,
        TransactionMetadata.TransactionMetadata,
      );
      const snapshot = transaction.getSnapshotTs();
      expect(getSnapshotTs).not.toHaveBeenCalled();
      const defect = yield* snapshot.pipe(Effect.catchDefect(Effect.succeed));
      expect(defect).toBe(failure);
    });
  });

  it.effect(
    "reads the commit timestamp placeholder from the mutation context without touching transaction metadata",
    () => {
      const commitTs = new CommitTsPlaceholder();
      const getSnapshotTs = vi.fn<QueryMeta["getSnapshotTs"]>();
      const getTransactionMetrics = vi.fn<QueryMeta["getTransactionMetrics"]>();
      const read = vi.fn<() => CommitTsPlaceholder>(() => commitTs);
      const vars = {
        get commitTs() {
          return read();
        },
      };

      return Effect.gen(function* () {
        const transaction = yield* TransactionMetadata.TransactionMetadata;
        const getCommitTs = transaction.getCommitTs();
        expectTypeOf(getCommitTs).toEqualTypeOf<
          Effect.Effect<
            CommitTsPlaceholder,
            never,
            MutationTransactionContext.MutationTransactionContext
          >
        >();
        expect(read).not.toHaveBeenCalled();
        const first = yield* getCommitTs;
        expect(first).toBe(commitTs);
        const second = yield* getCommitTs;
        expect(second).toBe(commitTs);
        expect(read).toHaveBeenCalledTimes(2);
        expect(getSnapshotTs).not.toHaveBeenCalled();
        expect(getTransactionMetrics).not.toHaveBeenCalled();
      }).pipe(
        Effect.provide([
          TransactionMetadata.layer({ getSnapshotTs, getTransactionMetrics }),
          MutationTransactionContext.layer({
            runQuery: () => expect.unreachable("Unexpected runQuery call"),
            runMutation: () =>
              expect.unreachable("Unexpected runMutation call"),
            db: { vars },
          }),
        ]),
      );
    },
  );
});
