import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { TransactionMetadata as BarrelTransactionMetadata } from "@confect/server";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import * as TransactionMetadata from "@confect/server/TransactionMetadata";
import type { QueryMeta, TransactionMetrics } from "convex/server";
import { CommitTsPlaceholder } from "convex/values";
import * as Effect from "effect/Effect";

export default Test.root("TransactionMetadata")(function* () {
  yield* Test.suite("TransactionMetadata")(function* () {
    yield* Test.fn(
      "exports the same service through the barrel and leaf module",
    )(() => {
      Assert.strictEquals(
        BarrelTransactionMetadata.TransactionMetadata,
        TransactionMetadata.TransactionMetadata,
      );
      expectTypeOf<TransactionMetadata.TransactionMetrics>().toEqualTypeOf<TransactionMetrics>();
    });

    yield* Test.test(
      "observes fresh transaction metrics on every execution without eager reads",
    )(function* () {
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
      const getTransactionMetrics = Spy.make<
        QueryMeta["getTransactionMetrics"]
      >(function (this: unknown) {
        Assert.strictEquals(this, meta);
        return Promise.resolve(current);
      });
      const meta = {
        getTransactionMetrics,
        getSnapshotTs: () => 1n,
      } satisfies Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">;
      const layer = TransactionMetadata.layer(meta);

      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 0);

      const services = yield* Layer.build(layer);
      const transaction = Context.get(
        services,
        TransactionMetadata.TransactionMetadata,
      );
      expectTypeOf(transaction.metrics).toEqualTypeOf<
        Effect.Effect<TransactionMetrics>
      >();
      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 0);
      const first = yield* transaction.metrics;
      Assert.strictEquals(first, before);
      current = after;
      const second = yield* transaction.metrics;
      Assert.strictEquals(second, after);
      Assert.equals(before.documentsRead, { used: 0, remaining: 100 });
      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 2);
    });

    yield* Test.test("preserves rejected native promises as defects")(
      function* () {
        const failure = new Error("Transaction metrics unavailable");
        const meta = {
          getTransactionMetrics: () => Promise.reject(failure),
          getSnapshotTs: () => 1n,
        } satisfies Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">;

        const services = yield* Layer.build(TransactionMetadata.layer(meta));
        const transaction = Context.get(
          services,
          TransactionMetadata.TransactionMetadata,
        );
        const pipeResult = yield* transaction.metrics.pipe(
          Effect.catchDefect(Effect.succeed),
        );
        Assert.strictEquals(pipeResult, failure);
      },
    );

    yield* Test.test(
      "reads exact bigint snapshot timestamps lazily on every execution",
    )(function* () {
      const first = 1_800_000_000_000_000_001n;
      let snapshot = first;
      const getSnapshotTs = Spy.make<QueryMeta["getSnapshotTs"]>(function (
        this: unknown,
      ) {
        Assert.strictEquals(this, meta);
        return snapshot;
      });
      const getTransactionMetrics = Spy.make<
        QueryMeta["getTransactionMetrics"]
      >(() => Assert.fail("Unexpected getTransactionMetrics"));
      const meta = { getTransactionMetrics, getSnapshotTs };
      const layer = TransactionMetadata.layer(meta);
      Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);

      const services = yield* Layer.build(layer);
      const transaction = Context.get(
        services,
        TransactionMetadata.TransactionMetadata,
      );
      expectTypeOf(transaction.snapshotTimestamp).toEqualTypeOf<
        Effect.Effect<bigint>
      >();
      Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);
      const firstSnapshot = yield* transaction.snapshotTimestamp;
      Assert.strictEquals(firstSnapshot, first);
      snapshot = first + 1n;
      const secondSnapshot = yield* transaction.snapshotTimestamp;
      Assert.strictEquals(secondSnapshot, first + 1n);
      Assert.strictEquals(Spy.calls(getSnapshotTs).length, 2);
      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 0);
    });

    yield* Test.test("preserves synchronous snapshot failures as defects")(
      function* () {
        const failure = new Error("Snapshot unavailable");
        const getSnapshotTs = Spy.make<QueryMeta["getSnapshotTs"]>(
          (): bigint => {
            throw failure;
          },
        );

        const services = yield* Layer.build(
          TransactionMetadata.layer({
            getSnapshotTs,
            getTransactionMetrics: Spy.make<QueryMeta["getTransactionMetrics"]>(
              () => Assert.fail("Unexpected getTransactionMetrics"),
            ),
          }),
        );
        const transaction = Context.get(
          services,
          TransactionMetadata.TransactionMetadata,
        );
        Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);
        const defect = yield* transaction.snapshotTimestamp.pipe(
          Effect.catchDefect(Effect.succeed),
        );
        Assert.strictEquals(defect, failure);
      },
    );

    yield* Test.test(
      "keeps getMetrics and getSnapshotTs as deprecated aliases of the new members",
    )(function* () {
      const metrics: TransactionMetrics = {
        bytesRead: { used: 1, remaining: 999 },
        bytesWritten: { used: 0, remaining: 1000 },
        databaseQueries: { used: 1, remaining: 99 },
        documentsRead: { used: 1, remaining: 99 },
        documentsWritten: { used: 0, remaining: 100 },
        filesWritten: { used: 0, remaining: 100 },
        fileWriteBytes: { used: 0, remaining: 1000 },
        filesRead: { used: 0, remaining: 100 },
        fileReadBytes: { used: 0, remaining: 1000 },
        functionsScheduled: { used: 0, remaining: 100 },
        scheduledFunctionArgsBytes: { used: 0, remaining: 1000 },
      };
      const getTransactionMetrics = Spy.make<
        QueryMeta["getTransactionMetrics"]
      >(() => Promise.resolve(metrics));
      const getSnapshotTs = Spy.make<QueryMeta["getSnapshotTs"]>(() => 7n);

      const services = yield* Layer.build(
        TransactionMetadata.layer({ getTransactionMetrics, getSnapshotTs }),
      );
      const transaction = Context.get(
        services,
        TransactionMetadata.TransactionMetadata,
      );
      const getMetrics = transaction.getMetrics();
      const snapshot = transaction.getSnapshotTs();

      expectTypeOf(getMetrics).toEqualTypeOf<
        Effect.Effect<TransactionMetrics>
      >();
      expectTypeOf(snapshot).toEqualTypeOf<Effect.Effect<bigint>>();
      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 0);
      Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);
      const metricsResult = yield* getMetrics;
      const snapshotResult = yield* snapshot;
      Assert.strictEquals(metricsResult, metrics);
      Assert.strictEquals(snapshotResult, 7n);
      Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 1);
      Assert.strictEquals(Spy.calls(getSnapshotTs).length, 1);
    });

    yield* Test.suite("of")(function* () {
      const metricsValue: TransactionMetrics = {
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

      yield* Test.test(
        "derives the deprecated getters and the commit timestamp from the new members",
      )(function* () {
        const metrics = Effect.succeed(metricsValue);
        const snapshotTimestamp = Effect.succeed(5n);
        const commitTs = new CommitTsPlaceholder();
        const transaction = TransactionMetadata.TransactionMetadata.of({
          metrics,
          snapshotTimestamp,
        });

        Assert.strictEquals(transaction.metrics, metrics);
        Assert.strictEquals(transaction.snapshotTimestamp, snapshotTimestamp);

        const services = yield* Layer.build(
          MutationTransactionContext.layer({
            runQuery: () => Assert.fail("Unexpected runQuery call"),
            runMutation: () => Assert.fail("Unexpected runMutation call"),
            db: { vars: { commitTs } },
          }),
        );
        const derivedMetrics = yield* transaction.getMetrics();
        const derivedSnapshot = yield* transaction.getSnapshotTs();
        const placeholder = yield* transaction.commitTimestamp.pipe(
          Effect.provideContext(services),
        );
        Assert.strictEquals(derivedMetrics, metricsValue);
        Assert.strictEquals(derivedSnapshot, 5n);
        Assert.strictEquals(placeholder, commitTs);
      });

      yield* Test.test(
        "accepts a service written with only the deprecated getters",
      )(function* () {
        const getMetrics = Spy.make<() => Effect.Effect<TransactionMetrics>>(
          () => Effect.succeed(metricsValue),
        );
        const getSnapshotTs = Spy.make<() => Effect.Effect<bigint>>(() =>
          Effect.succeed(6n),
        );
        const transaction = TransactionMetadata.TransactionMetadata.of({
          getMetrics,
          getSnapshotTs,
        });

        Assert.strictEquals(transaction.getMetrics, getMetrics);
        Assert.strictEquals(transaction.getSnapshotTs, getSnapshotTs);
        Assert.strictEquals(Spy.calls(getMetrics).length, 0);
        Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);

        const metrics = yield* transaction.metrics;
        const snapshot = yield* transaction.snapshotTimestamp;
        const repeated = yield* transaction.snapshotTimestamp;
        Assert.strictEquals(metrics, metricsValue);
        Assert.strictEquals(snapshot, 6n);
        Assert.strictEquals(repeated, 6n);
        Assert.strictEquals(Spy.calls(getMetrics).length, 1);
        Assert.strictEquals(Spy.calls(getSnapshotTs).length, 2);
      });

      yield* Test.fn("keeps both names when a service provides both")(() => {
        const metrics = Effect.succeed(metricsValue);
        const getMetrics = () => Effect.succeed(metricsValue);
        const snapshotTimestamp = Effect.succeed(7n);
        const getSnapshotTs = Spy.make<() => Effect.Effect<bigint>>(() =>
          Effect.succeed(8n),
        );
        const commitTimestamp = Effect.succeed(new CommitTsPlaceholder());
        const transaction = TransactionMetadata.TransactionMetadata.of({
          metrics,
          getMetrics,
          snapshotTimestamp,
          getSnapshotTs,
          commitTimestamp,
        });

        Assert.strictEquals(transaction.metrics, metrics);
        Assert.strictEquals(transaction.getMetrics, getMetrics);
        Assert.strictEquals(transaction.snapshotTimestamp, snapshotTimestamp);
        Assert.strictEquals(transaction.getSnapshotTs, getSnapshotTs);
        Assert.strictEquals(transaction.commitTimestamp, commitTimestamp);
      });

      yield* Test.test(
        "reads the running mutation's placeholder when commitTimestamp is explicitly undefined",
      )(function* () {
        const commitTs = new CommitTsPlaceholder();
        const service = {
          metrics: Effect.succeed(metricsValue),
          snapshotTimestamp: Effect.succeed(1n),
        };
        Reflect.set(service, "commitTimestamp", undefined);
        const transaction = TransactionMetadata.TransactionMetadata.of(service);

        const services = yield* Layer.build(
          MutationTransactionContext.layer({
            runQuery: () => Assert.fail("Unexpected runQuery call"),
            runMutation: () => Assert.fail("Unexpected runMutation call"),
            db: { vars: { commitTs } },
          }),
        );
        const placeholder = yield* transaction.commitTimestamp.pipe(
          Effect.provideContext(services),
        );
        Assert.strictEquals(placeholder, commitTs);
      });

      yield* Test.test("ignores a name set to undefined")(function* () {
        const metrics = Effect.succeed(metricsValue);
        const getMetrics = () => Effect.succeed(metricsValue);
        const snapshotTimestamp = Effect.succeed(10n);
        const getSnapshotTs = Spy.make<() => Effect.Effect<bigint>>(() =>
          Effect.succeed(11n),
        );
        const withoutAliases = TransactionMetadata.TransactionMetadata.of({
          metrics,
          getMetrics: undefined,
          snapshotTimestamp,
          getSnapshotTs: undefined,
        });
        const withoutMembers = TransactionMetadata.TransactionMetadata.of({
          metrics: undefined,
          getMetrics,
          snapshotTimestamp: undefined,
          getSnapshotTs,
        });

        Assert.strictEquals(withoutAliases.metrics, metrics);
        Assert.strictEquals(
          withoutAliases.snapshotTimestamp,
          snapshotTimestamp,
        );
        Assert.strictEquals(withoutMembers.getMetrics, getMetrics);
        Assert.strictEquals(withoutMembers.getSnapshotTs, getSnapshotTs);

        const aliasMetrics = yield* withoutAliases.getMetrics();
        const aliasSnapshot = yield* withoutAliases.getSnapshotTs();
        const derivedMetrics = yield* withoutMembers.metrics;
        const derivedSnapshot = yield* withoutMembers.snapshotTimestamp;
        Assert.strictEquals(aliasMetrics, metricsValue);
        Assert.strictEquals(aliasSnapshot, 10n);
        Assert.strictEquals(derivedMetrics, metricsValue);
        Assert.strictEquals(derivedSnapshot, 11n);
      });

      yield* Test.fn("mixes new and deprecated names across members")(() => {
        const metrics = Effect.succeed(metricsValue);
        const getSnapshotTs = Spy.make<() => Effect.Effect<bigint>>(() =>
          Effect.succeed(9n),
        );
        const transaction = TransactionMetadata.TransactionMetadata.of({
          metrics,
          getSnapshotTs,
        });

        Assert.strictEquals(transaction.metrics, metrics);
        Assert.strictEquals(transaction.getSnapshotTs, getSnapshotTs);
        expectTypeOf(transaction).toEqualTypeOf<
          TransactionMetadata.TransactionMetadata["Service"]
        >();
      });

      yield* Test.fn(
        "requires one name for each of metrics and the snapshot timestamp",
      )(() => {
        const metrics = Effect.succeed(metricsValue);
        const snapshotTimestamp = Effect.succeed(1n);
        const check = () => {
          // @ts-expect-error `TransactionMetadata.of` needs `metrics` or `getMetrics`.
          TransactionMetadata.TransactionMetadata.of({ snapshotTimestamp });
          // @ts-expect-error `TransactionMetadata.of` needs `snapshotTimestamp` or `getSnapshotTs`.
          TransactionMetadata.TransactionMetadata.of({ metrics });
          const neither = {
            metrics: undefined,
            getMetrics: undefined,
            snapshotTimestamp,
          };
          // @ts-expect-error `TransactionMetadata.of` needs one metrics name set to an Effect.
          TransactionMetadata.TransactionMetadata.of(neither);
          const partial: Partial<
            TransactionMetadata.TransactionMetadata["Service"]
          > = {};
          // @ts-expect-error A partial service may lack both names.
          TransactionMetadata.TransactionMetadata.of(partial);
        };
        expectTypeOf(check).toBeFunction();
      });
    });

    yield* Test.test(
      "reads the commit timestamp placeholder from the mutation context without touching transaction metadata",
    )(function* () {
      const commitTs = new CommitTsPlaceholder();
      const getSnapshotTs = Spy.make<QueryMeta["getSnapshotTs"]>(() =>
        Assert.fail("Unexpected getSnapshotTs"),
      );
      const getTransactionMetrics = Spy.make<
        QueryMeta["getTransactionMetrics"]
      >(() => Assert.fail("Unexpected getTransactionMetrics"));
      const read = Spy.make<() => CommitTsPlaceholder>(() => commitTs);
      const vars = {
        get commitTs() {
          return read();
        },
      };

      yield* Effect.gen(function* () {
        const transaction = yield* TransactionMetadata.TransactionMetadata;
        expectTypeOf(transaction.commitTimestamp).toEqualTypeOf<
          Effect.Effect<
            CommitTsPlaceholder,
            never,
            MutationTransactionContext.MutationTransactionContext
          >
        >();
        Assert.strictEquals(Spy.calls(read).length, 0);
        const first = yield* transaction.commitTimestamp;
        Assert.strictEquals(first, commitTs);
        const second = yield* transaction.commitTimestamp;
        Assert.strictEquals(second, commitTs);
        Assert.strictEquals(Spy.calls(read).length, 2);
        Assert.strictEquals(Spy.calls(getSnapshotTs).length, 0);
        Assert.strictEquals(Spy.calls(getTransactionMetrics).length, 0);
      }).pipe(
        Effect.provide([
          TransactionMetadata.layer({ getSnapshotTs, getTransactionMetrics }),
          MutationTransactionContext.layer({
            runQuery: () => Assert.fail("Unexpected runQuery call"),
            runMutation: () => Assert.fail("Unexpected runMutation call"),
            db: { vars },
          }),
        ]),
      );
    });
  });
});
