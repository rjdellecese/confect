/**
 * End-to-end test of Confect's query-cache contract, enforced by the constant
 * `Clock` that `RegisteredConvexFunction.queryFunction` provides. Asserts at
 * the cache layer that Effect's internal clock reads (log timestamps, spans)
 * don't trip `observed_time`—those queries stay cached across
 * `MAX_CACHE_AGE`—while explicit time reads (`Clock.currentTimeMillis` or a raw
 * `Date.now()` call) opt the query out and evict.
 */

import { Ref } from "@confect/core";
import { Assert, Test, TestServices } from "effect/testing";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

const { cacheControl, cacheStubbed, transactions } = refs.public.groups;
type CacheQuery =
  | (typeof cacheControl)[keyof typeof cacheControl]
  | (typeof cacheStubbed)[keyof typeof cacheStubbed];

export default Test.root({
  label: "convexQueryCacheBehavior",
  layer: TestServices.live,
})(function* () {
  yield* Test.suite({
    label: "Convex query cache behavior",
    shared: LocalBackend.layer,
  })(function* () {
    yield* Test.test({
      label:
        "evicts explicit clock and snapshot reads but retains time-independent queries",
      timeout: "30 seconds",
    })(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const read = (ref: CacheQuery) =>
        Effect.promise(() => client.query(Ref.getFunctionReference(ref), {}));
      const snapshots = Effect.all(
        {
          native: read(cacheControl.snapshot),
          confect: read(cacheStubbed.confectWithSnapshot),
          noTime: read(cacheStubbed.confectNoTime),
        },
        { concurrency: 1 },
      );
      const initialSnapshots = yield* snapshots;
      yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(transactions.seed), {
          caseId: "snapshot-cache",
          count: 1,
        }),
      );

      const cacheProbes = Effect.all(
        {
          nativeTime: read(cacheControl.control),
          rawTime: read(cacheStubbed.confectWithRawDateNow),
          clock: read(cacheStubbed.confectWithClock),
          span: read(cacheStubbed.confectWithSpan),
          log: read(cacheStubbed.confectWithLog),
        },
        { concurrency: 1 },
      );
      const before = yield* cacheProbes;
      yield* LocalBackend.maxCacheAge.pipe(
        Duration.sum(Duration.seconds(1)),
        Effect.sleep,
      );
      const after = yield* cacheProbes;
      const afterSnapshots = yield* snapshots;

      for (const key of ["nativeTime", "rawTime", "clock"] as const) {
        Assert.notStrictEquals(after[key], before[key], key);
      }
      for (const key of ["span", "log"] as const) {
        Assert.strictEquals(after[key], before[key], key);
      }
      Assert.isTrue(afterSnapshots.native > initialSnapshots.native);
      Assert.isTrue(afterSnapshots.confect > initialSnapshots.confect);
      Assert.strictEquals(afterSnapshots.noTime, initialSnapshots.noTime);
    });
  });
});
