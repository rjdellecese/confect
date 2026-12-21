import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Result from "effect/Result";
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

const prepare = Effect.fn("Generation.prepare")(function* (
  workingDirectory: string,
  batch: WatchBatch.WatchBatch,
) {
  const result = yield* Project.discover(workingDirectory).pipe(
    Effect.flatMap(ConfectApp.fromProject),
    Effect.flatMap((confectApp) =>
      Effect.fromResult(ConvexApp.fromConfectApp(confectApp)).pipe(
        Effect.map((convexApp) => Build.Checked({ confectApp, convexApp })),
      ),
    ),
    Effect.result,
  );
  if (Result.isSuccess(result)) {
    return result.success;
  }
  const error = result.failure;
  const recovery = yield* batch.recovery;
  if (recovery._tag === "Unpaired") {
    const bootstrap = yield* Effect.result(
      Bootstrap.fromProject(recovery.declarations),
    );
    if (Result.isFailure(bootstrap)) {
      return Build.Rejected({
        error: bootstrap.failure,
        editorBootstrap: Option.none(),
      });
    }
    const inspection = yield* Effect.result(
      Bootstrap.inspectDeclarations(bootstrap.success),
    );
    return Build.Rejected({
      error: Result.isFailure(inspection) ? inspection.failure : error,
      editorBootstrap: Option.some(bootstrap.success),
    });
  }
  return Build.Rejected({
    error,
    editorBootstrap:
      recovery._tag === "Helpers"
        ? Option.some(recovery.bootstrap)
        : Option.none(),
  });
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
) => {
  switch (error._tag) {
    case "ModuleConflictError":
      return inputs.observeFile(error.existingFilePath, "OutputRepair");
    case "ModifiedOutputError":
      return inputs.observeFile(error.absoluteFilePath, "OutputRepair");
    case "InvalidManifestError":
      return inputs.observeFile(error.manifestFilePath, "OutputRepair");
    case "UnsafeOutputPathError":
      return inputs.observeFile(error.fileSystemPath, "OutputRepair");
    case "PlatformError":
      return Effect.void;
  }
};

type Write<Selection> = (
  selection: Selection,
) => ReturnType<typeof ConvexModules.write>;
type Step = readonly [Option.Option<ConvexModules.WatchEvent>, State];

/**
 * @internal
 */
export const watch = (
  workingDirectory: string,
  writeComplete: Write<ConvexApp.ConvexApp>,
  writeHelpers: Write<EditorBootstrap>,
) => {
  const next = Effect.fn("Generation.next")(function* (
    state: State,
  ): Effect.fn.Return<Step, never, Path.Path | FileSystem.FileSystem> {
    const previous =
      state._tag === "Initial" ? WatchInputs.empty : state.inputs;
    if (state._tag === "Ready" || state._tag === "Failed") {
      yield* Effect.succeed(previous).pipe(WatchInputs.awaitChange);
    }
    if (state._tag !== "Initial") {
      yield* Effect.sleep("50 millis");
    }
    const before = yield* WatchInputs.refresh(previous);
    const changedPaths = WatchInputs.changedPaths(previous, before);
    if (
      (state._tag === "Ready" || state._tag === "Failed") &&
      Array.isArrayEmpty(changedPaths)
    ) {
      return [Option.none(), state];
    }
    const notify =
      state._tag === "Interrupted" ? state.notify : state._tag !== "Ready";
    const batch = yield* WatchBatch.make(
      state._tag === "Ready"
        ? {
            confectApp: state.confectApp,
            changedPaths,
            loaderOnlyPaths: WatchInputs.loaderOnlyPaths(previous),
          }
        : undefined,
    );
    const previousInputs =
      state._tag === "Failed" ? WatchInputs.generationInputs(before) : before;
    const snapshot = batch.inputs.snapshot.pipe(
      Effect.map((inputs) => HashMap.union(inputs, previousInputs)),
    );
    const interrupted = Effect.map(snapshot, (inputs): Step => [
      Option.none(),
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
    if (Option.isNone(build) || (yield* isStale)) {
      return yield* interrupted;
    }
    const generation = build.value;
    const failed = Effect.fnUntraced(function* (
      error: ConvexModules.WatchError,
    ): Effect.fn.Return<Step> {
      return [
        Option.some(WatchEvent.Failed({ error })),
        State.Failed({ inputs: yield* snapshot }),
      ];
    });
    if (generation._tag === "Rejected") {
      if (Option.isSome(generation.editorBootstrap)) {
        const helperWriteAttempt = yield* Effect.result(
          writeHelpers(generation.editorBootstrap.value),
        );
        if (Result.isFailure(helperWriteAttempt)) {
          yield* recordOutputFailure(batch.inputs, helperWriteAttempt.failure);
          return yield* failed(helperWriteAttempt.failure);
        }
      }
      if (yield* isStale) {
        return yield* interrupted;
      }
      return yield* failed(generation.error);
    }
    const writeAttempt = yield* Effect.result(
      writeComplete(generation.convexApp),
    );
    if (yield* isStale) {
      return yield* interrupted;
    }
    if (Result.isFailure(writeAttempt)) {
      yield* recordOutputFailure(batch.inputs, writeAttempt.failure);
      return yield* failed(writeAttempt.failure);
    }
    const writeResult = writeAttempt.success;
    const { confectApp, convexApp } = generation;
    if (notify) {
      const notification = yield* Effect.result(
        notifyConvex(convexApp, writeResult),
      );
      if (Result.isFailure(notification)) {
        return yield* failed(notification.failure);
      }
    }
    return [
      Option.some(
        WatchEvent.Ready({
          writeResult,
          actionOnlySpecsWithContextReuse:
            convexApp.actionOnlySpecsWithContextReuse,
        }),
      ),
      State.Ready({ inputs: yield* batch.inputs.snapshot, confectApp }),
    ];
  });
  return Stream.unfold<
    State,
    Option.Option<ConvexModules.WatchEvent>,
    never,
    FileSystem.FileSystem | Path.Path
  >(State.Initial(), next).pipe(
    Stream.filter(Option.isSome),
    Stream.map((event) => event.value),
  );
};
