import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as ConfectApp from "../ConfectApp";
import * as ConvexApp from "../ConvexApp";
import type * as ConvexModules from "../ConvexModules";
import * as Project from "../Project";
import * as Bootstrap from "./Bootstrap";
import * as WatchBatch from "./WatchBatch";
import * as WatchInputs from "./WatchInputs";

/**
 * @internal
 */
export type EditorBootstrap = Bootstrap.Bootstrap<WatchBatch.Declarations>;

type State = Data.TaggedEnum<{
  Initial: Record<never, never>;
  Ready: {
    readonly inputs: WatchInputs.WatchInputs;
    readonly confectApp: ConfectApp.ConfectApp;
  };
  Failed: { readonly inputs: WatchInputs.WatchInputs };
  Interrupted: {
    readonly inputs: WatchInputs.WatchInputs;
    readonly notify: boolean;
  };
}>;
const State = Data.taggedEnum<State>();
const WatchEvent = Data.taggedEnum<ConvexModules.WatchEvent>();

type Build = Data.TaggedEnum<{
  Checked: {
    readonly confectApp: ConfectApp.ConfectApp;
    readonly convexApp: ConvexApp.ConvexApp;
  };
  Rejected: {
    readonly error: ConvexModules.WatchError;
    readonly editorBootstrap: Option.Option<EditorBootstrap>;
  };
}>;
const Build = Data.taggedEnum<Build>();

const rejected = (
  error: ConvexModules.WatchError,
  bootstrap?: EditorBootstrap,
) =>
  Effect.succeed(
    Build.Rejected({
      error,
      editorBootstrap: Option.fromUndefinedOr(bootstrap),
    }),
  );

const recoverUnpaired = Effect.fnUntraced(function* (
  declarations: WatchBatch.Declarations,
  error: ConvexModules.WatchError,
) {
  const bootstrap = yield* Bootstrap.fromProject(declarations);
  const diagnostic = yield* Bootstrap.inspectDeclarations(bootstrap).pipe(
    Effect.as(error),
    Effect.catch(Effect.succeed),
  );
  return yield* rejected(diagnostic, bootstrap);
}, Effect.catch(rejected));

const prepare = Effect.fn("Generation.prepare")(function* (
  workingDirectory: string,
  batch: WatchBatch.WatchBatch,
) {
  return yield* Project.discover(workingDirectory, {
    requireConvexFunctionsDirectory: true,
  }).pipe(
    Effect.flatMap(ConfectApp.fromProject),
    Effect.flatMap((confectApp) =>
      Effect.fromResult(ConvexApp.fromConfectApp(confectApp)).pipe(
        Effect.map((convexApp) => Build.Checked({ confectApp, convexApp })),
      ),
    ),
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        const recovery = yield* batch.recovery;
        return yield* Match.valueTags(recovery, {
          Unavailable: () => rejected(error),
          Helpers: ({ bootstrap }) => rejected(error, bootstrap),
          Unpaired: ({ declarations }) => recoverUnpaired(declarations, error),
        });
      }),
    ),
  );
});

const notifyConvex = Effect.fn("Generation.notifyConvex")(function* (
  convexApp: ConvexApp.ConvexApp,
  writeResult: ConvexModules.WriteResult,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const schemaPath = convexApp.path.join(
    convexApp.outputDirectories.functionsDirectory,
    "schema.ts",
  );
  if (!Array.contains(writeResult.writtenFilePaths, schemaPath)) {
    const now = yield* Effect.map(DateTime.now, DateTime.toDateUtc);
    yield* fileSystem.utimes(schemaPath, now, now);
  }
});

const recordOutputFailure = (
  inputs: WatchInputs.Recorder,
  error: ConvexModules.WriteError,
) =>
  Match.valueTags(error, {
    ModuleConflictError: ({ existingFilePath }) =>
      inputs.observeFile(existingFilePath, "RetryOnly"),
    ModifiedOutputError: ({ absoluteFilePath }) =>
      inputs.observeFile(absoluteFilePath, "RetryOnly"),
    InvalidManifestError: ({ manifestFilePath }) =>
      inputs.observeFile(manifestFilePath, "RetryOnly"),
    UnsafeOutputPathError: ({ fileSystemPath }) =>
      inputs.observeFile(fileSystemPath, "RetryOnly"),
    PlatformError: () => Effect.void,
  });

type Write<Selection> = (
  selection: Selection,
  acknowledgeOutput: WatchInputs.Recorder["acknowledgeOutput"],
) => ReturnType<typeof ConvexModules.write>;
type SettledStep<Tag extends ConvexModules.WatchEvent["_tag"]> = readonly [
  Data.TaggedEnum.Value<ConvexModules.WatchEvent, Tag>,
  Data.TaggedEnum.Value<State, Tag>,
];
type Step =
  | SettledStep<"Ready">
  | SettledStep<"Failed">
  | readonly [
      undefined,
      Data.TaggedEnum.Value<State, "Ready" | "Failed" | "Interrupted">,
    ];

const refreshAfterEdits = (inputs: WatchInputs.WatchInputs) =>
  WatchInputs.refresh(inputs).pipe(Effect.delay("50 millis"));

/**
 * @internal
 */
export const watch = (
  workingDirectory: string,
  writeComplete: Write<ConvexApp.ConvexApp>,
  writeHelpers: Write<EditorBootstrap>,
) => {
  const runBatch = Effect.fn("Generation.runBatch")(function* (
    previousInputs: WatchInputs.WatchInputs,
    notify: boolean,
    revision?: WatchBatch.Revision,
  ): Effect.fn.Return<Step, never, Path.Path | FileSystem.FileSystem> {
    const batch = yield* WatchBatch.make(revision);
    const snapshot = batch.inputs.snapshot.pipe(
      Effect.map((inputs) => HashMap.union(inputs, previousInputs)),
    );
    const interrupted = Effect.map(snapshot, (inputs): Step => [
      undefined,
      State.Interrupted({ inputs, notify }),
    ]);
    const build = yield* Effect.raceFirst(
      prepare(workingDirectory, batch).pipe(
        Effect.provideService(WatchBatch.current, batch),
        Effect.asSome,
      ),
      WatchInputs.awaitChange(snapshot).pipe(Effect.as(Option.none())),
    );
    const isStale = WatchInputs.hasChanged(snapshot);
    const settledSnapshot = batch.inputs.snapshot.pipe(
      Effect.map((inputs) => HashMap.union(previousInputs, inputs)),
    );
    const changedDuringWrite = WatchInputs.hasChanged(settledSnapshot);
    const failed = Effect.fnUntraced(function* (
      error: ConvexModules.WatchError,
    ): Effect.fn.Return<Step> {
      return [
        WatchEvent.Failed({ error }),
        State.Failed({ inputs: yield* settledSnapshot }),
      ];
    });
    const writeFailed = (error: ConvexModules.WriteError) =>
      recordOutputFailure(batch.inputs, error).pipe(
        Effect.andThen(failed(error)),
      );
    const writeChecked = Effect.fnUntraced(function* ({
      confectApp,
      convexApp,
    }: Data.TaggedEnum.Value<Build, "Checked">) {
      const writeAttempt = yield* Effect.result(
        writeComplete(convexApp, batch.inputs.acknowledgeOutput),
      );
      if (yield* changedDuringWrite) {
        return yield* interrupted;
      }
      const ready = Effect.fnUntraced(function* (
        writeResult: ConvexModules.WriteResult,
      ) {
        if (notify) {
          yield* notifyConvex(convexApp, writeResult);
        }
        return [
          WatchEvent.Ready({
            writeResult,
            actionOnlySpecsWithContextReuse:
              convexApp.actionOnlySpecsWithContextReuse,
          }),
          State.Ready({ inputs: yield* batch.inputs.snapshot, confectApp }),
        ] satisfies Step;
      });
      return yield* Match.valueTags(writeAttempt, {
        Failure: ({ failure }) => writeFailed(failure),
        Success: ({ success }) => ready(success).pipe(Effect.catch(failed)),
      });
    });
    const writeEditorHelpers = Effect.fnUntraced(function* ({
      error,
      editorBootstrap,
    }: Data.TaggedEnum.Value<Build, "Rejected">) {
      const writeAttempt = yield* Match.valueTags(editorBootstrap, {
        None: () => Effect.void,
        Some: ({ value }) =>
          Effect.asVoid(writeHelpers(value, batch.inputs.acknowledgeOutput)),
      }).pipe(Effect.result);
      if (yield* changedDuringWrite) {
        return yield* interrupted;
      }
      return yield* Match.valueTags(writeAttempt, {
        Failure: ({ failure }) => writeFailed(failure),
        Success: () => failed(error),
      });
    });
    const settle = Match.typeTags<Build>()({
      Checked: writeChecked,
      Rejected: writeEditorHelpers,
    });
    return yield* Match.valueTags(build, {
      None: () => interrupted,
      Some: ({ value }) =>
        Effect.flatMap(isStale, (stale) =>
          stale ? interrupted : settle(value),
        ),
    });
  });
  const afterChange = Effect.fnUntraced(function* (
    state: Data.TaggedEnum.Value<State, "Ready" | "Failed">,
  ): Effect.fn.Return<Step, never, Path.Path | FileSystem.FileSystem> {
    yield* Effect.succeed(state.inputs).pipe(WatchInputs.awaitChange);
    const inputs = yield* refreshAfterEdits(state.inputs);
    const changedPaths = WatchInputs.changedPaths(state.inputs, inputs);
    if (Array.isArrayEmpty(changedPaths)) {
      return [undefined, state];
    }
    return yield* Match.valueTags(state, {
      Ready: ({ confectApp }) =>
        runBatch(inputs, false, {
          confectApp,
          changedPaths,
          loaderOnlyPaths: WatchInputs.loaderOnlyPaths(state.inputs),
        }),
      Failed: () => runBatch(WatchInputs.generationInputs(inputs), true),
    });
  });
  const next = Match.type<State>().pipe(
    Match.tag("Initial", () => runBatch(WatchInputs.empty, true)),
    Match.tag("Ready", "Failed", afterChange),
    Match.tag("Interrupted", ({ inputs, notify }) =>
      refreshAfterEdits(inputs).pipe(
        Effect.flatMap((currentInputs) => runBatch(currentInputs, notify)),
      ),
    ),
    Match.exhaustive,
  );
  return Stream.unfold<
    State,
    ConvexModules.WatchEvent | undefined,
    never,
    FileSystem.FileSystem | Path.Path
  >(State.Initial(), next).pipe(Stream.filter(Predicate.isNotUndefined));
};
