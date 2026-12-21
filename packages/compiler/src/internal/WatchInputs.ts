import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as String from "effect/String";
import * as ModulePath from "./ModulePath";

type Version = Data.TaggedEnum<{
  File: {
    readonly inode: bigint | undefined;
    readonly modified: number | undefined;
    readonly size: bigint;
    readonly mode: number;
  };
  Directory: { readonly entries: ReadonlyArray<string> };
  Other: { readonly type: string };
  Unavailable: { readonly reason: string };
}>;
const Version = Data.taggedEnum<Version>();

interface Observation {
  readonly loaderOnly: boolean;
  readonly version: Version;
  readonly readVersion: Effect.Effect<Version>;
}

/**
 * @internal
 */
export type WatchInputs = HashMap.HashMap<string, Observation>;

/**
 * @internal
 */
export const empty = HashMap.empty<string, Observation>();

const fileVersion = (information: FileSystem.File.Info): Version =>
  information.type === "File"
    ? Version.File({
        inode: Option.getOrUndefined(information.ino),
        size: information.size,
        mode: information.mode,
        modified: Option.getOrUndefined(information.mtime)?.getTime(),
      })
    : Version.Other({ type: information.type });

const directoryVersion = (entries: ReadonlyArray<FileSystem.DirectoryEntry>) =>
  Version.Directory({
    entries: Array.sort(
      Array.flatMap(entries, ({ name, type }) =>
        name === "_generated" || name === "node_modules"
          ? []
          : type === "Directory" || /\.c?[jt]s$/u.test(name)
            ? [`${type}:${name}`]
            : [],
      ),
      String.Order,
    ),
  });

/**
 * @internal
 */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const observations = yield* Ref.make(empty);
  const observe = Effect.fnUntraced(function* (
    absolutePath: string,
    readVersion: Effect.Effect<Version>,
    loaderOnly: boolean,
  ) {
    const observed = yield* Ref.get(observations);
    if (HashMap.has(observed, absolutePath)) {
      return;
    }
    const version = yield* readVersion;
    yield* Ref.update(
      observations,
      HashMap.set(absolutePath, { version, readVersion, loaderOnly }),
    );
  });
  const observeFile = (absolutePath: string, loaderOnly = false) =>
    ModulePath.isInstalled(absolutePath)
      ? Effect.void
      : observe(
          absolutePath,
          fileSystem.stat(absolutePath).pipe(
            Effect.match({
              onFailure: (error) =>
                Version.Unavailable({ reason: error.reason._tag }),
              onSuccess: fileVersion,
            }),
          ),
          loaderOnly,
        );
  const observeDirectory = (absolutePath: string) =>
    observe(
      absolutePath,
      fileSystem.readDirectoryEntries(absolutePath).pipe(
        Effect.match({
          onFailure: (error) =>
            Version.Unavailable({ reason: error.reason._tag }),
          onSuccess: directoryVersion,
        }),
      ),
      false,
    );
  const observeWorkerFiles = (filePaths: ReadonlyArray<string>) =>
    Effect.forEach(filePaths, (filePath) => observeFile(filePath, true), {
      concurrency: 1,
      discard: true,
    });
  return {
    observeFile,
    observeDirectory,
    observeWorkerFiles,
    snapshot: Ref.get(observations),
  };
});

/**
 * @internal
 */
export type Recorder = Effect.Success<typeof make>;

/**
 * @internal
 */
export const refresh = Effect.fnUntraced(function* (inputs: WatchInputs) {
  const current = yield* Effect.forEach(
    inputs,
    ([absolutePath, { readVersion, loaderOnly }]) =>
      Effect.map(
        readVersion,
        (version) =>
          [absolutePath, { readVersion, version, loaderOnly }] as const,
      ),
    { concurrency: 16 },
  );
  return HashMap.fromIterable(current);
});

/**
 * @internal
 */
export const loaderOnlyPaths = (inputs: WatchInputs) =>
  Array.flatMap(Array.fromIterable(inputs), ([filePath, { loaderOnly }]) =>
    loaderOnly ? [filePath] : [],
  );

/**
 * @internal
 */
export const changedPaths = (previous: WatchInputs, current: WatchInputs) =>
  Array.flatMap(Array.fromIterable(previous), ([absolutePath, { version }]) =>
    Equal.equals(HashMap.getUnsafe(current, absolutePath).version, version)
      ? []
      : [absolutePath],
  );

/**
 * @internal
 */
export const hasChanged = (snapshot: Effect.Effect<WatchInputs>) =>
  Effect.gen(function* () {
    const inputs = yield* snapshot;
    const current = yield* refresh(inputs);
    return Array.isArrayNonEmpty(changedPaths(inputs, current));
  });

/**
 * @internal
 */
export const awaitChange = (snapshot: Effect.Effect<WatchInputs>) =>
  hasChanged(snapshot).pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: Boolean }),
    Effect.delay("100 millis"),
    Effect.asVoid,
  );
