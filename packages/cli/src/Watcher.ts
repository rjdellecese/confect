import * as String from "effect/String";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashSet from "effect/HashSet";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as BundleRequire from "bundle-require";
import * as esbuild from "esbuild";
import * as Bundler from "./Bundler";
import * as PackageSelfReference from "./PackageSelfReference";
import * as TypeScriptConfig from "./TypeScriptConfig";
import * as WatchBuild from "./WatchBuild";
import * as WatchTopology from "./WatchTopology";
import * as SyncState from "./SyncState";
import type { Pending } from "./SyncState";
import * as EntryPoint from "./EntryPoint";
import type { EntryPoint as Entry } from "./EntryPoint";
import { ConfectDirectory } from "./ConfectDirectory";
import { CONVEX_CONFIG_FILENAME } from "./ConvexConfig";
import { ConvexDirectory } from "./ConvexDirectory";
import { ProjectRoot } from "./ProjectRoot";

const COALESCE_QUIESCENCE = Duration.millis(300);

// Upper bound on `drainUntilQuiescent` so a pathological infinite
// signal stream can't pin the sync loop forever.
const COALESCE_MAX_WAIT = Duration.seconds(5);

interface WatchGroup {
  readonly key: string;
  readonly initial: Deferred.Deferred<void>;
  readonly context: esbuild.BuildContext;
  readonly identifyRequest: (
    promise: Promise<esbuild.BuildResult>,
  ) => WatchBuild.RequestId;
  readonly progress: Ref.Ref<WatchBuild.Progress>;
  readonly verifyInputs: (
    snapshot: WatchBuild.Snapshot,
  ) => ReturnType<typeof WatchBuild.verifyInputs>;
}

interface ConfiguredEntry {
  readonly entry: Entry;
  readonly config: Option.Option<TypeScriptConfig.TypeScriptConfig>;
  readonly key: string;
}

type WatcherLifecycle = Data.TaggedEnum<{
  Uninitialized: object;
  Empty: object;
  Active: {
    readonly initial: Deferred.Deferred<void>;
    readonly key: string;
    readonly scope: Scope.Closeable;
    readonly entries: Array.NonEmptyReadonlyArray<Entry>;
    readonly groups: Array.NonEmptyReadonlyArray<WatchGroup>;
  };
}>;
const WatcherLifecycle = Data.taggedEnum<WatcherLifecycle>();

interface State {
  readonly lifecycle: Ref.Ref<WatcherLifecycle>;
  readonly observation: Ref.Ref<HashMap.HashMap<string, WatchBuild.State>>;
  readonly lock: Semaphore.Semaphore;
  readonly topology: WatchTopology.WatchTopology;
}

type RefreshOutcome = Data.TaggedEnum<{
  Empty: object;
  Observed: { readonly outcome: WatchBuild.Outcome };
}>;
const RefreshOutcome = Data.taggedEnum<RefreshOutcome>();

/**
 * @internal
 */
export const isRefreshSuccessful = (outcome: RefreshOutcome): boolean =>
  RefreshOutcome.$match(outcome, {
    Empty: () => true,
    Observed: ({ outcome: observed }) =>
      WatchBuild.Outcome.$match(observed, {
        Succeeded: () => true,
        Failed: () => false,
      }),
  });

const OperationErrorTypeId = "~@confect/cli/Watcher/OperationError";

export class OperationError extends Schema.TaggedError<OperationError>()(
  "WatcherOperationError",
  {
    operation: Schema.Literals([
      "create",
      "watch",
      "rebuild",
      "dispose",
      "refresh",
    ]),
    cause: Schema.Unknown,
  },
) {
  /**
   * Marks this value as a watcher operation error for runtime guards.
   */
  readonly [OperationErrorTypeId] = OperationErrorTypeId;

  /**
   * Returns `true` when the value is an `OperationError`.
   */
  static is(u: unknown): u is OperationError {
    return Predicate.hasProperty(u, OperationErrorTypeId);
  }
}

export const ReportedBuildFailure = Schema.Struct({
  errors: Schema.NonEmptyArray(Schema.Struct({ text: Schema.String })),
});

/**
 * @internal
 */
export const make = Effect.fnUntraced(function* () {
  const signal = yield* Queue.sliding<void>(1);
  const pendingRef = yield* Ref.make<Pending>(SyncState.empty);
  const restartQueue = yield* Queue.sliding<void>(1);
  const edits = yield* Queue.unbounded<string>();
  const state: State = {
    lifecycle: yield* Ref.make<WatcherLifecycle>(
      WatcherLifecycle.Uninitialized(),
    ),
    observation: yield* Ref.make(HashMap.empty<string, WatchBuild.State>()),
    lock: yield* Semaphore.make(1),
    topology: yield* WatchTopology.make(pendingRef),
  };
  const restartWith = (invalidation: Effect.Effect<void>) =>
    invalidation.pipe(
      Effect.andThen(Queue.offer(restartQueue, undefined)),
      Effect.andThen(Queue.offer(signal, undefined)),
    );
  const restart = restartWith(state.topology.invalidate);
  const restartEntry = (entry: EntryPoint.Kind) =>
    restartWith(state.topology.invalidateEntry(entry));
  return {
    run: Effect.all(
      [
        Effect.scoped(
          entryPointsWatcher(signal, pendingRef, restartQueue, state),
        ),
        confectStructureWatcher(
          signal,
          pendingRef,
          restart,
          restartEntry,
          (file) => Queue.offer(edits, file),
        ),
        convexConfigStructureWatcher(restart),
        Effect.scoped(rebuildOnEdit(edits, state)),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.asVoid),
    refresh: refresh(state),
    next: Queue.take(signal).pipe(
      Effect.andThen(
        drainUntilQuiescent(signal, COALESCE_QUIESCENCE, COALESCE_MAX_WAIT),
      ),
      Effect.andThen(state.topology.takePending),
      Effect.onInterrupt(() => Queue.offer(signal, undefined)),
    ),
    pending: Ref.get(pendingRef),
    requestRetry: Ref.update(pendingRef, SyncState.full).pipe(
      Effect.andThen(Queue.offer(signal, undefined)),
      Effect.asVoid,
    ),
    diagnostics: Ref.get(state.observation).pipe(
      Effect.map((observations) =>
        Array.reduce(
          HashMap.values(observations),
          {
            errors: [] as ReadonlyArray<esbuild.Message>,
            warnings: [] as ReadonlyArray<esbuild.Message>,
          },
          (combined, observation) => {
            const diagnostic = WatchBuild.diagnostics(observation);
            return {
              errors: [...combined.errors, ...diagnostic.errors],
              warnings: [...combined.warnings, ...diagnostic.warnings],
            };
          },
        ),
      ),
    ),
  } as const;
});

export type Watcher = Effect.Success<ReturnType<typeof make>>;

const drainUntilQuiescent = Effect.fnUntraced(function* (
  signal: Queue.Queue<void>,
  quiescence: Duration.Duration,
  maxWait: Duration.Duration,
) {
  const start = yield* Clock.currentTimeMillis;
  const maxMillis = Duration.toMillis(maxWait);
  const loop: Effect.Effect<void> = Effect.gen(function* () {
    yield* Effect.sleep(quiescence);
    const drained = yield* Queue.clear(signal);
    if (drained.length === 0) {
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    if (now - start < maxMillis) {
      yield* loop;
    }
  });
  yield* loop;
});

const esbuildOptions = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  digest: Digest.Digest["Service"],
  projectRoot: string,
  generatedDirectory: string,
  entries: ReadonlyArray<Entry>,
  notExternal: ReadonlyArray<string | RegExp>,
  config: Option.Option<TypeScriptConfig.TypeScriptConfig>,
  stateRef: Ref.Ref<HashMap.HashMap<string, WatchBuild.State>>,
  captureRef: Ref.Ref<WatchBuild.Capture>,
  progressRef: Ref.Ref<WatchBuild.Progress>,
  signal: Queue.Queue<void>,
  pendingRef: Ref.Ref<Pending>,
  initial: Deferred.Deferred<void>,
): esbuild.BuildOptions => {
  const JsonString = Schema.fromJsonString(Schema.String);
  const groupKey = Option.match(config, {
    onNone: () => "",
    onSome: (selected) => selected.path,
  });
  return {
    ...TypeScriptConfig.buildOptions(config),
    absWorkingDir: projectRoot,
    stdin: {
      contents: Array.join(
        Array.map(
          entries,
          (entry) =>
            `import ${Result.getOrThrow(Schema.encodeResult(JsonString)(entry.absolutePath))};`,
        ),
        "\n",
      ),
      resolveDir: projectRoot,
      sourcefile: "confect-watch.ts",
      loader: "ts",
    },
    bundle: true,
    write: false,
    metafile: true,
    platform: "node",
    format: "esm",
    logLevel: "silent",
    plugins: [
      Bundler.bundleWorkspacePlugin(path, fs, notExternal),
      BundleRequire.externalPlugin({ notExternal: [...notExternal] }),
      {
        name: "notify-rebuild",
        setup(build) {
          build.onStart(() =>
            Effect.runPromise(
              Effect.gen(function* () {
                yield* Ref.update(progressRef, WatchBuild.start);
                yield* Ref.set(captureRef, WatchBuild.emptyCapture);
              }).pipe(Effect.as(undefined)),
            ),
          );
          build.onLoad({ filter: /.*/ }, (args) =>
            Effect.runPromise(
              Effect.gen(function* () {
                const fingerprint = yield* fs.readFile(args.path).pipe(
                  Effect.flatMap((contents) =>
                    digest.digest(Digest.sha256, contents),
                  ),
                  Effect.map(Hex.encode),
                  Effect.result,
                );
                yield* Ref.update(captureRef, (capture) =>
                  Result.isSuccess(fingerprint)
                    ? {
                        ...capture,
                        fingerprints: HashMap.set(
                          capture.fingerprints,
                          args.path,
                          fingerprint.success,
                        ),
                      }
                    : {
                        ...capture,
                        failures: HashMap.set(
                          capture.failures,
                          args.path,
                          WatchBuild.Failure.InputCaptureFailed({
                            file: args.path,
                            cause: fingerprint.failure,
                          }),
                        ),
                      },
                );
              }).pipe(Effect.as(undefined)),
            ),
          );
          build.onEnd((result) =>
            Effect.runPromise(
              Effect.gen(function* () {
                const { generation } = yield* Ref.get(progressRef);
                const observations = yield* Ref.get(stateRef);
                const previous = Option.getOrElse(
                  HashMap.get(observations, groupKey),
                  WatchBuild.State.Initial,
                );
                const captured = yield* Ref.get(captureRef);
                const capture = yield* WatchBuild.confirmCapture(
                  captured,
                  fs,
                  digest,
                );
                const outcome = yield* WatchBuild.parse(
                  result,
                  capture,
                  (file) => path.resolve(projectRoot, file),
                  digest,
                );
                const current = WatchBuild.observe(previous, outcome);
                yield* Ref.update(stateRef, HashMap.set(groupKey, current));
                const change = WatchBuild.diff(
                  previous,
                  current,
                  generatedDirectory + path.sep,
                );
                yield* Ref.update(pendingRef, (pending) =>
                  WatchBuild.Change.$match(change, {
                    Full: () => SyncState.add(pending, entries, true),
                    Affected: ({ paths }) =>
                      SyncState.add(
                        pending,
                        Array.filter(entries, (entry) =>
                          HashSet.has(paths, entry.inputPath),
                        ),
                      ),
                    Recovered: ({ paths }) =>
                      SyncState.reconcile(
                        SyncState.add(
                          pending,
                          Array.filter(entries, (entry) =>
                            HashSet.has(paths, entry.inputPath),
                          ),
                        ),
                      ),
                  }),
                );
                yield* Queue.offer(signal, undefined);
                yield* Ref.update(progressRef, (progress) =>
                  WatchBuild.complete(progress, { generation, outcome }),
                );
                yield* Deferred.succeed(initial, undefined);
              }),
            ),
          );
        },
      },
    ],
  };
};

const entryPointsWatcher = Effect.fnUntraced(function* (
  signal: Queue.Queue<void>,
  pendingRef: Ref.Ref<Pending>,
  restartQueue: Queue.Queue<void>,
  watcher: State,
) {
  const parentScope = yield* Effect.scope;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const projectRoot = yield* ProjectRoot.get;
  const confectDirectory = yield* ConfectDirectory.get;
  const realConfectDirectory = yield* fs.realPath(confectDirectory);
  const generatedDirectory = path.join(realConfectDirectory, "_generated");
  const cryptoContext = yield* Layer.build(NodeCrypto.layerDigest);
  const digest = Context.get(cryptoContext, Digest.Digest);
  const completedInitial = Deferred.make<void>().pipe(
    Effect.tap((initial) => Deferred.succeed(initial, undefined)),
  );

  const sync = Effect.gen(function* () {
    const revision = yield* watcher.topology.revision;
    const current = yield* Ref.get(watcher.lifecycle);
    const entries = yield* EntryPoint.discover;
    const desiredPaths = HashSet.fromIterable(
      Array.map(entries, (entry) => entry.absolutePath),
    );
    const key = pipe(
      Array.fromIterable(desiredPaths),
      Array.sort(Order.String),
      Array.join("\n"),
    );
    const unchanged = WatcherLifecycle.$match(current, {
      Uninitialized: () => false,
      Empty: () => entries.length === 0,
      Active: ({ key: previousKey }) => previousKey === key,
    });
    if (unchanged) {
      const initial = yield* WatcherLifecycle.$match(current, {
        Uninitialized: () => completedInitial,
        Empty: () => completedInitial,
        Active: ({ initial: activeInitial }) => Effect.succeed(activeInitial),
      });
      yield* watcher.topology.reconcile(revision, initial);
      return;
    }
    yield* WatcherLifecycle.$match(current, {
      Uninitialized: () => Effect.void,
      Empty: () => Ref.update(pendingRef, SyncState.full),
      Active: ({ entries: previousEntries, scope }) =>
        Effect.gen(function* () {
          const removedOptional = Array.filter(
            previousEntries,
            (entry) =>
              EntryPoint.isOptional(entry) &&
              !HashSet.has(desiredPaths, entry.absolutePath),
          );
          yield* Ref.update(pendingRef, (pending) =>
            SyncState.add(SyncState.full(pending), removedOptional),
          );
          yield* Scope.close(scope, Exit.void);
        }),
    });
    yield* Ref.set(watcher.lifecycle, WatcherLifecycle.Uninitialized());
    yield* Ref.set(watcher.observation, HashMap.empty());
    if (!Array.isReadonlyArrayNonEmpty(entries)) {
      yield* Ref.set(watcher.lifecycle, WatcherLifecycle.Empty());
      yield* Ref.update(pendingRef, SyncState.full);
      yield* Queue.offer(signal, undefined);
      const initial = yield* completedInitial;
      yield* watcher.topology.reconcile(revision, initial);
      return;
    }

    const scope = yield* Scope.fork(parentScope, "sequential");
    const configs = yield* Cache.make({
      capacity: entries.length,
      lookup: TypeScriptConfig.discover,
    });
    const configured = yield* Effect.forEach(
      entries,
      (entry) =>
        Effect.map(
          Cache.get(configs, path.dirname(entry.absolutePath)),
          (config) => ({
            entry,
            config,
            key: Option.match(config, {
              onNone: () => "",
              onSome: (selected) => selected.path,
            }),
          }),
        ),
      { concurrency: 1 },
    ).pipe(
      Effect.mapError((cause) =>
        OperationError.make({ operation: "create", cause }),
      ),
    );
    const partitions = Array.groupWith(
      Array.sort(
        configured,
        Order.mapInput(
          Order.String,
          (selected: ConfiguredEntry) => selected.key,
        ),
      ),
      (left, right) => left.key === right.key,
    );
    const groups = yield* Effect.forEach(
      partitions,
      (partition) =>
        Effect.gen(function* () {
          const config = Array.headNonEmpty(partition).config;
          const groupEntries = Array.map(
            partition,
            (selected) => selected.entry,
          );
          const captureRef = yield* Ref.make(WatchBuild.emptyCapture);
          const progress = yield* Ref.make(WatchBuild.initialProgress);
          const initial = yield* Deferred.make<void>();
          const selfReferences = yield* Effect.forEach(
            Array.dedupe(
              Array.map(groupEntries, (entry) =>
                path.dirname(entry.absolutePath),
              ),
            ),
            PackageSelfReference.discover,
            { concurrency: 1 },
          ).pipe(
            Effect.mapError((cause) =>
              OperationError.make({ operation: "create", cause }),
            ),
          );
          const notExternal = [
            ...TypeScriptConfig.aliasPatterns(config),
            ...Array.getSomes(selfReferences),
          ];
          const context = yield* Effect.acquireRelease(
            Effect.tryPromise({
              try: () =>
                esbuild.context(
                  esbuildOptions(
                    path,
                    fs,
                    digest,
                    projectRoot,
                    generatedDirectory,
                    groupEntries,
                    notExternal,
                    config,
                    watcher.observation,
                    captureRef,
                    progress,
                    signal,
                    pendingRef,
                    initial,
                  ),
                ),
              catch: (cause) =>
                OperationError.make({ operation: "create", cause }),
            }),
            (ctx) =>
              Effect.tryPromise({
                try: () => ctx.dispose(),
                catch: (cause) =>
                  OperationError.make({ operation: "dispose", cause }),
              }).pipe(Effect.orDie),
          ).pipe(Scope.provide(scope));
          const requestIds = new WeakMap<
            Promise<esbuild.BuildResult>,
            WatchBuild.RequestId
          >();
          return {
            key: Array.headNonEmpty(partition).key,
            initial,
            context,
            identifyRequest: (promise) => {
              const existing = requestIds.get(promise);
              if (existing !== undefined) {
                return existing;
              }
              const id = WatchBuild.makeRequestId();
              requestIds.set(promise, id);
              return id;
            },
            progress,
            verifyInputs: (snapshot) =>
              WatchBuild.verifyInputs(snapshot, fs, digest),
          } satisfies WatchGroup;
        }),
      { concurrency: 1 },
    );
    const initial = yield* Deferred.make<void>();
    yield* Ref.set(
      watcher.lifecycle,
      WatcherLifecycle.Active({ initial, key, scope, entries, groups }),
    );
    yield* Effect.forEach(
      groups,
      ({ context }) =>
        Effect.tryPromise({
          try: () => context.watch(),
          catch: (cause) => OperationError.make({ operation: "watch", cause }),
        }),
      { concurrency: 1 },
    );
    yield* Effect.forEach(groups, (group) => Deferred.await(group.initial), {
      concurrency: 1,
    }).pipe(
      Effect.andThen(Deferred.succeed(initial, undefined)),
      Effect.forkIn(scope),
    );
    yield* watcher.topology.reconcile(revision, initial);
  }).pipe(Semaphore.withPermit(watcher.lock));

  yield* sync;
  return yield* Effect.forever(
    Queue.take(restartQueue).pipe(Effect.andThen(sync)),
  );
});

const refresh = Effect.fnUntraced(function* (watcher: State) {
  return yield* watcher.lock.withPermit(
    Effect.gen(function* () {
      const current = yield* Ref.get(watcher.lifecycle);
      return yield* WatcherLifecycle.$match(current, {
        Empty: () => Effect.succeed(RefreshOutcome.Empty()),
        Uninitialized: () =>
          Effect.fail(
            OperationError.make({
              operation: "refresh",
              cause: "The dependency watcher is not initialized",
            }),
          ),
        Active: ({ groups }) =>
          Effect.gen(function* () {
            const outcomes = yield* Effect.forEach(groups, refreshGroup, {
              concurrency: 1,
            });
            if (groups.length > 1) {
              const unchanged = yield* Effect.forEach(
                Array.zip(groups, outcomes),
                ([group, outcome]) =>
                  WatchBuild.Outcome.$match(outcome, {
                    Failed: () => Effect.succeed(true),
                    Succeeded: ({ snapshot }) =>
                      group.verifyInputs(snapshot).pipe(
                        Effect.mapError(({ cause }) =>
                          OperationError.make({
                            operation: "refresh",
                            cause,
                          }),
                        ),
                      ),
                  }),
                { concurrency: 1 },
              );
              if (!Array.every(unchanged, (matches) => matches)) {
                return Option.none<RefreshOutcome>();
              }
            }
            return Option.some(
              RefreshOutcome.Observed({
                outcome: WatchBuild.combine(outcomes),
              }),
            );
          }).pipe(
            Effect.repeat({ while: Option.isNone<RefreshOutcome> }),
            Effect.flatMap((outcome) =>
              Effect.fromOption(outcome).pipe(Effect.orDie),
            ),
          ),
      });
    }),
  );
});

const refreshGroup = Effect.fnUntraced(function* ({
  context,
  identifyRequest,
  progress,
  verifyInputs,
}: WatchGroup) {
  const effectContext = yield* Effect.context();
  const runSync = Effect.runSyncWith(effectContext);
  const previousProgress = yield* Ref.get(progress);
  const barrier = WatchBuild.captureBarrier(previousProgress);
  const rebuild = Effect.gen(function* () {
    const built = yield* Effect.tryPromise({
      try: () => {
        const promise = context.rebuild();
        runSync(
          Ref.update(progress, (currentProgress) =>
            WatchBuild.request(currentProgress, identifyRequest(promise)),
          ),
        );
        return promise;
      },
      catch: (cause) => OperationError.make({ operation: "rebuild", cause }),
    }).pipe(Effect.result);
    const currentProgress = yield* Ref.get(progress);
    const completed = WatchBuild.getCompletion(currentProgress);
    if (Result.isFailure(built)) {
      const rejected = Schema.decodeUnknownOption(ReportedBuildFailure)(
        built.failure.cause,
      );
      if (Option.isNone(rejected)) {
        return yield* built.failure;
      }
      if (WatchBuild.joinedWithoutCompletion(currentProgress)) {
        return Option.none<WatchBuild.Completion>();
      }
      if (
        Option.isNone(completed) ||
        !WatchBuild.Outcome.$is("Failed")(completed.value.outcome)
      ) {
        return yield* OperationError.make({
          operation: "rebuild",
          cause: rejected.value.errors,
        });
      }
    }
    if (WatchBuild.joinedWithoutCompletion(currentProgress)) {
      return Option.none<WatchBuild.Completion>();
    }
    const observed = yield* Effect.fromOption(completed).pipe(
      Effect.mapError(() =>
        OperationError.make({
          operation: "rebuild",
          cause: "esbuild completed without a build observation",
        }),
      ),
    );
    if (
      WatchBuild.isFresh(barrier, observed) &&
      WatchBuild.Outcome.$is("Succeeded")(observed.outcome)
    ) {
      if (!HashSet.isEmpty(observed.outcome.snapshot.unstable)) {
        return Option.none<WatchBuild.Completion>();
      }
      const unchanged = yield* verifyInputs(observed.outcome.snapshot).pipe(
        Effect.mapError(({ cause }) =>
          OperationError.make({ operation: "refresh", cause }),
        ),
      );
      if (!unchanged) {
        return Option.none<WatchBuild.Completion>();
      }
    }
    return Option.some(observed);
  }).pipe(Effect.ensuring(Ref.update(progress, WatchBuild.endRequest)));
  const completed = yield* rebuild.pipe(
    Effect.repeat({
      while: (observed) =>
        Option.isNone(observed) || !WatchBuild.isFresh(barrier, observed.value),
    }),
    Effect.flatMap((observed) =>
      Effect.fromOption(observed).pipe(Effect.orDie),
    ),
  );
  return completed.outcome;
});

const rebuild = ({ context }: WatchGroup) =>
  Effect.tryPromise({
    try: () => context.rebuild(),
    catch: (cause) => OperationError.make({ operation: "rebuild", cause }),
  }).pipe(Effect.ignore);

/**
 * Rebuilds an active esbuild context as soon as the confect directory reports
 * that a file its last build read now has other contents. esbuild's own watch
 * finds the same edit by polling, which can take seconds in a large project; it
 * still covers every input outside the confect directory and every change to
 * import resolution. A rebuild hands esbuild the new contents, so its polling
 * does not build the same edit again, and an edit reported twice, or reported
 * again after the rebuild that read it, causes no further rebuild.
 */
const rebuildOnEdit = Effect.fnUntraced(function* (
  edits: Queue.Queue<string>,
  watcher: State,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const realConfectDirectory = yield* fs.realPath(confectDirectory);
  const cryptoContext = yield* Layer.build(NodeCrypto.layerDigest);
  const digest = Context.get(cryptoContext, Digest.Digest);
  const changedSinceLastBuild = (
    group: WatchGroup,
    files: ReadonlyArray<string>,
  ) =>
    Ref.get(watcher.observation).pipe(
      Effect.map(HashMap.get(group.key)),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeed(false),
          onSome: (observation) =>
            Effect.findFirst(files, (file) =>
              WatchBuild.changedSince(
                WatchBuild.fingerprints(observation),
                path.join(realConfectDirectory, file),
                fs,
                digest,
              ),
            ).pipe(Effect.map(Option.isSome)),
        }),
      ),
    );
  const rebuildChanged = (files: ReadonlyArray<string>) =>
    Ref.get(watcher.lifecycle).pipe(
      Effect.flatMap(
        WatcherLifecycle.$match({
          Uninitialized: () => Effect.void,
          Empty: () => Effect.void,
          Active: ({ groups }) =>
            Effect.forEach(
              groups,
              (group) =>
                Effect.flatMap(changedSinceLastBuild(group, files), (changed) =>
                  changed ? rebuild(group) : Effect.void,
                ),
              { concurrency: 1, discard: true },
            ),
        }),
      ),
    );
  return yield* Queue.takeAll(edits).pipe(
    Effect.map(Array.dedupe),
    Effect.flatMap(rebuildChanged),
    Effect.forever,
  );
});

const confectStructureWatcher = Effect.fnUntraced(function* (
  signal: Queue.Queue<void>,
  pendingRef: Ref.Ref<Pending>,
  restart: Effect.Effect<unknown>,
  restartEntry: (entry: EntryPoint.Kind) => Effect.Effect<unknown>,
  edited: (file: string) => Effect.Effect<unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const removedDirectory = Schema.Struct({
    code: Schema.Literal("ENOENT"),
    syscall: Schema.Literal("scandir"),
    path: Schema.String,
  });

  yield* pipe(
    fs.watch(confectDirectory, { recursive: true }),
    Stream.runForEach((event) => {
      const relativePath = path.relative(
        confectDirectory,
        path.resolve(confectDirectory, event.path),
      );
      return Effect.andThen(
        isSourceFile(relativePath) ? edited(relativePath) : Effect.void,
        handleConfectChange({
          relativePath,
          eventTag: event._tag,
          signal,
          pendingRef,
          restart,
          restartEntry,
        }),
      );
    }),
    Effect.retry({
      schedule: Schedule.spaced("10 millis"),
      while: (error) =>
        Effect.gen(function* () {
          const removed = Schema.decodeUnknownOption(removedDirectory)(
            error.reason.cause,
          );
          if (Option.isNone(removed)) {
            return false;
          }
          const relative = path.relative(confectDirectory, removed.value.path);
          if (
            relative === "" ||
            relative === ".." ||
            String.startsWith(`..${path.sep}`)(relative) ||
            path.isAbsolute(relative)
          ) {
            return false;
          }
          if (
            !(yield* fs
              .exists(confectDirectory)
              .pipe(Effect.orElseSucceed(() => false)))
          ) {
            return false;
          }
          yield* restart;
          return true;
        }),
    }),
  );
});

/**
 * Non-recursive `fs.watch` on the convex directory, reacting only to
 * `convex.config.ts`. Recursion is deliberately avoided: codegen (Confect's and
 * Convex's) writes into `convex/` and `convex/_generated/` constantly, and
 * reacting to those writes would loop. Create/Remove offers to `restartQueue`
 * so the entry-point watcher set picks up (or drops) the config's esbuild
 * watcher.
 */
const convexConfigStructureWatcher = Effect.fnUntraced(function* (
  restart: Effect.Effect<unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const convexDirectory = yield* ConvexDirectory.get;

  yield* pipe(
    fs.watch(convexDirectory),
    Stream.runForEach((event) => {
      if (
        path.relative(convexDirectory, event.path) !== CONVEX_CONFIG_FILENAME
      ) {
        return Effect.void;
      }
      return Match.value(event).pipe(
        Match.tag("Update", () => Effect.void),
        Match.tag("Create", "Remove", () => restart),
        Match.exhaustive,
      );
    }),
  );
});

const flipDirtyAndSignal = (
  pendingRef: Ref.Ref<Pending>,
  signal: Queue.Queue<void>,
  restart: Effect.Effect<unknown>,
  isLifecycleChange: boolean,
) =>
  isLifecycleChange
    ? restart
    : Ref.update(pendingRef, SyncState.full).pipe(
        Effect.andThen(Queue.offer(signal, undefined)),
      );

/**
 * Whether a path under the confect directory is a TypeScript source the user
 * edits, rather than generated output.
 */
const isSourceFile = (relativePath: string): boolean =>
  !String.split(/[/\\]/)(relativePath).includes("_generated") &&
  String.endsWith(".ts")(relativePath);

const handleConfectChange = ({
  relativePath,
  eventTag,
  signal,
  pendingRef,
  restart,
  restartEntry,
}: {
  relativePath: string;
  eventTag: "Create" | "Update" | "Remove";
  signal: Queue.Queue<void>;
  pendingRef: Ref.Ref<Pending>;
  restart: Effect.Effect<unknown>;
  restartEntry: (entry: EntryPoint.Kind) => Effect.Effect<unknown>;
}) => {
  if (!isSourceFile(relativePath)) {
    return Effect.void;
  }

  const isLifecycleChange = Match.value(eventTag).pipe(
    Match.when("Update", () => false),
    Match.whenOr("Create", "Remove", () => true),
    Match.exhaustive,
  );

  const entry = EntryPoint.parse(relativePath);
  if (Option.isSome(entry)) {
    return isLifecycleChange ? restartEntry(entry.value) : Effect.void;
  }

  // A stray `confect/schema.ts` (now codegen-owned at
  // `_generated/schema.ts`) shouldn't exist; flagging it here ensures the
  // next codegen pass surfaces the migration error
  // (`LegacySchemaFileError`) instead of silently ignoring the file.
  if (relativePath === "schema.ts") {
    return flipDirtyAndSignal(pendingRef, signal, restart, isLifecycleChange);
  }

  // Any other `.ts` under `confect/` (helpers like `tables/notes.ts`).
  // Updates to such files reach the build through `edited` and esbuild's
  // watch; the onEnd of whichever context imports them flips the right flag.
  // Creates are our safety net: when a previously-missing import is added,
  // esbuild may not have its parent directory on a poll path, so we
  // re-run codegen on Create here.
  return Match.value(eventTag).pipe(
    Match.when("Create", () =>
      flipDirtyAndSignal(pendingRef, signal, restart, false),
    ),
    Match.whenOr("Update", "Remove", () => Effect.void),
    Match.exhaustive,
  );
};
