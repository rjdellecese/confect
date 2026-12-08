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

If you provide `TransactionMetadata` yourself, such as in a test layer, build it with `TransactionMetadata.of`. Pass `metrics` and `snapshotTimestamp`, and `of` derives the deprecated getters and a `commitTimestamp` that reads the running mutation's placeholder. A service written with `getMetrics` and `getSnapshotTs` still works through `of`, which derives the new members from them:

```ts
const transaction = TransactionMetadata.of({
  metrics: Effect.succeed(metrics),
  snapshotTimestamp: Effect.succeed(1_800_000_000_000_000_000n),
});
```

Without `of`, nothing is derived: a plain record passed to `Layer.succeed` must list every member, the deprecated getters included, and a `Layer.mock(TransactionMetadata)` double needs every name its callers read.
