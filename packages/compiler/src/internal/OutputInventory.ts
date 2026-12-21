import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ConvexApp from "../ConvexApp";

const UnsafeOutputPathErrorTypeId =
  "~@confect/compiler/ConvexModules/UnsafeOutputPathError";

/**
 * A path escapes the package, crosses an ownership boundary, or would follow a
 * link or replace a non-file in an output tree.
 *
 * @category Errors
 */
export class UnsafeOutputPathError extends Schema.TaggedError<UnsafeOutputPathError>()(
  "UnsafeOutputPathError",
  { fileSystemPath: Schema.String },
) {
  readonly [UnsafeOutputPathErrorTypeId] = UnsafeOutputPathErrorTypeId;
  static is(value: unknown): value is UnsafeOutputPathError {
    return Predicate.hasProperty(value, UnsafeOutputPathErrorTypeId);
  }
  override get message() {
    return `${this.fileSystemPath}: Expected an ordinary output path inside the app package. Keep links outside the generated trees and reload after changing roots.`;
  }
}

const ModuleConflictErrorTypeId =
  "~@confect/compiler/ConvexModules/ModuleConflictError";

/**
 * An existing file occupies a generated module's path or a portable alias of
 * it. The writer never adopts an untracked file, even with identical contents.
 *
 * @category Errors
 */
export class ModuleConflictError extends Schema.TaggedError<ModuleConflictError>()(
  "ModuleConflictError",
  { existingFilePath: Schema.String, outputFilePath: Schema.String },
) {
  readonly [ModuleConflictErrorTypeId] = ModuleConflictErrorTypeId;
  static is(value: unknown): value is ModuleConflictError {
    return Predicate.hasProperty(value, ModuleConflictErrorTypeId);
  }
  override get message() {
    return `${this.existingFilePath}: Move this file before generating ${this.outputFilePath}.`;
  }
}

type Directories = ConvexApp.ConvexApp["outputDirectories"];
type Entry = ConvexApp.FileOrigin & {
  readonly kind: "File" | "Directory" | "Boundary";
};

const unsafe = (fileSystemPath: string) =>
  UnsafeOutputPathError.make({ fileSystemPath });

const checkRoot = Effect.fn("OutputInventory.checkRoot")(function* (
  packageRoot: string,
  directory: string,
  physicalDirectory: string,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  for (const root of [directory, physicalDirectory]) {
    const relativePath = path.relative(packageRoot, root);
    if (
      relativePath === "" ||
      path.isAbsolute(relativePath) ||
      /(?:^|[/\\])(?:\.\.|_generated|node_modules)(?:[/\\]|$)/iu.test(
        relativePath,
      )
    ) {
      return yield* unsafe(root);
    }
  }
  const parent = yield* fileSystem.realPath(path.dirname(directory));
  if (
    path.join(parent, path.basename(directory)) !== physicalDirectory ||
    (yield* fileSystem.realPath(directory)) !== physicalDirectory
  ) {
    return yield* unsafe(directory);
  }
});

const scan = (
  directories: Directories,
  directory: string,
): Effect.Effect<
  ReadonlyArray<Entry>,
  PlatformError.PlatformError | UnsafeOutputPathError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fileSystem.readDirectoryEntries(directory);
    const origin = (absoluteFilePath: string) => ({
      absoluteFilePath,
      logicalModulePath: Array.join(
        String.split(
          path.relative(directories.packageRoot, absoluteFilePath),
          path.sep,
        ),
        "/",
      ),
    });
    if (
      String.startsWith(
        directory,
        `${directories.functionsDirectory}${path.sep}`,
      ) &&
      Array.some(entries, ({ name }) => /^convex\.config\.[jt]s$/iu.test(name))
    ) {
      return [{ ...origin(directory), kind: "Boundary" }];
    }
    const children = yield* Effect.forEach(
      entries,
      Effect.fnUntraced(function* ({ name, type }) {
        const absoluteFilePath = path.join(directory, name);
        const file = origin(absoluteFilePath);
        if (
          String.toLowerCase(name) === "node_modules" ||
          (directory === directories.functionsDirectory &&
            String.toLowerCase(name) === "_generated")
        ) {
          return [{ ...file, kind: "Boundary" } as const];
        }
        if (type === "File") {
          return [{ ...file, kind: type } as const];
        }
        if (type !== "Directory") {
          return yield* unsafe(absoluteFilePath);
        }
        return yield* scan(directories, absoluteFilePath);
      }),
      { concurrency: 1 },
    );
    return [
      { ...origin(directory), kind: "Directory" },
      ...Array.flatten(children),
    ];
  });

const moduleExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const moduleStem = (absoluteFilePath: string) =>
  String.toLowerCase(String.replace(absoluteFilePath, moduleExtension, ""));

/**
 * @internal
 */
export const read = Effect.fn("OutputInventory.read")(function* (
  directories: Directories,
) {
  const { packageRoot, functionsDirectory, confectDirectory } = directories;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* checkRoot(
    packageRoot,
    functionsDirectory,
    directories.physicalFunctionsDirectory,
  );
  yield* checkRoot(
    packageRoot,
    confectDirectory,
    directories.physicalConfectDirectory,
  );
  const helperDirectory = path.join(confectDirectory, "_generated");
  const confectEntries =
    yield* fileSystem.readDirectoryEntries(confectDirectory);
  const helperEntries = Array.filter(
    confectEntries,
    ({ name }) => String.toLowerCase(name) === "_generated",
  );
  if (
    Array.some(
      helperEntries,
      ({ name, type }) => name !== "_generated" || type !== "Directory",
    )
  ) {
    return yield* unsafe(helperDirectory);
  }
  const entries = [
    ...(yield* scan(directories, functionsDirectory)),
    ...(helperEntries.length === 0
      ? []
      : yield* scan(directories, helperDirectory)),
  ];
  const files = Array.filter(entries, ({ kind }) => kind === "File");
  const modules = Array.sort(
    Array.filter(files, ({ absoluteFilePath }) => {
      const name = path.basename(absoluteFilePath);
      return (
        moduleExtension.test(name) &&
        (!/^[.#]|[.].*[.]/u.test(name) || /^auth\.config\./iu.test(name))
      );
    }),
    Order.mapInput(String.Order, (entry: Entry) => entry.logicalModulePath),
  );
  const entriesByPortablePath = Array.groupBy(entries, ({ absoluteFilePath }) =>
    String.toLowerCase(absoluteFilePath),
  );
  const modulesByStem = Array.groupBy(modules, ({ absoluteFilePath }) =>
    moduleStem(absoluteFilePath),
  );
  const checkPath = (outputFilePath: string) =>
    Result.gen(function* () {
      const root = String.startsWith(
        outputFilePath,
        `${functionsDirectory}${path.sep}`,
      )
        ? functionsDirectory
        : helperDirectory;
      if (
        !String.startsWith(outputFilePath, `${root}${path.sep}`) ||
        path.resolve(outputFilePath) !== outputFilePath
      ) {
        return yield* Result.fail(unsafe(outputFilePath));
      }
      const segments = String.split(
        path.relative(root, outputFilePath),
        path.sep,
      );
      if (
        root === functionsDirectory &&
        String.toLowerCase(segments[0]) === "_generated"
      ) {
        return yield* Result.fail(unsafe(outputFilePath));
      }
      for (const entry of modulesByStem[moduleStem(outputFilePath)] ?? []) {
        if (entry.absoluteFilePath !== outputFilePath) {
          return yield* Result.fail(
            ModuleConflictError.make({
              existingFilePath: entry.absoluteFilePath,
              outputFilePath,
            }),
          );
        }
      }
      for (const index of Array.range(0, segments.length - 1)) {
        const ancestor = path.join(root, ...Array.take(segments, index + 1));
        if (
          /^(?:node_modules|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$/iu.test(
            segments[index],
          )
        ) {
          return yield* Result.fail(unsafe(ancestor));
        }
        const expectedKind =
          index === segments.length - 1 ? "File" : "Directory";
        for (const entry of entriesByPortablePath[
          String.toLowerCase(ancestor)
        ] ?? []) {
          if (
            entry.kind !== expectedKind ||
            entry.absoluteFilePath !== ancestor
          ) {
            return yield* Result.fail(unsafe(entry.absoluteFilePath));
          }
        }
      }
    });
  const manifestFilePath = path.join(helperDirectory, ".confect-outputs.json");
  yield* Effect.fromResult(checkPath(manifestFilePath));
  return {
    manifestFilePath,
    hasManifest: Record.has(
      entriesByPortablePath,
      String.toLowerCase(manifestFilePath),
    ),
    checkPath,
    modules,
    functionsDirectoryPrefix: `${functionsDirectory}${path.sep}`,
  };
});
