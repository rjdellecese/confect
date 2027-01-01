import * as Source from "../Source.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect File.Info omits ctime, needed to detect source restores with preserved mtimes.
import * as NodeFileSystem from "node:fs";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Filter from "effect/Filter";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as ModulePath from "./ModulePath";

type Version = Data.TaggedEnum<{
  File: {
    readonly inode: bigint;
    readonly modifiedNanoseconds: bigint;
    readonly changedNanoseconds: bigint;
    readonly size: bigint;
    readonly mode: bigint;
  };
  Directory: {
    readonly entries: ReadonlyArray<string>;
    readonly symbolicLinks: ReadonlyArray<string>;
  };
  Other: { readonly mode: bigint; readonly inode: bigint };
  Unavailable: { readonly reason: string };
}>;
const Version = Data.taggedEnum<Version>();

const ObservationRole = Schema.Literals(["Input", "LoaderOnly", "RetryOnly"]);
interface Probe {
  readonly absolutePath: Source.FileSystemPath;
  readonly kind:
    | "File"
    | "Directory"
    | "ImportShadows"
    | "BundleDirectory"
    | "InventoryDirectory";
}
interface Observation {
  readonly role: typeof ObservationRole.Type;
  readonly version: Version;
  readonly readVersion: Effect.Effect<Version>;
}

/**
 * @internal
 */
export type WatchInputs = HashMap.HashMap<Probe, Observation>;

/**
 * @internal
 */
export const empty = HashMap.empty<Probe, Observation>();

const fileVersion = (information: NodeFileSystem.BigIntStats): Version =>
  information.isFile()
    ? Version.File({
        inode: information.ino,
        size: information.size,
        mode: information.mode,
        modifiedNanoseconds: information.mtimeNs,
        changedNanoseconds: information.ctimeNs,
      })
    : Version.Other({ mode: information.mode, inode: information.ino });

type EntryFilter = (entry: FileSystem.DirectoryEntry) => boolean;

const isSourceEntry: EntryFilter = ({ name, type }) =>
  name !== "_generated" &&
  name !== "node_modules" &&
  (type !== "File" || /\.c?[jt]s$/u.test(name));

const isBundleEntry: EntryFilter = ({ name, type }) =>
  name !== "node_modules" &&
  (type !== "File" || /\.(?:[cm]?[jt]sx?|json)$/iu.test(name));

const directoryVersion = (
  entries: ReadonlyArray<FileSystem.DirectoryEntry>,
  include: EntryFilter,
) => {
  const [symbolicLinks, ordinaryEntries] = Array.partition(
    Array.filter(entries, include),
    Filter.fromPredicate(
      (entry: FileSystem.DirectoryEntry) => entry.type === "SymbolicLink",
    ),
  );
  return Version.Directory({
    entries: Array.sort(
      Array.map(ordinaryEntries, ({ name, type }) => `${type}:${name}`),
      String.Order,
    ),
    symbolicLinks: Array.sort(
      Array.map(symbolicLinks, ({ name }) => name),
      String.Order,
    ),
  });
};

/**
 * @internal
 */
export interface Recorder {
  readonly acknowledgeHelperEntries: (
    path: Path.Path,
    confectDirectory: string,
    written: ReadonlyArray<string>,
    removed: ReadonlyArray<string>,
  ) => Effect.Effect<void>;
  readonly acknowledgeOutput: (
    absolutePath: string,
    sourceText: string | undefined,
  ) => Effect.Effect<void>;
  readonly observeFile: (
    absolutePath: string,
    role?: typeof ObservationRole.Type,
  ) => Effect.Effect<void>;
  readonly observeSourceDirectory: (
    absolutePath: string,
  ) => Effect.Effect<void>;
  readonly readSourceDirectory: FileSystem.FileSystem["readDirectoryEntries"];
  readonly observeBundleCandidate: (
    path: Path.Path,
    candidate: string,
  ) => Effect.Effect<void>;
  readonly observeInventoryDirectory: (
    absolutePath: string,
    include?: EntryFilter,
  ) => Effect.Effect<void>;
  readonly observeImportShadows: (
    absolutePath: string,
    isShadow: EntryFilter,
  ) => Effect.Effect<void>;
  readonly observeWorkerFiles: (
    filePaths: ReadonlyArray<string>,
  ) => Effect.Effect<void>;
  readonly snapshot: Effect.Effect<WatchInputs>;
}

const withHelperEntries = (
  path: Path.Path,
  confectDirectory: string,
  written: ReadonlyArray<string>,
  removed: ReadonlyArray<string>,
): ((inputs: WatchInputs) => WatchInputs) => {
  const additions = Array.groupBy(
    Array.flatMap(written, (filePath) => {
      const segments = String.split(
        path.relative(confectDirectory, filePath),
        path.sep,
      );
      return Array.map(segments, (name, index) => ({
        directory: path.join(confectDirectory, ...Array.take(segments, index)),
        entry: `${index === segments.length - 1 ? "File" : "Directory"}:${name}`,
      }));
    }),
    ({ directory }) => directory,
  );
  const removals = Array.groupBy(removed, (filePath) => path.dirname(filePath));
  return HashMap.map((observation, probe) => {
    if (
      probe.kind !== "InventoryDirectory" &&
      probe.kind !== "BundleDirectory"
    ) {
      return observation;
    }
    const added = additions[probe.absolutePath];
    const deleted = removals[probe.absolutePath];
    if (added === undefined && deleted === undefined) {
      return observation;
    }
    const directory =
      added !== undefined &&
      observation.version._tag === "Unavailable" &&
      observation.version.reason === "NotFound"
        ? Version.Directory({ entries: [], symbolicLinks: [] })
        : observation.version;
    if (directory._tag !== "Directory") {
      return observation;
    }
    const retained = Array.difference(
      directory.entries,
      Array.map(deleted ?? [], (filePath) => `File:${path.basename(filePath)}`),
    );
    return {
      ...observation,
      version: Version.Directory({
        ...directory,
        entries: Array.sort(
          Array.dedupe([
            ...retained,
            ...Array.map(added ?? [], ({ entry }) => entry),
          ]),
          String.Order,
        ),
      }),
    };
  });
};

/**
 * @internal
 */
export const make = Effect.gen(function* (): Effect.gen.Return<
  Recorder,
  never,
  FileSystem.FileSystem
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const observations = yield* Ref.make(empty);
  const acknowledgeOutput = Effect.fnUntraced(function* (
    absolutePath: string,
    sourceText: string | undefined,
  ) {
    const probe: Probe = {
      absolutePath: Source.FileSystemPath.make(absolutePath),
      kind: "File",
    };
    const snapshot = yield* Ref.get(observations);
    const observed = HashMap.get(snapshot, probe);
    if (Option.isNone(observed)) {
      return;
    }
    const version = yield* observed.value.readVersion;
    const matches =
      sourceText === undefined
        ? version._tag === "Unavailable" && version.reason === "ENOENT"
        : version._tag === "File" &&
          (yield* fileSystem.readFile(absolutePath).pipe(
            Effect.match({
              onFailure: () => false,
              onSuccess: (contents) =>
                new TextDecoder("utf-8", { ignoreBOM: true }).decode(
                  contents,
                ) === sourceText,
            }),
          ));
    if (matches) {
      yield* Ref.update(
        observations,
        HashMap.set(probe, { ...observed.value, version }),
      );
    }
  });
  const observe = Effect.fnUntraced(function* (
    probe: Probe,
    readVersion: Effect.Effect<Version>,
    role: typeof ObservationRole.Type,
  ) {
    const observed = yield* Ref.get(observations);
    if (HashMap.has(observed, probe)) {
      return;
    }
    const version = yield* readVersion;
    yield* Ref.update(observations, (current) =>
      HashMap.has(current, probe)
        ? current
        : HashMap.set(current, probe, { version, readVersion, role }),
    );
  });
  const observeFile = (
    absolutePath: string,
    role: typeof ObservationRole.Type = "Input",
  ) =>
    ModulePath.isInstalled(absolutePath)
      ? Effect.void
      : observe(
          {
            absolutePath: Source.FileSystemPath.make(absolutePath),
            kind: "File",
          },
          Effect.tryPromise({
            try: () =>
              NodeFileSystem.promises.stat(absolutePath, { bigint: true }),
            catch: (cause) =>
              Predicate.hasProperty(cause, "code") &&
              Predicate.isString(cause.code)
                ? cause.code
                : "Unknown",
          }).pipe(
            Effect.match({
              onFailure: (reason) => Version.Unavailable({ reason }),
              onSuccess: fileVersion,
            }),
          ),
          role,
        );
  const readDirectory = (absolutePath: string, include: EntryFilter) => {
    const listing = Effect.result(
      fileSystem.readDirectoryEntries(absolutePath),
    );
    const version = (result: Effect.Success<typeof listing>) =>
      Result.match(result, {
        onFailure: (error) =>
          Version.Unavailable({ reason: error.reason._tag }),
        onSuccess: (entries) => directoryVersion(entries, include),
      });
    return { listing, version, readVersion: Effect.map(listing, version) };
  };
  const readSourceDirectory = Effect.fnUntraced(function* (
    absolutePath: string,
  ) {
    const { listing, version, readVersion } = readDirectory(
      absolutePath,
      isSourceEntry,
    );
    const result = yield* listing;
    yield* Ref.update(observations, (current) =>
      HashMap.set(
        current,
        {
          absolutePath: Source.FileSystemPath.make(absolutePath),
          kind: "Directory",
        },
        { role: "Input", version: version(result), readVersion },
      ),
    );
    return yield* Effect.fromResult(result);
  });
  const observeDirectory = (
    absolutePath: string,
    kind: Exclude<Probe["kind"], "File">,
    include: EntryFilter,
  ) =>
    observe(
      { absolutePath: Source.FileSystemPath.make(absolutePath), kind },
      readDirectory(absolutePath, include).readVersion,
      "Input",
    );
  const observeBundleCandidate = Effect.fnUntraced(function* (
    path: Path.Path,
    candidate: string,
  ) {
    if (ModulePath.isInstalled(candidate)) {
      return;
    }
    for (const [absolutePath, name] of [
      [path.dirname(candidate), path.basename(candidate)],
      [candidate, "index"],
    ] as const) {
      yield* observeFile(absolutePath);
      yield* observeDirectory(absolutePath, "BundleDirectory", isBundleEntry);
      const inputs = yield* Ref.get(observations);
      const { version } = HashMap.getUnsafe(inputs, {
        absolutePath: Source.FileSystemPath.make(absolutePath),
        kind: "BundleDirectory",
      });
      if (version._tag === "Directory") {
        const sourceStem = String.replace(name, /\.[cm]?jsx?$/iu, "");
        for (const link of version.symbolicLinks) {
          const linkStem = String.replace(
            link,
            /\.(?:[cm]?[jt]sx?|json)$/iu,
            "",
          );
          if (linkStem === name || linkStem === sourceStem) {
            yield* observeFile(path.join(absolutePath, link));
          }
        }
      }
    }
  });
  const observeWorkerFiles = (filePaths: ReadonlyArray<string>) =>
    Effect.forEach(
      filePaths,
      (filePath) => observeFile(filePath, "LoaderOnly"),
      {
        concurrency: 1,
        discard: true,
      },
    );
  return {
    acknowledgeOutput,
    acknowledgeHelperEntries: (...args) =>
      Ref.update(observations, withHelperEntries(...args)),
    observeFile,
    observeSourceDirectory: (directory) =>
      observeDirectory(directory, "Directory", isSourceEntry),
    readSourceDirectory,
    observeBundleCandidate,
    observeInventoryDirectory: (directory, include = () => true) =>
      ModulePath.isInstalled(directory)
        ? Effect.void
        : observeDirectory(directory, "InventoryDirectory", include),
    observeImportShadows: (directory, isShadow) =>
      observeDirectory(directory, "ImportShadows", isShadow),
    observeWorkerFiles,
    snapshot: Ref.get(observations),
  };
});

/**
 * @internal
 */
export const refresh = Effect.fnUntraced(function* (inputs: WatchInputs) {
  const current = yield* Effect.forEach(
    inputs,
    ([probe, { readVersion, role }]) =>
      Effect.map(
        readVersion,
        (version) => [probe, { readVersion, version, role }] as const,
      ),
    { concurrency: 16 },
  );
  return HashMap.fromIterable(current);
});

/**
 * @internal
 */
export const loaderOnlyPaths = (inputs: WatchInputs) =>
  Array.flatMap(Array.fromIterable(inputs), ([probe, { role }]) =>
    role === "LoaderOnly" ? [probe.absolutePath] : [],
  );

/**
 * @internal
 */
export const generationInputs = (inputs: WatchInputs) =>
  HashMap.filter(inputs, ({ role }) => role !== "RetryOnly");

/**
 * @internal
 */
export const changedPaths = (previous: WatchInputs, current: WatchInputs) =>
  Array.dedupe(
    Array.flatMap(Array.fromIterable(previous), ([probe, { version }]) =>
      Equal.equals(HashMap.getUnsafe(current, probe).version, version)
        ? []
        : [probe.absolutePath],
    ),
  );

/**
 * @internal
 */
export const hasChanged = (
  snapshot: Effect.Effect<WatchInputs>,
  previousInputs = empty,
) =>
  Effect.gen(function* () {
    const inputs = yield* snapshot;
    const newProbes = HashMap.isEmpty(previousInputs)
      ? inputs
      : HashMap.filter(
          inputs,
          ({ version }, probe) =>
            probe.kind === "ImportShadows" ||
            !HashMap.has(previousInputs, probe) ||
            (probe.kind === "Directory" &&
              !Equal.equals(
                HashMap.getUnsafe(previousInputs, probe).version,
                version,
              )),
        );
    const matches = yield* Effect.forEach(
      [...previousInputs, ...newProbes],
      ([, { readVersion, version }]) =>
        Effect.map(readVersion, (current) => Equal.equals(current, version)),
      { concurrency: 16 },
    );
    return Array.contains(matches, false);
  });

/**
 * @internal
 */
export const awaitChange = (
  snapshot: Effect.Effect<WatchInputs>,
  previousInputs = empty,
) =>
  hasChanged(snapshot, previousInputs).pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: Boolean }),
    Effect.delay("100 millis"),
    Effect.asVoid,
  );

/**
 * @internal
 */
export const refreshAfterEdits = (inputs: WatchInputs) =>
  refresh(inputs).pipe(Effect.delay("50 millis"));
