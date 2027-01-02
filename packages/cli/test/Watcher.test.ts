import * as EsbuildSpy from "./EsbuildSpy";
import assert from "node:assert/strict";
import { Assert, Test, TestServices } from "effect/testing";
import * as Number from "effect/Number";
import * as RuntimeMarker from "./RuntimeMarker";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Schema from "effect/Schema";
import * as Array from "effect/Array";
import * as esbuild from "esbuild";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Watcher from "@confect/cli/Watcher";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as SyncState from "@confect/cli/SyncState";
import * as EntryPoint from "@confect/cli/EntryPoint";
import * as WatchBuild from "@confect/cli/WatchBuild";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import { ConvexDirectory } from "@confect/cli/ConvexDirectory";
import { ProjectRoot } from "@confect/cli/ProjectRoot";

class RebuildError extends Schema.TaggedError<RebuildError>()("RebuildError", {
  cause: Schema.Defect(),
}) {}

const makeWatchProject = Effect.fnUntraced(function* (
  files: ReadonlyArray<string> = [
    "notes.spec.ts",
    "notes.impl.ts",
    "tables/notes.ts",
  ],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs
    .makeTempDirectoryScoped({
      directory: import.meta.dirname,
      prefix: "watch-",
    })
    .pipe(Effect.flatMap(fs.realPath));
  const confect = path.join(root, "confect");
  const convex = path.join(root, "convex");
  const write = (file: string, contents: string) =>
    fs.writeFileString(path.join(root, file), contents);
  yield* fs.makeDirectory(path.join(confect, "tables"), { recursive: true });
  yield* fs.makeDirectory(convex);
  yield* write("package.json", '{"type":"module"}');
  yield* write(
    "tsconfig.json",
    '{"compilerOptions":{"moduleResolution":"Bundler"}}',
  );
  for (const file of files) {
    yield* write(`confect/${file}`, "export const value = 1;");
  }
  return {
    root,
    write,
    directories: Context.make(ProjectRoot, { get: Effect.succeed(root) }).pipe(
      Context.add(ConfectDirectory, { get: Effect.succeed(confect) }),
      Context.add(ConvexDirectory, { get: Effect.succeed(convex) }),
    ),
  };
});

const controlledWatcher = Effect.fnUntraced(function* (
  options: {
    readonly files?: ReadonlyArray<string>;
    readonly contents?: Record.ReadonlyRecord<string, string>;
    readonly plugins?: ReadonlyArray<esbuild.Plugin>;
    readonly afterPlugins?: ReadonlyArray<esbuild.Plugin>;
    readonly rebuild?: (
      context: esbuild.BuildContext,
    ) => Promise<esbuild.BuildResult>;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = yield* makeWatchProject(options.files);
  for (const [file, contents] of Record.toEntries(options.contents ?? {})) {
    yield* project.write(file, contents);
  }

  const events = yield* Queue.unbounded<FileSystem.WatchEvent>();
  const configEvents = yield* Queue.unbounded<FileSystem.WatchEvent>();
  const contexts = yield* Queue.unbounded<{
    readonly actual: esbuild.BuildContext;
    readonly rebuilds: Ref.Ref<number>;
    readonly disposing: Deferred.Deferred<void>;
    readonly disposed: Deferred.Deferred<void>;
  }>();

  const services = yield* Effect.context();
  const runPromise = Effect.runPromiseWith(services);
  const runSync = Effect.runSyncWith(services);
  yield* EsbuildSpy.observeContext((buildOptions) =>
    runPromise(
      Effect.gen(function* () {
        const actual = yield* Effect.promise(() =>
          esbuild.context({
            ...buildOptions,
            plugins: [
              ...(options.plugins ?? []),
              ...(buildOptions.plugins ?? []),
              ...(options.afterPlugins ?? []),
            ],
          }),
        );
        const rebuilds = yield* Ref.make(0);
        const disposing = yield* Deferred.make<void>();
        const disposed = yield* Deferred.make<void>();
        return {
          ...actual,
          watch: () =>
            runPromise(
              Queue.offer(contexts, {
                actual,
                rebuilds,
                disposing,
                disposed,
              }).pipe(Effect.asVoid),
            ),
          rebuild: () => {
            rebuilds.pipe(Ref.update(Number.increment), runSync);
            return options.rebuild !== undefined
              ? options.rebuild(actual)
              : actual.rebuild();
          },
          dispose: () =>
            Deferred.succeed(disposing, undefined)
              .pipe(runPromise)
              .then(() => actual.dispose())
              .then(() =>
                Deferred.succeed(disposed, undefined).pipe(
                  Effect.asVoid,
                  runPromise,
                ),
              ),
        };
      }),
    ),
  );

  const watcher = yield* Watcher.make();
  yield* watcher.run.pipe(
    Effect.provideContext(project.directories),
    Effect.provideService(FileSystem.FileSystem, {
      ...fs,
      watch: (directory) =>
        directory === path.join(project.root, "confect")
          ? Stream.fromQueue(events)
          : directory === path.join(project.root, "convex")
            ? Stream.fromQueue(configEvents)
            : Stream.never,
    }),
    Effect.forkScoped,
  );
  const first = yield* Queue.take(contexts);
  const clock = yield* Clock.Clock;
  const withoutCoalescing: Clock.Clock = {
    currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
    currentTimeMillis: clock.currentTimeMillis,
    currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
    currentTimeNanos: clock.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: clock.monotonicTimeNanos,
    sleep: () => Effect.void,
  };
  return {
    watcher: {
      ...watcher,
      next: watcher.next.pipe(
        Effect.repeat({ until: SyncState.isDirty }),
        Effect.provideService(Clock.Clock, withoutCoalescing),
      ),
    },
    coalescedNext: watcher.next,
    project,
    events,
    configEvents,
    contexts,
    first,
  };
});

export default Test.root("Watcher")(function* () {
  yield* Test.suite({
    label: "entry configuration",
    shared: NodeServices.layer,
  })(function* () {
    yield* Test.test(
      "rechecks earlier groups after later groups finish building",
    )(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const edited = yield* Ref.make(false);
      const earlierOutput = yield* Ref.make("");
      const actual4 = yield* Effect.context();
      const runPromise = Effect.runPromiseWith(actual4);
      const { watcher } = yield* controlledWatcher({
        files: ["notes.spec.ts", "tables/notes.ts"],
        contents: {
          "confect/tsconfig.json": "{}",
          "confect/tables/tsconfig.json": "{}",
          "confect/notes.spec.ts": 'import "../shared";',
          "confect/tables/notes.ts": 'import "../../shared";',
          "shared.ts": 'console.log("before-edit");',
        },
        afterPlugins: [
          {
            name: "edit-after-later-configuration-build",
            setup(build) {
              const table =
                path.basename(
                  path.dirname(build.initialOptions.tsconfig ?? ""),
                ) === "tables";
              build.onEnd((result) =>
                runPromise(
                  Effect.gen(function* () {
                    if (table) {
                      yield* Ref.set(
                        earlierOutput,
                        Array.join(
                          Array.map(
                            result.outputFiles ?? [],
                            (output) => output.text,
                          ),
                          "\n",
                        ),
                      );
                    } else if (!(yield* Ref.getAndSet(edited, true))) {
                      yield* fs.writeFileString(
                        path.join(
                          build.initialOptions.absWorkingDir ?? "",
                          "shared.ts",
                        ),
                        'console.log("after-edit");',
                      );
                    }
                  }),
                ),
              );
            },
          },
        ],
      });
      const actual5 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual5), true);
      const current2 = yield* Ref.get(earlierOutput);
      Assert.includes(current2, "after-edit");
      const current3 = yield* Ref.get(earlierOutput);
      Assert.notIncludes(current3, "before-edit");
    });

    yield* Test.test(
      "keeps other configuration failures visible during recovery",
    )(function* () {
      const { watcher, project } = yield* controlledWatcher({
        files: ["notes.spec.ts", "tables/notes.ts"],
        contents: {
          "confect/tsconfig.json": "{}",
          "confect/tables/tsconfig.json": "{}",
          "confect/notes.spec.ts": "export const broken = ;",
          "confect/tables/notes.ts": "export const alsoBroken = ;",
        },
      });
      const actual6 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual6), false);
      Assert.strictEquals((yield* watcher.diagnostics).errors.length, 2);
      yield* project.write("confect/notes.spec.ts", "export const value = 1;");
      const actual7 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual7), false);
      Assert.strictEquals((yield* watcher.diagnostics).errors.length, 1);
      yield* project.write(
        "confect/tables/notes.ts",
        "export const value = 2;",
      );
      const actual8 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual8), true);
      Assert.equals((yield* watcher.diagnostics).errors, []);
    });

    yield* Test.test("applies each entry configuration to its shared helpers")(
      function* () {
        const path = yield* Path.Path;
        const outputs = yield* Ref.make<ReadonlyArray<string>>([]);
        const actual9 = yield* Effect.context();
        const runSync = Effect.runSyncWith(actual9);
        const { watcher, project } = yield* controlledWatcher({
          files: ["notes.spec.ts", "tables/notes.ts"],
          contents: {
            "confect/tsconfig.json":
              '{"compilerOptions":{"paths":{"alias":["../spec-value.ts"]}}}',
            "confect/tables/tsconfig.json":
              '{"compilerOptions":{"paths":{"alias":["../../table-value.ts"]}}}',
            "confect/notes.spec.ts": 'import "./shared";',
            "confect/tables/notes.ts": 'import "../shared";',
            "confect/shared.ts":
              'import { value } from "alias"; console.log(value);',
            "spec-value.ts": 'export const value = "chosen-spec";',
            "table-value.ts": 'export const value = "chosen-table";',
          },
          afterPlugins: [
            {
              name: "capture-configured-output",
              setup(build) {
                build.onEnd((result) =>
                  outputs.pipe(
                    Ref.update((current) => [
                      ...current,
                      ...Array.map(
                        result.outputFiles ?? [],
                        (file) => file.text,
                      ),
                    ]),
                    runSync,
                  ),
                );
              },
            },
          ],
        });
        const actual10 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual10), true);
        Assert.equals((yield* watcher.diagnostics).errors, []);
        const current4 = yield* Ref.get(outputs);
        Assert.includes(Array.join(current4, "\n"), "chosen-spec");
        const current5 = yield* Ref.get(outputs);
        Assert.includes(Array.join(current5, "\n"), "chosen-table");
        yield* watcher.next;
        yield* project.write(
          "table-value.ts",
          'export const value = "changed";',
        );
        const actual11 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual11), true);
        const changed = yield* watcher.next;
        Assert.strictEquals(SyncState.isDirty(changed), true);
        Assert.hasTag(changed.work, "Declarations");
        Assert.strictEquals(changed.work.entries.length, 1);
        assert.partialDeepStrictEqual(changed.work.entries[0], {
          _tag: "Table",
          relativePath: path.join("tables", "notes.ts"),
        });
      },
    );
  });

  yield* Test.suite({
    label: "package self-reference resolution",
    shared: NodeServices.layer,
  })(function* () {
    yield* Test.test(
      "keeps unchanged strict bundles clean with opposite resolution arrival orders",
    )(function* () {
      const preferred = yield* Ref.make("./leaf.ts");
      const makeGates = Effect.all(
        {
          waiting: Deferred.make<void>(),
          loaded: Deferred.make<void>(),
        },
        { concurrency: 1 },
      );
      const actual12 = yield* makeGates;
      const gates = yield* Ref.make(actual12);
      const resolutions = yield* Ref.make<ReadonlyArray<string>>([]);
      const outputs = yield* Ref.make<ReadonlyArray<string>>([]);
      const services = yield* Effect.context();
      const runPromise = Effect.runPromiseWith(services);
      const runSync = Effect.runSyncWith(services);
      const { watcher } = yield* controlledWatcher({
        files: ["notes.spec.ts", "notes.impl.ts"],
        contents: {
          "package.json":
            '{"name":"@fixture/backend","type":"module","exports":{"./*":"./confect/*.ts"}}',
          "tsconfig.json": '{"compilerOptions":{"strict":true}}',
          "confect/leaf.ts": "export const value = 1;",
          "confect/notes.spec.ts": 'console.log(require("./leaf.ts"));',
          "confect/notes.impl.ts":
            'console.log(require("@fixture/backend/leaf"));',
        },
        plugins: [
          {
            name: "force-self-reference-arrival-order",
            setup(build) {
              build.onStart(() =>
                makeGates.pipe(
                  Effect.flatMap((next) => Ref.set(gates, next)),
                  Effect.asVoid,
                  runSync,
                ),
              );
              build.onResolve({ filter: /leaf(?:\.ts)?$/ }, (args) =>
                runPromise(
                  Effect.gen(function* () {
                    const { waiting, loaded } = yield* Ref.get(gates);
                    if (args.path === (yield* Ref.get(preferred))) {
                      yield* Deferred.await(waiting);
                    } else {
                      yield* Deferred.succeed(waiting, undefined);
                      yield* Deferred.await(loaded);
                    }
                    yield* Ref.update(resolutions, (events) => [
                      ...events,
                      args.path,
                    ]);
                  }).pipe(Effect.as(undefined)),
                ),
              );
              build.onLoad({ filter: /[/\\]leaf\.ts$/ }, () =>
                runSync(
                  Effect.gen(function* () {
                    yield* Ref.update(resolutions, (events) => [
                      ...events,
                      "loaded",
                    ]);
                    const { loaded } = yield* Ref.get(gates);
                    yield* Deferred.succeed(loaded, undefined);
                  }).pipe(Effect.as(undefined)),
                ),
              );
              build.onEnd((result) =>
                outputs.pipe(
                  Ref.update((recorded) => [
                    ...recorded,
                    result.outputFiles?.[0]?.text ?? "",
                  ]),
                  Effect.asVoid,
                  runSync,
                ),
              );
            },
          },
        ],
      });
      const first = yield* watcher.refresh;
      Assert.equals(
        Array.map((yield* watcher.diagnostics).errors, (error) => error.text),
        [],
      );
      Assert.hasTag(first, "Observed");
      Assert.hasTag(first.outcome, "Succeeded");
      Assert.strictEquals((yield* watcher.next).work._tag, "Full");
      yield* Ref.set(preferred, "@fixture/backend/leaf");
      const second = yield* watcher.refresh;
      Assert.hasTag(second, "Observed");
      Assert.hasTag(second.outcome, "Succeeded");
      const current6 = yield* Ref.get(resolutions);
      Assert.equals(current6, [
        "./leaf.ts",
        "loaded",
        "@fixture/backend/leaf",
        "@fixture/backend/leaf",
        "loaded",
        "./leaf.ts",
      ]);
      const recorded = yield* Ref.get(outputs);
      Assert.strictEquals(recorded.length, 2);
      Assert.includes(recorded[0], '"use strict"');
      Assert.strictEquals(recorded[1], recorded[0]);
      const actual15 = yield* watcher.pending;
      Assert.equals(actual15, SyncState.empty);
    });
  });

  yield* Test.fn(
    "allows readiness only for empty or successfully refreshed watchers",
  )(() => {
    Assert.strictEquals(Watcher.isRefreshSuccessful({ _tag: "Empty" }), true);
    Assert.strictEquals(
      Watcher.isRefreshSuccessful({
        _tag: "Observed",
        outcome: WatchBuild.Outcome.Succeeded({
          snapshot: {
            unstable: HashSet.empty(),
            fingerprints: HashMap.empty(),
            graph: HashMap.empty(),
            outputHash: "output",
          },
          warnings: [],
        }),
      }),
      true,
    );
    Assert.strictEquals(
      Watcher.isRefreshSuccessful({
        _tag: "Observed",
        outcome: WatchBuild.Outcome.Failed({
          unstable: HashSet.empty(),
          fingerprints: HashMap.empty(),
          failures: [
            WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
          ],
          warnings: [],
        }),
      }),
      false,
    );
  });

  yield* Test.test("rejects refresh before the watcher has initialized")(
    function* () {
      const watcher = yield* Watcher.make();
      const refreshed = yield* watcher.refresh.pipe(Effect.result);
      Assert.ok(refreshed._tag === "Failure");
      Assert.hasTag(refreshed.failure, "WatcherOperationError");
      Assert.propertyEquals(refreshed.failure, "operation", "refresh");
      const actual16 = yield* watcher.diagnostics;
      Assert.equals(actual16, { errors: [], warnings: [] });
    },
  );

  yield* Test.test("owns independent pending work for each watcher")(
    function* () {
      const first = yield* Watcher.make();
      const second = yield* Watcher.make();
      yield* first.requestRetry;
      Assert.strictEquals((yield* first.pending).work._tag, "Full");
      const actual17 = yield* second.pending;
      Assert.equals(actual17, SyncState.empty);
    },
  );

  yield* Test.suite({
    label: "pending work ownership",
    shared: NodeServices.layer,
  })(function* () {
    yield* Test.test(
      "requeues work when its consumer is interrupted during coalescing",
    )(function* () {
      const { watcher, coalescedNext } = yield* controlledWatcher();
      yield* watcher.refresh;
      const initial = yield* coalescedNext.pipe(Effect.forkScoped);
      yield* TestClock.adjust("300 millis");
      Assert.strictEquals((yield* Fiber.join(initial)).work._tag, "Full");
      yield* watcher.requestRetry;
      const cancelled = yield* coalescedNext.pipe(Effect.forkScoped);
      yield* TestClock.adjust("100 millis");
      yield* Fiber.interrupt(cancelled);
      Assert.strictEquals((yield* watcher.pending).work._tag, "Full");
      const retried = yield* coalescedNext.pipe(Effect.forkScoped);
      yield* TestClock.adjust("300 millis");
      Assert.strictEquals((yield* Fiber.join(retried)).work._tag, "Full");
      const actual18 = yield* watcher.pending;
      Assert.equals(actual18, SyncState.empty);
    });
  });

  yield* Test.fn(
    "parses reported build rejections without confusing operation errors or malformed diagnostics",
  )(() => {
    Assert.equals(
      Schema.decodeOption(Watcher.ReportedBuildFailure)({
        errors: [{ text: "syntax error" }],
      }),
      Option.some({ errors: [{ text: "syntax error" }] }),
    );
    Assert.equals(
      Schema.decodeUnknownOption(Watcher.ReportedBuildFailure)({ errors: [] }),
      Option.none(),
    );
    Assert.equals(
      Schema.decodeUnknownOption(Watcher.ReportedBuildFailure)({
        errors: ["invalid"],
      }),
      Option.none(),
    );
    Assert.equals(
      Schema.decodeUnknownOption(Watcher.ReportedBuildFailure)(
        new Error("service stopped"),
      ),
      Option.none(),
    );
  });

  yield* Test.suite({
    label: "topology pending consumption",
    shared: NodeServices.layer,
    layer: TestServices.live,
  })(function* () {
    for (const initialOutcome of ["success", "failure"] as const) {
      yield* Test.test({
        label: `coalesces an old-context removal failure with the replacement's initial ${initialOutcome}`,
        timeout: 15_000,
      })(
        Effect.gen(function* () {
          const oldBlocked = yield* Deferred.make<void>();
          const releaseOld = yield* Deferred.make<void>();
          const initialBlocked = yield* Deferred.make<void>();
          const releaseInitial = yield* Deferred.make<void>();
          const taken = yield* Deferred.make<void>();
          const services = yield* Effect.context();
          const runPromise = Effect.runPromiseWith(services);
          const runSync = Effect.runSyncWith(services);
          const contextsCreated = yield* Ref.make(0);
          const { watcher, first, project, events, contexts } =
            yield* controlledWatcher({
              plugins: [
                {
                  name: "gate-removal-observations",
                  setup(build) {
                    const context = contextsCreated.pipe(
                      Ref.updateAndGet(Number.increment),
                      runSync,
                    );
                    const builds = Ref.makeUnsafe(0);
                    build.onEnd((result) =>
                      runPromise(
                        Effect.gen(function* () {
                          const buildCount = yield* Ref.updateAndGet(
                            builds,
                            Number.increment,
                          );
                          if (context === 1 && buildCount === 2) {
                            Assert.greaterThan(result.errors.length, 0);
                            yield* Deferred.succeed(oldBlocked, undefined);
                            yield* Deferred.await(releaseOld);
                          } else if (context === 2 && buildCount === 1) {
                            Assert.strictEquals(
                              result.errors.length > 0,
                              initialOutcome === "failure",
                            );
                            yield* Deferred.succeed(initialBlocked, undefined);
                            yield* Deferred.await(releaseInitial);
                          }
                        }),
                      ),
                    );
                  },
                },
              ],
            });
          yield* Effect.addFinalizer(() =>
            Effect.all(
              [
                Deferred.succeed(releaseOld, undefined),
                Deferred.succeed(releaseInitial, undefined),
              ],
              { concurrency: 1 },
            ),
          );
          yield* watcher.refresh;
          yield* watcher.next;
          const fs = yield* FileSystem.FileSystem;
          const removed = `${project.root}/confect/notes.spec.ts`;
          yield* fs.remove(removed);
          if (initialOutcome === "failure") {
            yield* project.write(
              "confect/notes.impl.ts",
              "export const value = ;",
            );
          }
          const oldBuild = yield* Effect.promise(() =>
            first.actual.rebuild(),
          ).pipe(Effect.exit, Effect.forkScoped);
          yield* Deferred.await(oldBlocked);
          yield* Queue.offer(events, { _tag: "Remove", path: removed });
          yield* Deferred.await(first.disposing);
          const consumer = yield* watcher.next.pipe(
            Effect.tap(() => Deferred.succeed(taken, undefined)),
            Effect.forkScoped,
          );
          yield* Effect.yieldNow;
          const done = yield* Deferred.isDone(taken);
          Assert.strictEquals(done, false);
          yield* Deferred.succeed(releaseOld, undefined);
          yield* Fiber.join(oldBuild);
          const replacement = yield* Queue.take(contexts);
          const newBuild = yield* Effect.promise(() =>
            replacement.actual.rebuild(),
          ).pipe(Effect.exit, Effect.forkScoped);
          yield* Deferred.await(initialBlocked);
          Assert.strictEquals((yield* watcher.pending).work._tag, "Full");
          const done2 = yield* Deferred.isDone(taken);
          Assert.strictEquals(done2, false);
          yield* Deferred.succeed(releaseInitial, undefined);
          yield* Fiber.join(newBuild);
          Assert.strictEquals((yield* Fiber.join(consumer)).work._tag, "Full");
          yield* watcher.refresh;
          Assert.strictEquals((yield* watcher.pending).work._tag, "None");
          yield* project.write(
            "confect/notes.impl.ts",
            "export const value = 3;",
          );
          yield* watcher.refresh;
          Assert.strictEquals((yield* watcher.next).work._tag, "Impls");
          Assert.strictEquals((yield* watcher.pending).work._tag, "None");
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
    }

    yield* Test.test({
      label:
        "abandons an unobserved context when another topology revision replaces it",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const { watcher, project, events, contexts } =
          yield* controlledWatcher();
        yield* watcher.refresh;
        yield* watcher.next;
        yield* project.write(
          "confect/first.impl.ts",
          "export const value = 1;",
        );
        yield* Queue.offer(events, {
          _tag: "Create",
          path: `${project.root}/confect/first.impl.ts`,
        });
        const abandoned = yield* Queue.take(contexts);
        const taken = yield* Deferred.make<void>();
        const consumer = yield* watcher.next.pipe(
          Effect.tap(() => Deferred.succeed(taken, undefined)),
          Effect.forkScoped,
        );
        yield* Effect.yieldNow;
        const done3 = yield* Deferred.isDone(taken);
        Assert.strictEquals(done3, false);
        yield* project.write(
          "confect/second.impl.ts",
          "export const value = 2;",
        );
        yield* Queue.offer(events, {
          _tag: "Create",
          path: `${project.root}/confect/second.impl.ts`,
        });
        const replacement = yield* Queue.take(contexts);
        const done4 = yield* Deferred.isDone(abandoned.disposed);
        Assert.strictEquals(done4, true);
        const done5 = yield* Deferred.isDone(taken);
        Assert.strictEquals(done5, false);
        yield* Effect.promise(() => replacement.actual.rebuild());
        Assert.strictEquals((yield* Fiber.join(consumer)).work._tag, "Full");
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    for (const [eventTag, file] of [
      ["Create", "notes.spec.ts"],
      ["Remove", "notes.spec.ts"],
      ["Create", "notes.impl.ts"],
      ["Remove", "notes.impl.ts"],
      ["Create", "tables/notes.ts"],
      ["Remove", "tables/notes.ts"],
    ] as const) {
      yield* Test.test({
        label: `preserves targeted work after a delayed ${eventTag} event for an existing ${file}`,
        timeout: 15_000,
      })(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const { watcher, project, events, contexts } =
            yield* controlledWatcher();
          yield* watcher.refresh;
          yield* watcher.next;
          yield* project.write(`confect/${file}`, "export const value = 2;");
          yield* watcher.refresh;
          const entry = EntryPoint.parse(path.normalize(file));
          Assert.ok(entry._tag === "Some");
          const expected = SyncState.add(SyncState.empty, [entry.value]);
          const actual21 = yield* watcher.next;
          if (actual21.work._tag === "Declarations") {
            Assert.strictEquals(actual21.work.entries.length, 1);
            Assert.hasTag(expected.work, "Declarations");
            Assert.equals(actual21.work.paths, expected.work.paths);
            Assert.equals(actual21.optional, expected.optional);
            assert.partialDeepStrictEqual(
              actual21.work.entries[0],
              expected.work.entries[0],
            );
          } else {
            Assert.equals(actual21, expected);
          }
          yield* Queue.offer(events, {
            _tag: eventTag,
            path: `${project.root}/confect/${file}`,
          });
          const actual22 = yield* watcher.next;
          Assert.equals(actual22, expected);
          const actual23 = yield* Queue.poll(contexts);
          Assert.equals(actual23, Option.none());
          yield* watcher.requestRetry;
          yield* Queue.offer(events, {
            _tag: eventTag,
            path: `${project.root}/confect/${file}`,
          });
          Assert.strictEquals((yield* watcher.next).work._tag, "Full");
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
    }

    yield* Test.test({
      label: "settles no-op reconfiguration without replacing the context",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const { watcher, project, events, contexts } =
          yield* controlledWatcher();
        yield* watcher.refresh;
        yield* watcher.next;
        yield* Queue.offer(events, {
          _tag: "Create",
          path: `${project.root}/confect/notes.spec.ts`,
        });
        const entry = EntryPoint.parse("notes.spec.ts");
        Assert.ok(entry._tag === "Some");
        const actual24 = yield* watcher.next;
        Assert.equals(actual24, SyncState.add(SyncState.empty, [entry.value]));
        const actual25 = yield* Queue.poll(contexts);
        Assert.equals(actual25, Option.none());
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    yield* Test.test({
      label:
        "settles last-entry removal, preserves optional cleanup, and observes the first new entry",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const { watcher, first, project, events, contexts } =
          yield* controlledWatcher({ files: ["http.ts"] });
        yield* watcher.refresh;
        yield* watcher.next;
        const fs = yield* FileSystem.FileSystem;
        const file = `${project.root}/confect/http.ts`;
        yield* fs.remove(file);
        yield* Queue.offer(events, { _tag: "Remove", path: file });
        const removed = yield* watcher.next;
        Assert.strictEquals(removed.work._tag, "Full");
        Assert.strictEquals(HashSet.has(removed.optional, "Http"), true);
        const done6 = yield* Deferred.isDone(first.disposed);
        Assert.strictEquals(done6, true);
        const actual26 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual26), true);
        yield* Queue.offer(events, { _tag: "Remove", path: file });
        const removedAgain = yield* watcher.next;
        Assert.strictEquals(removedAgain.work._tag, "None");
        Assert.strictEquals(HashSet.has(removedAgain.optional, "Http"), true);
        yield* project.write("confect/http.ts", "export const value = 2;");
        yield* Queue.offer(events, { _tag: "Create", path: file });
        const replacement = yield* Queue.take(contexts);
        const taken = yield* Deferred.make<void>();
        const consumer = yield* watcher.next.pipe(
          Effect.tap(() => Deferred.succeed(taken, undefined)),
          Effect.forkScoped,
        );
        yield* Effect.yieldNow;
        const done7 = yield* Deferred.isDone(taken);
        Assert.strictEquals(done7, false);
        yield* Effect.promise(() => replacement.actual.rebuild());
        const created = yield* Fiber.join(consumer);
        Assert.strictEquals(created.work._tag, "Full");
        Assert.strictEquals(HashSet.has(created.optional, "Http"), true);
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );
  });

  yield* Test.suite({
    label: "refresh reconciliation",
    shared: NodeServices.layer,
    layer: TestServices.live,
  })(function* () {
    for (const editSource of [false, true]) {
      yield* Test.test(
        `recovers a generated-only build failure without discarding a concurrent source edit: ${editSource}`,
      )(function* () {
        const broken = yield* Ref.make(false);
        const { watcher, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "generated-binding-recovery",
              setup(build) {
                build.onEnd(() =>
                  Ref.getUnsafe(broken)
                    ? {
                        errors: [
                          { text: "generated binding is being replaced" },
                        ],
                      }
                    : undefined,
                );
              },
            },
          ],
        });
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(`${project.root}/confect/_generated`, {
          recursive: true,
        });
        yield* project.write(
          "confect/_generated/binding.ts",
          "export const value = 1;",
        );
        yield* project.write(
          "confect/notes.spec.ts",
          'export { value } from "./_generated/binding";',
        );
        const actual28 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual28), true);
        yield* watcher.next;
        yield* Ref.set(broken, true);
        yield* project.write(
          "confect/_generated/binding.ts",
          "export const value = 2;",
        );
        const actual29 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual29), false);
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
        yield* Ref.set(broken, false);
        if (editSource) {
          yield* project.write(
            "confect/notes.spec.ts",
            'export { value } from "./_generated/binding"; export const changed = true;',
          );
        }
        const actual30 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual30), true);
        Assert.strictEquals(
          (yield* watcher.next).work._tag,
          editSource ? "Declarations" : "Reconcile",
        );
        const actual31 = yield* watcher.diagnostics;
        Assert.equals(actual31, {
          errors: [],
          warnings: [],
        });
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
      });
    }

    yield* Test.test(
      "requests only one rebuild when quiescent and preserves queued edits",
    )(function* () {
      const { watcher, first, project } = yield* controlledWatcher();
      const actual32 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual32), true);
      const current7 = yield* Ref.get(first.rebuilds);
      Assert.strictEquals(current7, 1);
      yield* watcher.next;
      yield* project.write("confect/notes.spec.ts", "export const value = 2;");
      const actual33 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual33), true);
      const current8 = yield* Ref.get(first.rebuilds);
      Assert.strictEquals(current8, 2);
      Assert.strictEquals((yield* watcher.pending).work._tag, "Declarations");
      yield* watcher.refresh;
      const current9 = yield* Ref.get(first.rebuilds);
      Assert.strictEquals(current9, 3);
      Assert.strictEquals((yield* watcher.pending).work._tag, "Declarations");
    });

    yield* Test.test({
      label:
        "rebuilds a stale joined completion even when a newer generation has started",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const staleBlocked = yield* Deferred.make<void>();
        const releaseStale = yield* Deferred.make<void>();
        const freshBlocked = yield* Deferred.make<void>();
        const releaseFresh = yield* Deferred.make<void>();
        const joinedStale = yield* Deferred.make<void>();
        const joinedFresh = yield* Deferred.make<void>();
        const refreshed = yield* Deferred.make<void>();
        const actual34 = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(actual34);
        const builds = yield* Ref.make(0);
        const requests = yield* Ref.make(0);
        const newerBuild = yield* Deferred.make<esbuild.BuildResult>();
        const { watcher, first, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "gate-build-completions",
              setup(build) {
                build.onEnd(() =>
                  runPromise(
                    Effect.gen(function* () {
                      const buildCount = yield* Ref.updateAndGet(
                        builds,
                        Number.increment,
                      );
                      if (buildCount === 2) {
                        yield* Deferred.succeed(staleBlocked, undefined);
                        yield* Deferred.await(releaseStale);
                      } else if (buildCount === 3) {
                        yield* Deferred.succeed(freshBlocked, undefined);
                        yield* Deferred.await(releaseFresh);
                      }
                    }),
                  ),
                );
              },
            },
          ],
          rebuild: (actual) =>
            runPromise(
              Effect.gen(function* () {
                const requestCount = yield* Ref.updateAndGet(
                  requests,
                  Number.increment,
                );
                if (requestCount === 3) {
                  yield* Deferred.succeed(joinedFresh, undefined);
                }
                const built = actual.rebuild();
                if (requestCount !== 2) {
                  return yield* Effect.promise(() => built);
                }
                yield* Deferred.succeed(joinedStale, undefined);
                const stale = yield* Effect.promise(() => built);
                const advanced = actual.rebuild();
                yield* Deferred.completeWith(
                  newerBuild,
                  Effect.promise(() => advanced),
                );
                yield* Deferred.await(freshBlocked);
                return stale;
              }),
            ),
        });
        yield* watcher.refresh;
        yield* watcher.next;
        const active = yield* Effect.promise(() => first.actual.rebuild()).pipe(
          Effect.forkScoped,
        );
        yield* Deferred.await(staleBlocked);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 2;",
        );
        const refreshing = yield* watcher.refresh.pipe(
          Effect.tap(() => Deferred.succeed(refreshed, undefined)),
          Effect.forkScoped,
        );
        yield* Deferred.await(joinedStale);
        yield* Deferred.succeed(releaseStale, undefined);
        yield* Deferred.await(joinedFresh);
        const prematurelyRefreshed = yield* Deferred.isDone(refreshed);
        const prematurePending = yield* watcher.pending;
        yield* Deferred.succeed(releaseFresh, undefined);
        const joined2 = yield* Fiber.join(refreshing);
        Assert.strictEquals(Watcher.isRefreshSuccessful(joined2), true);
        yield* Fiber.join(active);
        Assert.strictEquals(prematurelyRefreshed, false);
        Assert.strictEquals(prematurePending.work._tag, "Declarations");
        yield* Deferred.await(newerBuild);
        const current10 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current10, 3);
        const current11 = yield* Ref.get(builds);
        Assert.strictEquals(current11, 3);
        Assert.strictEquals((yield* watcher.pending).work._tag, "Declarations");
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );
  });

  yield* Test.suite({
    label: "refresh failures and lifecycle",
    shared: NodeServices.layer,
    layer: TestServices.live,
  })(function* () {
    yield* Test.test(
      "keeps verification read failures readable at the dev logging boundary",
    )(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const actual35 = yield* Effect.context();
      const runPromise = Effect.runPromiseWith(actual35);
      const removeInput = yield* Ref.make(true);
      const { watcher, first, project } = yield* controlledWatcher({
        afterPlugins: [
          {
            name: "remove-after-observation",
            setup(build) {
              const root = build.initialOptions.absWorkingDir;
              Assert.ok(root);
              build.onEnd(() =>
                Ref.getUnsafe(removeInput)
                  ? runPromise(
                      fs.remove(path.join(root, "confect/notes.spec.ts")),
                    )
                  : undefined,
              );
            },
          },
        ],
      });
      const refreshed = yield* watcher.refresh.pipe(Effect.result);
      Assert.ok(refreshed._tag === "Failure");
      Assert.strictEquals(refreshed.failure.operation, "refresh");
      Assert.strictEquals(
        PlatformError.isPlatformError(refreshed.failure.cause),
        true,
      );
      const message = globalThis.String(refreshed.failure.cause);
      Assert.includes(
        message,
        path.join(project.root, "confect/notes.spec.ts"),
      );
      Assert.includes(message, "readFile");
      Assert.notIncludes(message, "[object Object]");
      const current12 = yield* Ref.get(first.rebuilds);
      Assert.strictEquals(current12, 1);
      yield* Ref.set(removeInput, false);
      yield* project.write("confect/notes.spec.ts", "export const value = 2;");
      const actual37 = yield* watcher.refresh;
      Assert.strictEquals(Watcher.isRefreshSuccessful(actual37), true);
      const current13 = yield* Ref.get(first.rebuilds);
      Assert.strictEquals(current13, 2);
    });

    for (const previous of ["success", "failure"] as const) {
      yield* Test.test({
        label: `refreshes a canceled request's ${previous} whose observer has already finished`,
        timeout: 15_000,
      })(
        Effect.gen(function* () {
          const blocked = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const joined = yield* Deferred.make<void>();
          const services = yield* Effect.context();
          const runPromise = Effect.runPromiseWith(services);
          const runSync = Effect.runSyncWith(services);
          const shouldBlock = yield* Ref.make(true);
          const requests = yield* Ref.make(0);
          const { watcher, first, project } = yield* controlledWatcher({
            afterPlugins: [
              {
                name: "gate-after-observation",
                setup(build) {
                  build.onEnd(() =>
                    Ref.getUnsafe(shouldBlock)
                      ? runPromise(
                          Effect.gen(function* () {
                            yield* Deferred.succeed(blocked, undefined);
                            yield* Deferred.await(release);
                          }),
                        )
                      : undefined,
                  );
                },
              },
            ],
            rebuild: (actual) => {
              const requestCount = requests.pipe(
                Ref.updateAndGet(Number.increment),
                runSync,
              );
              const built = actual.rebuild();
              if (requestCount === 2) {
                Deferred.doneUnsafe(joined, Effect.void);
              }
              return built;
            },
          });
          if (previous === "failure") {
            yield* project.write(
              "confect/notes.spec.ts",
              "export const value = ;",
            );
          }
          const canceled = yield* watcher.refresh.pipe(Effect.forkScoped);
          yield* Deferred.await(blocked);
          yield* Fiber.interrupt(canceled);
          yield* project.write(
            "confect/notes.spec.ts",
            previous === "failure"
              ? "export const value = 2;"
              : "export const value = ;",
          );
          const refreshing = yield* watcher.refresh.pipe(Effect.forkScoped);
          yield* Deferred.await(joined);
          yield* Ref.set(shouldBlock, false);
          yield* Deferred.succeed(release, undefined);
          const joined3 = yield* Fiber.join(refreshing);
          Assert.strictEquals(
            Watcher.isRefreshSuccessful(joined3),
            previous === "failure",
          );
          const current14 = yield* Ref.get(first.rebuilds);
          Assert.strictEquals(current14, 3);
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
    }

    for (const previous of ["success", "failure"] as const) {
      yield* Test.test(
        `rebuilds when esbuild settles a request with an earlier unrequested ${previous}`,
      )(function* () {
        const services = yield* Effect.context();
        const runSync = Effect.runSyncWith(services);
        const earlier = yield* Ref.make(
          Option.none<Promise<esbuild.BuildResult>>(),
        );
        const { watcher, first, project } = yield* controlledWatcher({
          rebuild: (actual) =>
            earlier.pipe(
              Ref.getAndSet(Option.none()),
              runSync,
              Option.getOrElse(() => actual.rebuild()),
            ),
        });
        if (previous === "failure") {
          yield* project.write(
            "confect/notes.spec.ts",
            "export const value = ;",
          );
        }
        const built = first.actual.rebuild();
        yield* Effect.tryPromise({
          try: () => built,
          catch: (cause) => RebuildError.make({ cause }),
        }).pipe(Effect.result);
        yield* Ref.set(earlier, Option.some(built));
        const refreshed = yield* watcher.refresh;
        Assert.strictEquals(
          Watcher.isRefreshSuccessful(refreshed),
          previous === "success",
        );
        const current = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current, 2);
      });
    }

    yield* Test.test({
      label:
        "reconciles an edit after a fresh build reads its inputs but before it completes",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const blocked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const actual40 = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(actual40);
        const shouldBlock = yield* Ref.make(false);
        const { watcher, first, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "gate-fresh-build-completion",
              setup(build) {
                build.onEnd(() =>
                  Ref.getUnsafe(shouldBlock)
                    ? runPromise(
                        Effect.gen(function* () {
                          yield* Deferred.succeed(blocked, undefined);
                          yield* Deferred.await(release);
                        }),
                      )
                    : undefined,
                );
              },
            },
          ],
        });
        yield* watcher.refresh;
        yield* watcher.next;
        yield* Ref.set(shouldBlock, true);
        const refreshing = yield* watcher.refresh.pipe(Effect.forkScoped);
        yield* Deferred.await(blocked);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 2;",
        );
        yield* Ref.set(shouldBlock, false);
        yield* Deferred.succeed(release, undefined);
        const joined4 = yield* Fiber.join(refreshing);
        Assert.strictEquals(Watcher.isRefreshSuccessful(joined4), true);
        Assert.strictEquals((yield* watcher.pending).work._tag, "Declarations");
        const current15 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current15, 3);
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    for (const kind of ["failing", "successful"] as const) {
      yield* Test.test({
        label: `observes an edit made while a ${kind} build reads its inputs`,
        timeout: 15_000,
      })(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const services = yield* Effect.context();
          const runPromise = Effect.runPromiseWith(services);
          const editing = yield* Ref.make(false);
          const spec = (value: number) =>
            `${kind === "failing" ? 'import "./missing"; ' : ""}export const value = ${value};`;
          const { watcher, first, project } = yield* controlledWatcher({
            contents: { "confect/notes.spec.ts": spec(1) },
            afterPlugins: [
              {
                name: "edit-after-fingerprint",
                setup(build) {
                  const root = build.initialOptions.absWorkingDir;
                  Assert.ok(root);
                  build.onLoad({ filter: /notes\.spec\.ts$/ }, () =>
                    Ref.getUnsafe(editing)
                      ? runPromise(
                          fs
                            .writeFileString(
                              path.join(root, "confect/notes.spec.ts"),
                              spec(2),
                            )
                            .pipe(Effect.as(undefined)),
                        )
                      : undefined,
                  );
                },
              },
            ],
          });
          const rebuild = Effect.tryPromise({
            try: () => first.actual.rebuild(),
            catch: (cause) => RebuildError.make({ cause }),
          }).pipe(Effect.result);
          const declarations = watcher.pending.pipe(
            Effect.map(({ work }) =>
              SyncState.Work.$is("Declarations")(work)
                ? Array.sort(
                    Array.map(work.entries, (entry) => entry._tag),
                    Order.String,
                  )
                : work._tag,
            ),
          );
          const initial = yield* watcher.refresh;
          Assert.strictEquals(
            Watcher.isRefreshSuccessful(initial),
            kind === "successful",
          );
          yield* watcher.next;
          if (kind === "successful") {
            yield* project.write(
              "confect/tables/notes.ts",
              "export const value = 2;",
            );
          }
          yield* Ref.set(editing, true);
          const edited = yield* rebuild;
          Assert.strictEquals(Result.isSuccess(edited), kind === "successful");
          const observed = yield* declarations;
          Assert.equals(
            observed,
            kind === "failing" ? ["Spec"] : ["Spec", "Table"],
          );
          yield* watcher.next;
          yield* Ref.set(editing, false);
          yield* project.write("confect/notes.spec.ts", spec(1));
          const reverted = yield* rebuild;
          Assert.strictEquals(
            Result.isSuccess(reverted),
            kind === "successful",
          );
          const observedAgain = yield* declarations;
          Assert.equals(observedAgain, ["Spec"]);
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
    }

    yield* Test.test({
      label: "reports an edit made after a build read its inputs only once",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const services = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(services);
        const editing = yield* Ref.make(false);
        const { watcher, first } = yield* controlledWatcher({
          plugins: [
            {
              name: "edit-before-completion",
              setup(build) {
                const root = build.initialOptions.absWorkingDir;
                Assert.ok(root);
                build.onEnd(() =>
                  Ref.getUnsafe(editing)
                    ? runPromise(
                        fs.writeFileString(
                          path.join(root, "confect/notes.spec.ts"),
                          "export const value = 2;",
                        ),
                      )
                    : undefined,
                );
              },
            },
          ],
        });
        const rebuild = Effect.promise(() => first.actual.rebuild());
        yield* watcher.refresh;
        yield* watcher.next;
        yield* Ref.set(editing, true);
        yield* rebuild;
        const edited = yield* watcher.pending;
        Assert.strictEquals(edited.work._tag, "Declarations");
        yield* watcher.next;
        yield* Ref.set(editing, false);
        yield* rebuild;
        const settled = yield* watcher.pending;
        Assert.equals(settled, SyncState.empty);
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    yield* Test.test({
      label: "reconciles a reported failure from a joined pre-barrier build",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const blocked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const joined = yield* Deferred.make<void>();
        const actual42 = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(actual42);
        const shouldBlock = yield* Ref.make(true);
        const { watcher, first, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "gate-stale-failure",
              setup(build) {
                build.onEnd(() =>
                  Ref.getUnsafe(shouldBlock)
                    ? runPromise(
                        Effect.gen(function* () {
                          yield* Deferred.succeed(blocked, undefined);
                          yield* Deferred.await(release);
                        }),
                      )
                    : undefined,
                );
              },
            },
          ],
          rebuild: (actual) => {
            const built = actual.rebuild();
            Deferred.doneUnsafe(joined, Effect.void);
            return built;
          },
        });
        yield* project.write("confect/notes.spec.ts", "export const value = ;");
        const active = yield* Effect.tryPromise({
          try: () => first.actual.rebuild(),
          catch: (cause) => RebuildError.make({ cause }),
        }).pipe(Effect.result, Effect.forkScoped);
        yield* Deferred.await(blocked);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 2;",
        );
        const refreshing = yield* watcher.refresh.pipe(Effect.forkScoped);
        yield* Deferred.await(joined);
        yield* Ref.set(shouldBlock, false);
        yield* Deferred.succeed(release, undefined);
        const joined5 = yield* Fiber.join(refreshing);
        Assert.strictEquals(Watcher.isRefreshSuccessful(joined5), true);
        const joined6 = yield* Fiber.join(active);
        Assert.strictEquals(Result.isFailure(joined6), true);
        const current16 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current16, 2);
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    for (const kind of ["reported", "metadata"] as const) {
      yield* Test.test(
        `returns the exact ${kind} failure observation and recovers on the next request`,
      )(function* () {
        const broken = yield* Ref.make(false);
        const { watcher, first, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "inject-missing-metadata",
              setup(build) {
                build.onEnd((result) => {
                  if (Ref.getUnsafe(broken) && kind === "metadata") {
                    result.metafile = undefined;
                  }
                });
              },
            },
          ],
        });
        yield* watcher.refresh;
        yield* Ref.set(broken, true);
        if (kind === "reported") {
          yield* project.write(
            "confect/notes.spec.ts",
            "export const value = ;",
          );
        }
        const refreshed = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(refreshed), false);
        Assert.ok(
          refreshed._tag === "Observed" && refreshed.outcome._tag === "Failed",
        );
        Assert.strictEquals(
          refreshed.outcome.failures[0]._tag,
          kind === "reported" ? "BuildFailed" : "InvalidBuildResult",
        );
        Assert.equals(
          (yield* watcher.diagnostics).errors,
          WatchBuild.messages(refreshed.outcome),
        );
        const current17 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current17, 2);
        yield* Ref.set(broken, false);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 2;",
        );
        const actual45 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual45), true);
        const current18 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current18, 3);
        Assert.equals((yield* watcher.diagnostics).errors, []);
      });
    }

    for (const kind of [
      "operation",
      "reported-with-success",
      "unobserved-reported",
      "unobserved-success",
    ] as const) {
      yield* Test.test(
        `preserves error precedence for ${kind} without reusing a historical observation`,
      )(function* () {
        const broken = yield* Ref.make(false);
        const operationFailure = new Error("service stopped");
        const reportedFailure = { errors: [{ text: "rebuild rejected" }] };
        const { watcher, first, project } = yield* controlledWatcher({
          rebuild: (actual) => {
            if (!Ref.getUnsafe(broken)) {
              return actual.rebuild();
            }
            switch (kind) {
              case "operation":
                return actual.rebuild().then(
                  () => {
                    throw operationFailure;
                  },
                  () => {
                    throw operationFailure;
                  },
                );
              case "reported-with-success":
                return actual.rebuild().then(() => {
                  throw reportedFailure;
                });
              case "unobserved-reported":
                return Promise.reject(reportedFailure);
              case "unobserved-success":
                return Promise.resolve({
                  errors: [],
                  warnings: [],
                  mangleCache: undefined,
                  outputFiles: undefined,
                  metafile: undefined,
                });
            }
          },
        });
        yield* project.write("confect/notes.spec.ts", "export const value = ;");
        const actual47 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual47), false);
        yield* Ref.set(broken, true);
        if (kind === "reported-with-success") {
          yield* project.write(
            "confect/notes.spec.ts",
            "export const value = 2;",
          );
        }
        const refreshed = yield* watcher.refresh.pipe(Effect.result);
        Assert.ok(refreshed._tag === "Failure");
        Assert.hasTag(refreshed.failure, "WatcherOperationError");
        Assert.propertyEquals(refreshed.failure, "operation", "rebuild");
        Assert.equals(
          refreshed.failure.cause,
          kind === "operation"
            ? operationFailure
            : kind === "unobserved-success"
              ? "esbuild completed without a build observation"
              : reportedFailure.errors,
        );
        const current19 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current19, 2);
        yield* Ref.set(broken, false);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 3;",
        );
        const actual48 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual48), true);
        const current20 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current20, 3);
      });
    }

    for (const file of ["confect/extra.impl.ts", "convex/convex.config.ts"]) {
      yield* Test.test({
        label: `pins the context and immediately invalidates queued creation of ${file}`,
        timeout: 15_000,
      })(
        Effect.gen(function* () {
          const blocked = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const actual49 = yield* Effect.context();
          const runPromise = Effect.runPromiseWith(actual49);
          const shouldBlock = yield* Ref.make(false);
          const { watcher, first, project, events, configEvents, contexts } =
            yield* controlledWatcher({
              plugins: [
                {
                  name: "gate-context-replacement",
                  setup(build) {
                    build.onEnd(() =>
                      Ref.getUnsafe(shouldBlock)
                        ? runPromise(
                            Effect.gen(function* () {
                              yield* Deferred.succeed(blocked, undefined);
                              yield* Deferred.await(release);
                            }),
                          )
                        : undefined,
                    );
                  },
                },
              ],
            });
          yield* watcher.refresh;
          yield* watcher.refresh;
          yield* watcher.next;
          yield* Ref.set(shouldBlock, true);
          const refreshing = yield* watcher.refresh.pipe(Effect.forkScoped);
          yield* Deferred.await(blocked);
          yield* project.write(file, "export const value = 2;");
          yield* Queue.offer(
            pipe(file, String.startsWith("confect/")) ? events : configEvents,
            {
              _tag: "Create",
              path: `${project.root}/${file}`,
            },
          );
          yield* Effect.yieldNow;
          const prematurelyDisposed = yield* Deferred.isDone(first.disposing);
          const queued = yield* watcher.pending;
          yield* Ref.set(shouldBlock, false);
          yield* Deferred.succeed(release, undefined);
          const joined7 = yield* Fiber.join(refreshing);
          Assert.strictEquals(Watcher.isRefreshSuccessful(joined7), true);
          const replacement = yield* Queue.take(contexts);
          Assert.strictEquals(prematurelyDisposed, false);
          Assert.strictEquals(
            queued.work._tag,
            pipe(file, String.startsWith("confect/")) ? "Impls" : "Full",
          );
          const done8 = yield* Deferred.isDone(first.disposed);
          Assert.strictEquals(done8, true);
          const actual51 = yield* watcher.refresh;
          Assert.strictEquals(Watcher.isRefreshSuccessful(actual51), true);
          const current21 = yield* Ref.get(replacement.rebuilds);
          Assert.strictEquals(current21, 1);
          const current22 = yield* Ref.get(first.rebuilds);
          Assert.strictEquals(current22, 3);
          Assert.strictEquals((yield* watcher.pending).work._tag, "Full");
        }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
      );
    }

    yield* Test.test({
      label: "cleans up an interrupted request before later build completions",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const blocked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const actual52 = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(actual52);
        const shouldBlock = yield* Ref.make(true);
        const { watcher, first, project } = yield* controlledWatcher({
          plugins: [
            {
              name: "gate-interrupted-refresh",
              setup(build) {
                build.onEnd(() =>
                  Ref.getUnsafe(shouldBlock)
                    ? runPromise(
                        Effect.gen(function* () {
                          yield* Deferred.succeed(blocked, undefined);
                          yield* Deferred.await(release);
                        }),
                      )
                    : undefined,
                );
              },
            },
          ],
        });
        const refreshing = yield* watcher.refresh.pipe(Effect.forkScoped);
        yield* Deferred.await(blocked);
        yield* Fiber.interrupt(refreshing);
        yield* Ref.set(shouldBlock, false);
        yield* Deferred.succeed(release, undefined);
        yield* watcher.next;
        yield* Effect.promise(() => first.actual.rebuild());
        yield* project.write("confect/notes.spec.ts", "export const value = ;");
        const actual54 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual54), false);
        const current23 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current23, 2);
        yield* project.write(
          "confect/notes.spec.ts",
          "export const value = 2;",
        );
        const actual55 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual55), true);
        const current24 = yield* Ref.get(first.rebuilds);
        Assert.strictEquals(current24, 3);
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );
  });

  yield* Test.suite({
    label: "directory watch recovery",
    shared: NodeServices.layer,
    layer: TestServices.live,
  })(function* () {
    yield* Test.test({
      label:
        "settles initially empty topology and acknowledges a recursive-watch rescan",
      timeout: 15_000,
    })(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* makeWatchProject([]);
        const confect = path.join(project.root, "confect");
        const error = PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "watch",
          pathOrDescriptor: confect,
          cause: {
            code: "ENOENT",
            syscall: "scandir",
            path: path.join(confect, "removed"),
          },
        });
        const fail = yield* Deferred.make<void>();
        const restored = yield* Deferred.make<void>();
        const subscriptions = yield* Ref.make(0);

        const watcher = yield* Watcher.make();
        yield* watcher.run.pipe(
          Effect.provideContext(project.directories),
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            watch: (directory) =>
              directory === confect
                ? subscriptions.pipe(
                    Ref.updateAndGet(Number.increment),
                    Effect.map((count) =>
                      count === 1
                        ? fail.pipe(
                            Deferred.await,
                            Stream.fromEffect,
                            Stream.flatMap(() => Stream.fail(error)),
                          )
                        : Deferred.succeed(restored, undefined).pipe(
                            Stream.fromEffect,
                            Stream.drain,
                            Stream.concat(Stream.never),
                          ),
                    ),
                    Stream.unwrap,
                  )
                : Stream.never,
          }),
          Effect.forkScoped,
        );
        Assert.strictEquals((yield* watcher.next).work._tag, "Full");
        const actual56 = yield* watcher.refresh;
        Assert.strictEquals(Watcher.isRefreshSuccessful(actual56), true);
        yield* Deferred.succeed(fail, undefined);
        yield* Deferred.await(restored);
        Assert.strictEquals((yield* watcher.next).work._tag, "Full");
        Assert.strictEquals((yield* watcher.pending).work._tag, "None");
        const current25 = yield* Ref.get(subscriptions);
        Assert.strictEquals(current25, 2);
      }).pipe(Effect.scoped, Effect.timeout("10 seconds")),
    );

    for (const { name, code, child, recover } of [
      {
        name: "removed child directory",
        code: "ENOENT",
        child: true,
        recover: true,
      },
      {
        name: "removed root directory",
        code: "ENOENT",
        child: false,
        recover: false,
      },
      {
        name: "permission failure",
        code: "EACCES",
        child: true,
        recover: false,
      },
    ]) {
      yield* Test.test({
        label: `handles ${name} without hiding unrelated errors`,
        timeout: 15_000,
      })(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* makeWatchProject();
        const confect = path.join(project.root, "confect");
        const error = PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "watch",
          pathOrDescriptor: confect,
          cause: {
            code,
            syscall: "scandir",
            path: child ? path.join(confect, "removed") : confect,
          },
        });
        const restored = yield* Deferred.make<void>();
        const subscriptions = yield* Ref.make(0);

        const watcher = yield* Watcher.make();
        const running = watcher.run.pipe(
          Effect.provideContext(project.directories),
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            watch: (directory, options) =>
              directory === confect
                ? subscriptions.pipe(
                    Ref.updateAndGet(Number.increment),
                    Effect.map((count) =>
                      count === 1
                        ? Stream.fail(error)
                        : Deferred.succeed(restored, undefined).pipe(
                            Stream.fromEffect,
                            Stream.drain,
                            Stream.concat(Stream.never),
                          ),
                    ),
                    Stream.unwrap,
                  )
                : fs.watch(directory, options),
          }),
        );
        if (recover) {
          const fiber = yield* running.pipe(Effect.forkScoped);
          yield* Deferred.await(restored).pipe(Effect.timeout("5 seconds"));
          yield* Fiber.interrupt(fiber);
          const current26 = yield* Ref.get(subscriptions);
          Assert.strictEquals(current26, 2);
        } else {
          const result = yield* running.pipe(Effect.result);
          Assert.ok(result._tag === "Failure");
          Assert.strictEquals(result.failure, error);
          const current27 = yield* Ref.get(subscriptions);
          Assert.strictEquals(current27, 1);
        }
      });
    }
  });

  yield* Test.test(
    "recognizes OperationError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof Watcher>("Watcher");
    yield* RuntimeMarker.verify({
      original: Watcher.OperationError,
      copy: copy.OperationError,
      typeId: "~@confect/cli/Watcher/OperationError",
      fields: { operation: "watch", cause: "boom" },
      wire: {
        _tag: "WatcherOperationError",
        operation: "watch",
        cause: "boom",
      },
    });
  });
});
