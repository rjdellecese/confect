---
"@confect/server": minor
---

`TransactionMetadata` now exposes its readings as Effects you yield directly: `metrics` and `snapshotTimestamp`, alongside the new `commitTimestamp`. `getMetrics()` and `getSnapshotTs()` still work but are deprecated.

**Before:**

```ts
const readings = Effect.gen(function* () {
  const transaction = yield* TransactionMetadata;
  const metrics = yield* transaction.getMetrics();
  const snapshot = yield* transaction.getSnapshotTs();
  return { metrics, snapshot };
});
```

**After:**

```ts
const readings = Effect.gen(function* () {
  const transaction = yield* TransactionMetadata;
  const metrics = yield* transaction.metrics;
  const snapshot = yield* transaction.snapshotTimestamp;
  return { metrics, snapshot };
});
```

If you construct a `TransactionMetadata` service value yourself, such as in a test layer, add `metrics`, `snapshotTimestamp` and `commitTimestamp` to it. Keep `getMetrics` and `getSnapshotTs` until they are removed; each can return the matching new member.
