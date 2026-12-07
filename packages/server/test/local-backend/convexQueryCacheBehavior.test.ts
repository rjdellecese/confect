/**
 * End-to-end test of Confect's query-cache contract, enforced by the constant
 * `Clock` that `RegisteredConvexFunction.queryFunction` provides. Asserts at
 * the cache layer that Effect's internal clock reads (log timestamps, spans)
 * don't trip `observed_time`—those queries stay cached across
 * `MAX_CACHE_AGE`—while explicit time reads (`Clock.currentTimeMillis` or a raw
 * `Date.now()` call) opt the query out and evict.
 */

import { Ref } from "@confect/core";
import { assert, expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

const { cacheControl, cacheStubbed, transactions } = refs.public.groups;
type CacheQuery =
  | (typeof cacheControl)[keyof typeof cacheControl]
  | (typeof cacheStubbed)[keyof typeof cacheStubbed];

layer(LocalBackend.layer, {
  timeout: "120 seconds",
  excludeTestServices: true,
})("Convex query cache behavior", (it) => {
  it.effect(
    "evicts explicit clock and snapshot reads but retains time-independent queries",
    () =>
      Effect.gen(function* () {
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
          assert.notStrictEqual(after[key], before[key], key);
        }
        for (const key of ["span", "log"] as const) {
          assert.strictEqual(after[key], before[key], key);
        }
        expect(afterSnapshots.native).toBeGreaterThan(initialSnapshots.native);
        expect(afterSnapshots.confect).toBeGreaterThan(
          initialSnapshots.confect,
        );
        expect(afterSnapshots.noTime).toBe(initialSnapshots.noTime);
      }),
    30_000,
  );
});
