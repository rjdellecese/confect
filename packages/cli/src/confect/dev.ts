import * as Command from "effect/cli/Command";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as esbuild from "esbuild";
import * as Ansi from "../Ansi";
import * as SyncState from "../SyncState";
import type { OptionalFile } from "../EntryPoint";
import * as Watcher from "../Watcher";
import * as Evaluation from "../Evaluation";
import { ConvexDirectory } from "../ConvexDirectory";
import * as FunctionPaths from "../FunctionPaths";
import * as GenerationSnapshot from "../GenerationSnapshot";
import type { ImplModulePath } from "../ImplModulePath";
import type * as GroupPath from "../GroupPath";
import type * as GroupPaths from "../GroupPaths";
import {
  logCoalescedBuildErrors,
  logCoalescedBuildWarnings,
  logFunctionAdded,
  logFunctionRemoved,
  logPending,
  logSuccess,
} from "../log";
import { ProjectRoot } from "../ProjectRoot";
import {
  generateAuthConfig,
  generateCrons,
  generateHttp,
  removePathIfExists,
  touchConvexSchema,
} from "../utils";

const changeChar = (change: "Added" | "Removed" | "Modified") =>
  Match.value(change).pipe(
    Match.literalsExhaustive({
      Added: () => ({ char: "+", color: Ansi.green }),
      Removed: () => ({ char: "-", color: Ansi.red }),
      Modified: () => ({ char: "~", color: Ansi.magenta }),
    }),
  );

const logFileChangeIndented = Effect.fnUntraced(function* (
  change: "Added" | "Removed" | "Modified",
  fullPath: string,
) {
  const projectRoot = yield* ProjectRoot.get;
  const path = yield* Path.Path;

  const prefix = projectRoot + path.sep;
  const suffix = pipe(fullPath, String.startsWith(prefix))
    ? pipe(fullPath, String.slice(prefix.length))
    : fullPath;

  const { char, color } = changeChar(change);

  yield* Console.log(
    `${color(char)} ${Ansi.blackBright(prefix)}${color(suffix)}`,
  );
});

const logForGroups = (
  groupPaths: GroupPaths.GroupPaths,
  fnPaths: FunctionPaths.FunctionPaths,
  logFn: typeof logFunctionAdded,
) =>
  Effect.forEach(
    groupPaths,
    (gp) =>
      fnPaths.pipe(
        HashSet.filter((fp) => Equal.equals(fp.groupPath, gp)),
        Array.fromIterable,
        Effect.forEach(logFn, { concurrency: 1 }),
      ),
    { concurrency: 1 },
  );

/**
 * Recover from a failed evaluation, logging its diagnostic unless esbuild
 * failed to bundle a module while the watcher, which reports build errors,
 * holds errors of its own.
 */
const catchAndLog =
  (watcher: Watcher.Watcher) =>
  <A, R>(
    effect: Effect.Effect<A, Evaluation.EvaluationError, R>,
  ): Effect.Effect<Option.Option<A>, never, R> =>
    effect.pipe(
      Effect.asSome,
      Effect.catchTag("EvaluationError", ({ diagnostic, bundleFailed }) =>
        watcher.diagnostics.pipe(
          Effect.flatMap(({ errors }) =>
            bundleFailed && Array.isReadonlyArrayNonEmpty(errors)
              ? Effect.void
              : Console.error(diagnostic),
          ),
          Effect.as(Option.none<A>()),
        ),
      ),
    );

const validate = (
  watcher: Watcher.Watcher,
  paths: ReadonlyArray<ImplModulePath>,
  snapshot: GenerationSnapshot.GenerationSnapshot,
) =>
  Effect.gen(function* () {
    if (Array.isReadonlyArrayNonEmpty(paths)) {
      const validated = yield* Evaluation.validate(paths).pipe(
        catchAndLog(watcher),
      );
      if (Option.isNone(validated)) {
        return SyncState.Outcome.ValidationFailed({ paths, snapshot });
      }
    }
    return SyncState.Outcome.Succeeded({ snapshot });
  });

const logFunctionPathDiff = Effect.fnUntraced(function* (
  previous: FunctionPaths.FunctionPaths,
  current: FunctionPaths.FunctionPaths,
) {
  const {
    functionsAdded,
    functionsRemoved,
    groupsRemoved,
    groupsAdded,
    groupsChanged,
  } = FunctionPaths.diff(previous, current);

  yield* logForGroups(groupsRemoved, functionsRemoved, logFunctionRemoved);
  yield* logForGroups(groupsAdded, functionsAdded, logFunctionAdded);
  yield* Effect.forEach(
    groupsChanged,
    Effect.fnUntraced(function* (gp: GroupPath.GroupPath) {
      yield* functionsAdded.pipe(
        HashSet.filter((fp) => Equal.equals(fp.groupPath, gp)),
        Array.fromIterable,
        Effect.forEach(logFunctionAdded, { concurrency: 1 }),
      );
      yield* functionsRemoved.pipe(
        HashSet.filter((fp) => Equal.equals(fp.groupPath, gp)),
        Array.fromIterable,
        Effect.forEach(logFunctionRemoved, { concurrency: 1 }),
      );
    }),
    { concurrency: 1 },
  );
});

/**
 * @internal
 */
export const dev = Command.make("dev", {}, () =>
  Effect.gen(function* () {
    yield* logPending("Performing initial sync…");
    const previousFunctionPaths = yield* Evaluation.loadPreviousFunctionPaths;

    const watcher = yield* Watcher.make();

    yield* Effect.all([watcher.run, syncLoop(previousFunctionPaths, watcher)], {
      concurrency: "unbounded",
    });
  }),
).pipe(Command.withDescription("Start the Confect development server"));

const esbuildMessageKey = (m: esbuild.Message): string =>
  `${m.location?.file ?? ""}:${m.location?.line ?? ""}:${m.location?.column ?? ""}:${m.text}`;

const dedupeWatcherMessages = (
  messages: ReadonlyArray<esbuild.Message>,
): ReadonlyArray<esbuild.Message> =>
  pipe(
    messages,
    Array.dedupeWith(
      (messageA, messageB) =>
        esbuildMessageKey(messageA) === esbuildMessageKey(messageB),
    ),
  );

const watcherMessagesSignature = (
  messages: ReadonlyArray<esbuild.Message>,
): string =>
  pipe(
    messages,
    Array.map(esbuildMessageKey),
    Array.dedupe,
    Array.sort(Order.String),
    Array.join("\n"),
  );

/**
 * Log any watcher messages (errors or warnings) that haven't already been
 * logged at their current signature. Suppresses the per-watcher fanout that
 * happens when one root cause (e.g. a missing import) breaks every entry
 * point's build at the same source location.
 */
const logChangedWatcherMessages = Effect.fnUntraced(function* (
  messages: ReadonlyArray<esbuild.Message>,
  lastLoggedSignatureRef: Ref.Ref<string>,
  log: (messages: ReadonlyArray<esbuild.Message>) => Effect.Effect<void>,
) {
  const signature = watcherMessagesSignature(messages);
  const previous = yield* Ref.get(lastLoggedSignatureRef);
  if (signature === previous) {
    return;
  }
  yield* Ref.set(lastLoggedSignatureRef, signature);
  if (messages.length === 0) {
    return;
  }
  yield* log(dedupeWatcherMessages(messages));
});

const syncLoop = Effect.fnUntraced(function* (
  initialFunctionPaths: FunctionPaths.FunctionPaths,
  watcher: Watcher.Watcher,
) {
  const functionPathsRef = yield* Ref.make(initialFunctionPaths);
  const lastLoggedErrorsRef = yield* Ref.make<string>("");
  const lastLoggedWarningsRef = yield* Ref.make<string>("");
  const phaseRef = yield* Ref.make<SyncState.Phase>(
    SyncState.Phase.Bootstrapping(),
  );
  const optionalPendingRef = yield* Ref.make(HashSet.empty<OptionalFile>());
  const logMessages = Effect.gen(function* () {
    const { errors, warnings } = yield* watcher.diagnostics;
    yield* logChangedWatcherMessages(
      errors,
      lastLoggedErrorsRef,
      logCoalescedBuildErrors,
    );
    yield* logChangedWatcherMessages(
      warnings,
      lastLoggedWarningsRef,
      logCoalescedBuildWarnings,
    );
  });

  return yield* Effect.forever(
    Effect.gen(function* () {
      yield* Effect.logDebug("Running sync loop…");
      const pending = yield* watcher.next;

      const phase = yield* Ref.get(phaseRef);
      const firstSync = SyncState.Phase.$is("Bootstrapping")(phase);
      if (!firstSync) {
        yield* logMessages;
      }

      if (!SyncState.isDirty(pending)) {
        return;
      }

      const optional = yield* Ref.updateAndGet(
        optionalPendingRef,
        HashSet.union(pending.optional),
      );
      const operation = SyncState.plan(phase, pending);
      yield* Effect.logDebug("Planned development sync").pipe(
        Effect.annotateLogs({
          phase: phase._tag,
          work: pending.work._tag,
          operation: operation._tag,
        }),
      );
      if (
        !firstSync &&
        !(
          SyncState.Operation.$is("Validate")(operation) &&
          operation.paths.length === 0
        )
      ) {
        yield* logPending("Dependencies may have changed, reloading…");
      }

      const regenerate = (
        generation: typeof Evaluation.generateSnapshot,
        failed: SyncState.Outcome,
      ) =>
        Effect.gen(function* () {
          const current = yield* generation.pipe(
            Effect.tap((snapshot) =>
              Effect.gen(function* () {
                const nextFunctionPaths =
                  GenerationSnapshot.functionPaths(snapshot);
                const previous = yield* Ref.get(functionPathsRef);
                yield* logFunctionPathDiff(previous, nextFunctionPaths);
                yield* Ref.set(functionPathsRef, nextFunctionPaths);
              }),
            ),
            catchAndLog(watcher),
          );
          if (Option.isNone(current)) {
            return failed;
          }
          const refreshed = yield* watcher.refresh.pipe(Effect.result);
          if (Result.isFailure(refreshed)) {
            yield* Console.error(
              `Dependency watcher could not ${refreshed.failure.operation}: ${globalThis.String(refreshed.failure.cause)}`,
            );
            return SyncState.Outcome.ReconciliationFailed();
          }
          if (!Watcher.isRefreshSuccessful(refreshed.success)) {
            yield* logMessages;
            return SyncState.Outcome.ReconciliationFailed();
          }
          return SyncState.Outcome.Succeeded({ snapshot: current.value });
        });

      const outcome = yield* SyncState.Operation.$match(operation, {
        Generate: () =>
          regenerate(
            Evaluation.generateSnapshot,
            SyncState.Outcome.GenerationFailed(),
          ),
        Validate: ({ paths, snapshot }) => validate(watcher, paths, snapshot),
        Update: ({ snapshot, declarations, paths }) =>
          regenerate(
            Evaluation.updateDeclarations(snapshot, declarations, paths),
            SyncState.Outcome.UpdateFailed({ snapshot, declarations, paths }),
          ),
      });
      yield* Ref.set(phaseRef, SyncState.transition(outcome));
      if (SyncState.shouldRetry(phase, outcome)) {
        yield* watcher.requestRetry;
      }
      if (!SyncState.Outcome.$is("Succeeded")(outcome)) {
        return;
      }

      const dirtyOptionalFiles = [
        ...(HashSet.has(optional, "Http")
          ? [syncOptionalFile(generateHttp, "http.ts")]
          : []),
        ...(HashSet.has(optional, "Crons")
          ? [syncOptionalFile(generateCrons, "crons.ts")]
          : []),
        ...(HashSet.has(optional, "Auth")
          ? [syncOptionalFile(generateAuthConfig, "auth.config.ts")]
          : []),
      ];

      yield* Array.isReadonlyArrayNonEmpty(dirtyOptionalFiles)
        ? Effect.all(dirtyOptionalFiles, { concurrency: "unbounded" })
        : Effect.void;
      yield* Ref.set(optionalPendingRef, HashSet.empty());

      if (SyncState.needsDeploymentNotification(phase)) {
        yield* touchConvexSchema;
      }

      const remaining = yield* watcher.pending;
      const { errors } = yield* watcher.diagnostics;
      if (!SyncState.isDirty(remaining) && errors.length === 0) {
        yield* logSuccess("Generated files are up-to-date");
      }
    }),
  );
});

const syncOptionalFile = (generate: typeof generateHttp, convexFile: string) =>
  pipe(
    generate,
    Effect.andThen(
      Option.match({
        onSome: ({ change, convexFilePath }) =>
          Match.value(change).pipe(
            Match.when("Unchanged", () => Effect.void),
            Match.whenOr("Added", "Modified", (addedOrModified) =>
              logFileChangeIndented(addedOrModified, convexFilePath),
            ),
            Match.exhaustive,
          ),
        onNone: () =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const convexDirectory = yield* ConvexDirectory.get;
            const convexFilePath = path.join(convexDirectory, convexFile);

            if (yield* fs.exists(convexFilePath)) {
              yield* removePathIfExists(convexFilePath);
              yield* logFileChangeIndented("Removed", convexFilePath);
            }
          }),
      }),
    ),
  );
