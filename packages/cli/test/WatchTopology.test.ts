import { Assert, Test } from "effect/testing";
import * as EntryPoint from "@confect/cli/EntryPoint";
import * as WatchTopology from "@confect/cli/WatchTopology";
import * as SyncState from "@confect/cli/SyncState";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";

export default Test.root("WatchTopology")(function* () {
  yield* Test.test(
    "gates targeted invalidations without losing concurrent or full work",
  )(function* () {
    const spec = EntryPoint.parse("notes.spec.ts");
    const impl = EntryPoint.parse("other.impl.ts");
    Assert.ok(spec._tag === "Some");
    Assert.ok(impl._tag === "Some");
    const pending = yield* Ref.make(SyncState.empty);
    const topology = yield* WatchTopology.make(pending);
    const initial = yield* Deferred.make<void>();
    yield* Deferred.succeed(initial, undefined);
    yield* topology.reconcile(0, initial);
    yield* topology.invalidateEntry(spec.value);
    yield* topology.invalidateEntry(impl.value);
    const taken = yield* Deferred.make<void>();
    const consumer = yield* topology.takePending.pipe(
      Effect.tap(() => Deferred.succeed(taken, undefined)),
      Effect.forkScoped,
    );
    yield* topology.reconcile(1, initial);
    yield* Effect.yieldNow;
    const done = yield* Deferred.isDone(taken);
    Assert.strictEquals(done, false);
    yield* topology.reconcile(2, initial);
    const joined = yield* Fiber.join(consumer);
    Assert.equals(
      joined,
      SyncState.add(SyncState.empty, [spec.value, impl.value]),
    );
    yield* topology.invalidate;
    yield* topology.invalidateEntry(spec.value);
    yield* topology.reconcile(4, initial);
    Assert.strictEquals((yield* topology.takePending).work._tag, "Full");
    const current = yield* Ref.get(pending);
    Assert.equals(current, SyncState.empty);
  });

  yield* Test.test(
    "waits for initial observation before consuming pending work",
  )(function* () {
    const pending = yield* Ref.make(SyncState.full(SyncState.empty));
    const topology = yield* WatchTopology.make(pending);
    const initial = yield* Deferred.make<void>();
    const taken = yield* Deferred.make<void>();
    const consumer = yield* topology.takePending.pipe(
      Effect.tap(() => Deferred.succeed(taken, undefined)),
      Effect.forkScoped,
    );
    yield* Effect.yieldNow;
    const done2 = yield* Deferred.isDone(taken);
    Assert.strictEquals(done2, false);
    yield* topology.reconcile(0, initial);
    yield* Effect.yieldNow;
    const done3 = yield* Deferred.isDone(taken);
    Assert.strictEquals(done3, false);
    yield* Deferred.succeed(initial, undefined);
    Assert.strictEquals((yield* Fiber.join(consumer)).work._tag, "Full");
    const current2 = yield* Ref.get(pending);
    Assert.equals(current2, SyncState.empty);
  });

  yield* Test.test(
    "rechecks topology invalidated while initial observation settles",
  )(function* () {
    const pending = yield* Ref.make(SyncState.full(SyncState.empty));
    const topology = yield* WatchTopology.make(pending);
    const oldInitial = yield* Deferred.make<void>();
    const initial = yield* Deferred.make<void>();
    const taken = yield* Deferred.make<void>();
    yield* topology.reconcile(0, oldInitial);
    const consumer = yield* topology.takePending.pipe(
      Effect.tap(() => Deferred.succeed(taken, undefined)),
      Effect.forkScoped,
    );
    yield* Effect.yieldNow;
    yield* topology.invalidate;
    yield* topology.invalidate;
    yield* Deferred.succeed(oldInitial, undefined);
    yield* topology.reconcile(0, oldInitial);
    yield* topology.reconcile(1, oldInitial);
    yield* Effect.yieldNow;
    const done4 = yield* Deferred.isDone(taken);
    Assert.strictEquals(done4, false);
    const actual = yield* topology.revision;
    Assert.strictEquals(actual, 2);
    yield* topology.reconcile(2, initial);
    yield* Effect.yieldNow;
    const done5 = yield* Deferred.isDone(taken);
    Assert.strictEquals(done5, false);
    yield* Deferred.succeed(initial, undefined);
    Assert.strictEquals((yield* Fiber.join(consumer)).work._tag, "Full");
  });

  yield* Test.test(
    "abandons a cancelled context's uncompleted observation gate",
  )(function* () {
    const pending = yield* Ref.make(SyncState.full(SyncState.empty));
    const topology = yield* WatchTopology.make(pending);
    const cancelled = yield* Deferred.make<void>();
    yield* topology.reconcile(0, cancelled);
    const consumer = yield* topology.takePending.pipe(Effect.forkScoped);
    yield* Effect.yieldNow;
    yield* topology.invalidate;
    const initial = yield* Deferred.make<void>();
    yield* Deferred.succeed(initial, undefined);
    yield* topology.reconcile(1, initial);
    Assert.strictEquals((yield* Fiber.join(consumer)).work._tag, "Full");
    const done6 = yield* Deferred.isDone(cancelled);
    Assert.strictEquals(done6, false);
    yield* Ref.update(pending, SyncState.full);
    Assert.strictEquals((yield* topology.takePending).work._tag, "Full");
    Assert.strictEquals((yield* topology.takePending).work._tag, "None");
  });

  yield* Test.test(
    "does not consume edits or strand waiters after interruption",
  )(function* () {
    const pending = yield* Ref.make(SyncState.full(SyncState.empty));
    const topology = yield* WatchTopology.make(pending);
    const initial = yield* Deferred.make<void>();
    yield* topology.reconcile(0, initial);
    const cancelled = yield* topology.takePending.pipe(Effect.forkScoped);
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(cancelled);
    Assert.strictEquals((yield* Ref.get(pending)).work._tag, "Full");
    yield* Deferred.succeed(initial, undefined);
    Assert.strictEquals((yield* topology.takePending).work._tag, "Full");
    yield* topology.invalidate;
    yield* topology.reconcile(1, initial);
    Assert.strictEquals((yield* topology.takePending).work._tag, "Full");
  });
});
