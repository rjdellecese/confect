/**
 * Locate application inputs before any generated helpers exist. Discovery
 * checks names, pairing and ownership without evaluating application code.
 */
import * as Identifier from "@confect/core/Identifier";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Equivalence from "effect/Equivalence";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Source from "./Source";
import * as ModulePath from "./internal/ModulePath";
import * as OutputManifest from "./internal/OutputManifest";
import * as WatchBatch from "./internal/WatchBatch";

/**
 * @internal
 */
export const watchBuilds = WatchBatch.watchBuilds;

/**
 * @internal
 */
export interface BundleInputs {
  readonly observeFile: (
    absoluteFilePath: Source.FileSystemPath,
  ) => Effect.Effect<void>;
  readonly observeCandidate: (
    path: Path.Path,
    candidate: string,
  ) => Effect.Effect<void>;
}

/**
 * @internal
 */
export const bundleInputs: Effect.Effect<BundleInputs | undefined> = Effect.map(
  WatchBatch.bundleInputs,
  (inputs) =>
    inputs === undefined
      ? undefined
      : {
          observeFile: (absoluteFilePath: Source.FileSystemPath) =>
            inputs.observeFile(absoluteFilePath),
          observeCandidate: inputs.observeBundleCandidate,
        },
);

const PackageTypeErrorTypeId = "~@confect/compiler/Project/PackageTypeError";

/**
 * The owning package must explicitly select ESM for the application.
 *
 * @category Errors
 */
export class PackageTypeError extends Schema.TaggedError<PackageTypeError>()(
  "PackageTypeError",
  { manifestFilePath: Source.FileSystemPath },
) {
  readonly [PackageTypeErrorTypeId] = PackageTypeErrorTypeId;
  static is(value: unknown): value is PackageTypeError {
    return Predicate.hasProperty(value, PackageTypeErrorTypeId);
  }
  get dependencyPaths() {
    return [this.manifestFilePath] as const;
  }
  override get message() {
    return `${this.manifestFilePath}: Set "type": "module" in the Confect app package and use ESM imports and exports.`;
  }
}

const CommonJsSourceErrorTypeId =
  "~@confect/compiler/Project/CommonJsSourceError";

/**
 * A CommonJS file would otherwise be silently skipped by source discovery.
 *
 * @category Errors
 */
export class CommonJsSourceError extends Schema.TaggedError<CommonJsSourceError>()(
  "CommonJsSourceError",
  { absoluteFilePath: Source.FileSystemPath },
) {
  readonly [CommonJsSourceErrorTypeId] = CommonJsSourceErrorTypeId;
  static is(value: unknown): value is CommonJsSourceError {
    return Predicate.hasProperty(value, CommonJsSourceErrorTypeId);
  }
  get dependencyPaths() {
    return [this.absoluteFilePath] as const;
  }
  override get message() {
    return `${this.absoluteFilePath}: Convert this CommonJS source to ESM. Use .ts for Confect declarations.`;
  }
}

const UnsupportedSourceEntryErrorTypeId =
  "~@confect/compiler/Project/UnsupportedSourceEntryError";

/**
 * Discovery found a symbolic link or another entry it could not identify as an
 * ordinary file or directory in the Confect source tree.
 *
 * @category Errors
 */
export class UnsupportedSourceEntryError extends Schema.TaggedError<UnsupportedSourceEntryError>()(
  "UnsupportedSourceEntryError",
  { fileSystemPath: Source.FileSystemPath },
) {
  readonly [UnsupportedSourceEntryErrorTypeId] =
    UnsupportedSourceEntryErrorTypeId;
  static is(value: unknown): value is UnsupportedSourceEntryError {
    return Predicate.hasProperty(value, UnsupportedSourceEntryErrorTypeId);
  }
  get dependencyPaths() {
    return [this.fileSystemPath] as const;
  }
  override get message() {
    return `${this.fileSystemPath}: Use an ordinary file or directory in the Confect source tree. Discovery does not follow symbolic links.`;
  }
}

const MissingRootErrorTypeId = "~@confect/compiler/Project/MissingRootError";

/**
 * No package manifest encloses the starting directory.
 *
 * @category Errors
 */
class MissingRootError extends Schema.TaggedError<MissingRootError>()(
  "MissingRootError",
  {
    workingDirectory: Schema.String,
  },
) {
  readonly [MissingRootErrorTypeId] = MissingRootErrorTypeId;
  static is(value: unknown): value is MissingRootError {
    return Predicate.hasProperty(value, MissingRootErrorTypeId);
  }
  get dependencyPaths() {
    return [this.workingDirectory] as const;
  }
  override get message() {
    return `${this.workingDirectory}: No enclosing package.json`;
  }
}

const ReadErrorTypeId = "~@confect/compiler/Project/ReadError";

/**
 * A filesystem operation failed. `cause` retains the platform operation and
 * system error, including missing or unreadable directories.
 *
 * @category Errors
 */
export class ReadError extends Schema.TaggedError<ReadError>()("ReadError", {
  fileSystemPath: Source.FileSystemPath,
  cause: Schema.declare(PlatformError.isPlatformError),
  dependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
}) {
  readonly [ReadErrorTypeId] = ReadErrorTypeId;
  static is(value: unknown): value is ReadError {
    return Predicate.hasProperty(value, ReadErrorTypeId);
  }
  override get message() {
    return `${this.fileSystemPath}: ${this.cause.message}`;
  }
}

const InvalidConfigurationErrorTypeId =
  "~@confect/compiler/Project/InvalidConfigurationError";

/**
 * `convex.json` could not be decoded as a project configuration.
 *
 * @category Errors
 */
export class InvalidConfigurationError extends Schema.TaggedError<InvalidConfigurationError>()(
  "InvalidConfigurationError",
  {
    convexConfigurationFilePath: Source.FileSystemPath,
    cause: Schema.declare(Schema.isSchemaError),
  },
) {
  readonly [InvalidConfigurationErrorTypeId] = InvalidConfigurationErrorTypeId;
  static is(value: unknown): value is InvalidConfigurationError {
    return Predicate.hasProperty(value, InvalidConfigurationErrorTypeId);
  }
  get dependencyPaths() {
    return [this.convexConfigurationFilePath] as const;
  }
  override get message() {
    return `${this.convexConfigurationFilePath}: Expected a JSON object with an optional non-empty functions path. ${this.cause.message}`;
  }
}

const DirectoryConflictErrorTypeId =
  "~@confect/compiler/Project/DirectoryConflictError";

/**
 * The functions root would occupy the same directory as the Confect sources.
 *
 * @category Errors
 */
export class DirectoryConflictError extends Schema.TaggedError<DirectoryConflictError>()(
  "DirectoryConflictError",
  {
    convexConfigurationFilePath: Source.FileSystemPath,
    functionsDirectory: Source.FunctionsDirectory,
  },
) {
  readonly [DirectoryConflictErrorTypeId] = DirectoryConflictErrorTypeId;
  static is(value: unknown): value is DirectoryConflictError {
    return Predicate.hasProperty(value, DirectoryConflictErrorTypeId);
  }
  get dependencyPaths() {
    return [this.convexConfigurationFilePath] as const;
  }
  override get message() {
    return `${this.convexConfigurationFilePath}: Choose a functions directory distinct from ${this.functionsDirectory}`;
  }
}

const ApplicationDefinitionConflictErrorTypeId =
  "~@confect/compiler/Project/ApplicationDefinitionConflictError";

/**
 * Both `confect/app.ts` and an unmanaged Convex configuration exist. Keep one
 * app definition so every build uses the same mounts.
 *
 * @category Errors
 */
export class ApplicationDefinitionConflictError extends Schema.TaggedError<ApplicationDefinitionConflictError>()(
  "ApplicationDefinitionConflictError",
  {
    confectDefinitionFilePath: Source.FileSystemPath,
    functionsDefinitionFilePath: Source.FileSystemPath,
    manifestFilePath: Source.FileSystemPath,
  },
) {
  readonly [ApplicationDefinitionConflictErrorTypeId] =
    ApplicationDefinitionConflictErrorTypeId;
  static is(value: unknown): value is ApplicationDefinitionConflictError {
    return Predicate.hasProperty(
      value,
      ApplicationDefinitionConflictErrorTypeId,
    );
  }
  get dependencyPaths() {
    return [
      this.confectDefinitionFilePath,
      this.functionsDefinitionFilePath,
      this.manifestFilePath,
    ] as const;
  }
  override get message() {
    return `Keep only one app definition: ${this.confectDefinitionFilePath} or ${this.functionsDefinitionFilePath}. If the latter was generated, restore the matching Confect ownership manifest.`;
  }
}

const InvalidOriginErrorTypeId =
  "~@confect/compiler/Project/InvalidOriginError";

/**
 * The module path does not match the required layout for its role.
 *
 * @category Errors
 */
class InvalidOriginError extends Schema.TaggedError<InvalidOriginError>()(
  "InvalidOriginError",
  {
    absoluteFilePath: Source.FileSystemPath,
    role: Source.Role,
    cause: Schema.declare(Schema.isSchemaError),
    dependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
  },
) {
  readonly [InvalidOriginErrorTypeId] = InvalidOriginErrorTypeId;
  static is(value: unknown): value is InvalidOriginError {
    return Predicate.hasProperty(value, InvalidOriginErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: Invalid ${this.role} origin: ${this.cause.message}`;
  }
}

const InvalidGroupSegmentErrorTypeId =
  "~@confect/compiler/Project/InvalidGroupSegmentError";

/**
 * A group directory or file stem cannot be used as an API segment.
 *
 * @category Errors
 */
export class InvalidGroupSegmentError extends Schema.TaggedError<InvalidGroupSegmentError>()(
  "InvalidGroupSegmentError",
  {
    absoluteFilePath: Source.FileSystemPath,
    groupSegment: Schema.String,
    cause: Schema.String,
    dependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
  },
) {
  readonly [InvalidGroupSegmentErrorTypeId] = InvalidGroupSegmentErrorTypeId;
  static is(value: unknown): value is InvalidGroupSegmentError {
    return Predicate.hasProperty(value, InvalidGroupSegmentErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.cause}`;
  }
}

const InvalidTableNameErrorTypeId =
  "~@confect/compiler/Project/InvalidTableNameError";

/**
 * A table file stem is not a valid application table identifier.
 *
 * @category Errors
 */
export class InvalidTableNameError extends Schema.TaggedError<InvalidTableNameError>()(
  "InvalidTableNameError",
  {
    absoluteFilePath: Source.FileSystemPath,
    tableName: Schema.String,
    cause: Schema.String,
    dependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
  },
) {
  readonly [InvalidTableNameErrorTypeId] = InvalidTableNameErrorTypeId;
  static is(value: unknown): value is InvalidTableNameError {
    return Predicate.hasProperty(value, InvalidTableNameErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.cause}`;
  }
}

const DuplicateTableErrorTypeId =
  "~@confect/compiler/Project/DuplicateTableError";

/**
 * Two definitions share a table name, even if they live in different folders.
 *
 * @category Errors
 */
export class DuplicateTableError extends Schema.TaggedError<DuplicateTableError>()(
  "DuplicateTableError",
  {
    firstTableSource: Source.Table,
    secondTableSource: Source.Table,
    dependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
  },
) {
  readonly [DuplicateTableErrorTypeId] = DuplicateTableErrorTypeId;
  static is(value: unknown): value is DuplicateTableError {
    return Predicate.hasProperty(value, DuplicateTableErrorTypeId);
  }
  get tableName() {
    return tableNameFromSource(this.firstTableSource);
  }
  override get message() {
    return `${this.secondTableSource.absoluteFilePath}: Table "${this.tableName}" is also defined by ${this.firstTableSource.logicalModulePath}`;
  }
}

const MissingSiblingErrorTypeId =
  "~@confect/compiler/Project/MissingSiblingError";

/**
 * A Spec or Impl has no sibling. The existing source determines which
 * counterpart is missing.
 *
 * @category Errors
 */
export class MissingSiblingError extends Schema.TaggedError<MissingSiblingError>()(
  "MissingSiblingError",
  {
    presentGroupSource: Schema.Union([Source.Spec, Source.Impl]),
    projectDependencyPaths: Schema.NonEmptyArray(Source.FileSystemPath),
  },
) {
  readonly [MissingSiblingErrorTypeId] = MissingSiblingErrorTypeId;
  static is(value: unknown): value is MissingSiblingError {
    return Predicate.hasProperty(value, MissingSiblingErrorTypeId);
  }
  get missingSiblingFilePath() {
    return Source.siblingFilePath(this.presentGroupSource);
  }
  get dependencyPaths() {
    return [
      ...this.projectDependencyPaths,
      this.presentGroupSource.absoluteFilePath,
      this.missingSiblingFilePath,
    ] as const;
  }
  override get message() {
    return `${this.presentGroupSource.absoluteFilePath}: Missing sibling ${this.missingSiblingFilePath}`;
  }
}

class GroupProto {
  declare protected readonly validatedGroup: void;
}

/**
 * A group name and its paired Spec and Impl files, before either file runs.
 *
 * @category Models
 */
export interface Group extends GroupProto {
  readonly groupName: Source.GroupName;
  readonly groupSpec: typeof Source.Spec.Type;
  readonly groupImpl: typeof Source.Impl.Type;
}

/**
 * A table name and its definition file, without the evaluated table schema.
 *
 * @category Models
 */
export interface Table {
  readonly tableName: Source.TableName;
  readonly tableSource: typeof Source.Table.Type;
}

class ProjectProto {
  declare protected readonly validatedProject: void;
}

/**
 * A discovered project with paired group Specs and Impls, unique table names
 * and paths to monitor for topology changes. `applicationDefinitionSource`
 * refers to `confect/app.ts` or the functions directory's `convex.config.ts`,
 * not the package's optional `convex.json`. Physical paths resolve links so
 * planning can check relative imports. If the Convex functions directory
 * doesn't exist, its physical path uses the resolved parent directory.
 *
 * @category Models
 */
export interface Project extends ProjectProto {
  readonly packageRoot: Source.PackageRoot;
  /**
   * Absolute app file targets keyed by exact specifier in the package.json
   * `browser` map. Convex uses esbuild's browser platform for isolate builds.
   *
   * @internal
   */
  readonly isolateBrowserRemaps: Readonly<Record<string, string>> | undefined;
  readonly functionsDirectory: Source.FunctionsDirectory;
  readonly confectDirectory: Source.ConfectDirectory;
  readonly physicalFunctionsDirectory: Source.FunctionsDirectory;
  readonly physicalConfectDirectory: Source.ConfectDirectory;
  readonly groups: ReadonlyArray<Group>;
  readonly tables: ReadonlyArray<Table>;
  readonly optionalEntrySources: ReadonlyArray<typeof Source.Entry.Type>;
  readonly applicationDefinitionSource:
    | typeof Source.ApplicationDefinition.Type
    | undefined;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
}

/**
 * Returns the group Specs in discovery order, excluding their Impls.
 *
 * @category Getters
 */
export const groupSpecSources = (project: Project) =>
  Array.map(project.groups, (group) => group.groupSpec);

/**
 * Returns the table sources in discovery order for inspection before loading
 * Specs.
 *
 * @category Getters
 */
export const tableSources = (project: Project) =>
  Array.map(project.tables, (table) => table.tableSource);

const tableNameFromSource = (tableSource: typeof Source.Table.Type) =>
  String.slice(
    0,
    -3,
  )(String.replace(/^.*\//u, "")(tableSource.logicalModulePath));

class UnpairedGroup extends Data.Class<{
  readonly groupName: Source.GroupName;
  readonly missingSibling: MissingSiblingError;
}> {}

type Inventory = Data.TaggedEnum<{
  Complete: { readonly project: Project };
  Unpaired: {
    readonly declarations: WatchBatch.Declarations;
    readonly error: MissingSiblingError;
  };
}>;
const Inventory = Data.taggedEnum<Inventory>();
const FunctionsDefinition = Schema.Literals([
  "Absent",
  "Authored",
  "Generated",
]);

const analyze = (
  path: Path.Path,
  projectDirectories: Pick<
    Project,
    | "packageRoot"
    | "isolateBrowserRemaps"
    | "functionsDirectory"
    | "confectDirectory"
    | "physicalFunctionsDirectory"
    | "physicalConfectDirectory"
  >,
  relativeFilePaths: ReadonlyArray<string>,
  functionsDefinition: typeof FunctionsDefinition.Type,
) =>
  Result.gen(function* () {
    const { packageRoot, functionsDirectory, confectDirectory } =
      projectDirectories;
    const functionsDefinitionFilePath = Source.FileSystemPath.make(
      path.join(functionsDirectory, "convex.config.ts"),
    );
    const confectDefinitionFilePath = Source.FileSystemPath.make(
      path.join(confectDirectory, "app.ts"),
    );
    const manifestFilePath = OutputManifest.filePath(path, confectDirectory);
    const hasConfectDefinition = Array.contains(relativeFilePaths, "app.ts");
    const hasAuthoredFunctionsDefinition = functionsDefinition === "Authored";
    if (hasConfectDefinition && hasAuthoredFunctionsDefinition) {
      return yield* Result.fail(
        ApplicationDefinitionConflictError.make({
          confectDefinitionFilePath,
          functionsDefinitionFilePath,
          manifestFilePath,
        }),
      );
    }
    const dependencyPaths = [
      Source.FileSystemPath.make(path.join(packageRoot, "package.json")),
      Source.FileSystemPath.make(path.join(packageRoot, "convex.json")),
      confectDirectory,
      functionsDefinitionFilePath,
      confectDefinitionFilePath,
      ...(functionsDefinition === "Absent" ? [] : [manifestFilePath]),
    ] as const;
    const validateSource = <SourceRole extends Source.Role>(
      role: SourceRole,
      absoluteFilePath: Source.FileSystemPath,
    ) =>
      Source.fromFile(path, packageRoot, role, absoluteFilePath).pipe(
        Result.mapError((cause) =>
          InvalidOriginError.make({
            absoluteFilePath,
            role,
            cause,
            dependencyPaths,
          }),
        ),
      );
    const availableFilePaths = HashSet.fromIterable(
      Array.map(relativeFilePaths, (relativeFilePath) =>
        Source.FileSystemPath.make(
          path.join(confectDirectory, relativeFilePath),
        ),
      ),
    );
    const validateTable = (absoluteFilePath: Source.FileSystemPath) =>
      Result.gen(function* () {
        const tableSource = yield* validateSource("table", absoluteFilePath);
        const tableName = tableNameFromSource(tableSource);
        const invalidTableName = (cause: string) =>
          InvalidTableNameError.make({
            absoluteFilePath,
            tableName,
            cause,
            dependencyPaths,
          });
        if (tableName.length > 64) {
          return yield* Result.fail(
            invalidTableName("Convex table names cannot exceed 64 characters."),
          );
        }
        yield* Result.try({
          try: () => Identifier.validateConfectTableIdentifier(tableName),
          catch: (cause) => invalidTableName(globalThis.String(cause)),
        });
        return { tableName: Source.TableName.make(tableName), tableSource };
      });
    const validateGroup = (
      groupName: string,
      role: typeof Source.Spec.Type.role | typeof Source.Impl.Type.role,
      absoluteFilePath: Source.FileSystemPath,
    ) =>
      Result.gen(function* () {
        yield* Result.all(
          Array.map(String.split(groupName, "/"), (groupSegment) =>
            Result.try({
              try: () =>
                Identifier.validateConfectFunctionIdentifier(groupSegment),
              catch: (cause) =>
                InvalidGroupSegmentError.make({
                  absoluteFilePath,
                  groupSegment,
                  cause: globalThis.String(cause),
                  dependencyPaths,
                }),
            }),
          ),
        );
        const presentGroupSource = yield* validateSource(
          role,
          absoluteFilePath,
        );
        const siblingFilePath = Source.siblingFilePath(presentGroupSource);
        if (!HashSet.has(availableFilePaths, siblingFilePath)) {
          return new UnpairedGroup({
            groupName: Source.GroupName.make(groupName),
            missingSibling: MissingSiblingError.make({
              presentGroupSource,
              projectDependencyPaths: dependencyPaths,
            }),
          });
        }
        return yield* Match.value(presentGroupSource).pipe(
          Match.discriminatorsExhaustive("role")({
            impl: () => Result.succeed(undefined),
            spec: (groupSpec) =>
              validateSource("impl", siblingFilePath).pipe(
                Result.map((groupImpl): Group =>
                  Object.assign(new GroupProto(), {
                    groupName: Source.GroupName.make(groupName),
                    groupSpec,
                    groupImpl,
                  }),
                ),
              ),
          }),
        );
      });
    const projectInputs = yield* Result.all(
      Array.map(relativeFilePaths, (relativeFilePath) => {
        const absoluteFilePath = Source.FileSystemPath.make(
          path.join(confectDirectory, relativeFilePath),
        );
        return Match.value(String.slice(relativeFilePath, 0, -3)).pipe(
          Match.when(Schema.is(Source.OptionalRole), (role) =>
            validateSource(role, absoluteFilePath),
          ),
          Match.when(String.startsWith("tables/"), () =>
            validateTable(absoluteFilePath),
          ),
          Match.orElse((fileStem) => {
            const groupFileMatch = /^(.*)\.([^.]+)$/u.exec(fileStem);
            if (groupFileMatch === null) {
              return Result.succeed(undefined);
            }
            return Match.value(groupFileMatch[2]).pipe(
              Match.whenOr("spec", "impl", (role) =>
                validateGroup(groupFileMatch[1], role, absoluteFilePath),
              ),
              Match.orElse(() => Result.succeed(undefined)),
            );
          }),
        );
      }),
    );
    const projectEntries = Array.filter(
      projectInputs,
      Predicate.isNotUndefined,
    );
    const isPairedGroup = (
      entry: (typeof projectEntries)[number],
    ): entry is Group => Predicate.hasProperty(entry, "groupSpec");
    const tables = Array.filterMap(projectEntries, (entry) =>
      Match.value(entry).pipe(
        Match.when({ tableSource: Match.any }, (table) => table),
        Match.result,
      ),
    );
    const duplicateTables = Array.findFirst(
      Record.values(Array.groupBy(tables, (table) => table.tableName)),
      (matchingTables) => matchingTables.length > 1,
    );
    if (Option.isSome(duplicateTables)) {
      const [firstTable, secondTable] = duplicateTables.value;
      return yield* Result.fail(
        DuplicateTableError.make({
          firstTableSource: firstTable.tableSource,
          secondTableSource: secondTable.tableSource,
          dependencyPaths,
        }),
      );
    }
    const declarations = {
      ...projectDirectories,
      tables,
      optionalEntrySources: Array.filter(
        projectEntries,
        Schema.is(Source.Entry),
      ),
      applicationDefinitionSource:
        hasConfectDefinition || hasAuthoredFunctionsDefinition
          ? yield* validateSource(
              "config",
              hasConfectDefinition
                ? confectDefinitionFilePath
                : functionsDefinitionFilePath,
            )
          : undefined,
      dependencyPaths,
    };
    const missing = Array.findFirst(projectEntries, (entry) =>
      Match.value(entry).pipe(
        Match.when(
          { missingSibling: Match.any },
          ({ missingSibling }) => missingSibling,
        ),
        Match.option,
      ),
    );
    return Match.valueTags(missing, {
      Some: ({ value: error }) =>
        Inventory.Unpaired({
          declarations: {
            ...declarations,
            groups: Array.filterMap(projectEntries, (entry) =>
              Match.value(entry).pipe(
                Match.when(isPairedGroup, (group) => group),
                Match.when(
                  { missingSibling: { presentGroupSource: { role: "spec" } } },
                  ({ groupName, missingSibling }) => ({
                    groupName: Source.GroupName.make(groupName),
                    groupSpec: missingSibling.presentGroupSource,
                  }),
                ),
                Match.result,
              ),
            ),
          },
          error,
        }),
      None: () =>
        Inventory.Complete({
          project: Object.assign(new ProjectProto(), {
            ...declarations,
            groups: Array.filterMap(projectEntries, (entry) =>
              Match.value(entry).pipe(
                Match.when(isPairedGroup, (group) => group),
                Match.result,
              ),
            ),
          }),
        }),
    });
  });

const mapReadError = (
  fileSystemPath: string,
  ...watchPaths: ReadonlyArray<string>
) =>
  Effect.mapError((cause: PlatformError.PlatformError) =>
    ReadError.make({
      fileSystemPath: Source.FileSystemPath.make(fileSystemPath),
      cause,
      dependencyPaths: Array.map(
        [fileSystemPath, ...watchPaths] as const,
        (path) => Source.FileSystemPath.make(path),
      ),
    }),
  );

const readOptional = <A>(
  effect: Effect.Effect<A, PlatformError.PlatformError>,
) =>
  Effect.catchIf(
    effect,
    (error) => error.reason._tag === "NotFound",
    () => Effect.undefined,
  );

/**
 * @internal
 */
export const findPackageRoot = Effect.fn("Project.findPackageRoot")(function* (
  workingDirectory: string,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const searchAncestors = (
    directory: string,
  ): Effect.Effect<Source.PackageRoot, ReadError | MissingRootError> =>
    Effect.gen(function* () {
      const manifestFilePath = path.join(directory, "package.json");
      const manifestInformation = yield* readOptional(
        fileSystem.stat(manifestFilePath),
      ).pipe(mapReadError(manifestFilePath));
      if (manifestInformation?.type === "File") {
        return Source.PackageRoot.make(directory);
      }
      const parentDirectory = path.dirname(directory);
      if (parentDirectory === directory) {
        return yield* MissingRootError.make({ workingDirectory });
      }
      return yield* searchAncestors(parentDirectory);
    });
  const startingDirectory = yield* fileSystem.realPath(workingDirectory).pipe(
    Effect.tapError(() =>
      Effect.flatMap(
        WatchBatch.current,
        (batch) =>
          batch?.inputs.observeFile(
            path.resolve(workingDirectory),
            "RetryOnly",
          ) ?? Effect.void,
      ),
    ),
    mapReadError(workingDirectory),
  );
  return yield* searchAncestors(startingDirectory);
});

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    type: Schema.optionalKey(Schema.String),
    version: Schema.optionalKey(Schema.Unknown),
    exports: Schema.optionalKey(
      Schema.Union([
        Schema.String,
        Schema.Record(Schema.String, Schema.Unknown),
        Schema.Array(Schema.Unknown),
      ]),
    ),
  }),
);

/**
 * @internal
 */
export const readPackageOwner = Effect.fn("Project.readPackageOwner")(
  function* (
    scope: string,
    appPackageRoot: string,
    observeDependency?: (manifestPath: string) => void,
  ) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const read = (directory: string) => {
      const manifestPath = path.join(directory, "package.json");
      observeDependency?.(manifestPath);
      return fileSystem
        .readFileString(manifestPath)
        .pipe(Effect.flatMap(Schema.decodeEffect(PackageManifest)));
    };
    const nearest = yield* read(scope);
    const owner = (
      directory: string,
      manifest: typeof PackageManifest.Type,
    ): Effect.Effect<
      {
        readonly directory: string;
        readonly manifest: typeof PackageManifest.Type;
      },
      | ReadError
      | MissingRootError
      | Schema.SchemaError
      | PlatformError.PlatformError,
      Path.Path | FileSystem.FileSystem
    > =>
      Effect.gen(function* () {
        if (
          directory !== appPackageRoot &&
          manifest.name === undefined &&
          manifest.exports === undefined &&
          manifest.type !== undefined &&
          path.dirname(directory) !== directory &&
          !/[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+$/u.test(directory)
        ) {
          const parent = yield* findPackageRoot(path.dirname(directory));
          const parentManifest = yield* read(parent);
          return yield* owner(parent, parentManifest);
        }
        return { directory, manifest };
      });
    return { scopeType: nearest.type, ...(yield* owner(scope, nearest)) };
  },
);

const ConvexConfiguration = Schema.fromJsonString(
  Schema.Struct({
    functions: Schema.optionalKey(Schema.NonEmptyString),
  }),
);

const collectFilePaths = (
  directory: string,
  convexConfigurationFilePath: string,
  relativeDirectoryPrefix = "",
): Effect.Effect<
  ReadonlyArray<string>,
  ReadError | CommonJsSourceError | UnsupportedSourceEntryError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const batch = yield* WatchBatch.current;
    const directoryEntries = yield* (
      batch === undefined
        ? fileSystem.readDirectoryEntries(directory)
        : batch.inputs.readSourceDirectory(directory)
    ).pipe(mapReadError(directory, convexConfigurationFilePath));
    const relativeFilePaths = yield* Effect.forEach(
      Array.filter(
        directoryEntries,
        ({ name }) =>
          name !== "_generated" &&
          name !== "node_modules" &&
          (relativeDirectoryPrefix !== "" || name !== "middleware"),
      ),
      ({ name, type }) =>
        Match.value(type).pipe(
          Match.when("File", () => {
            if (/\.c[jt]s$/u.test(name) && !String.endsWith(name, ".d.cts")) {
              return Effect.fail(
                CommonJsSourceError.make({
                  absoluteFilePath: Source.FileSystemPath.make(
                    path.join(directory, name),
                  ),
                }),
              );
            }
            return Effect.succeed(
              String.endsWith(name, ".ts") && !String.endsWith(name, ".d.ts")
                ? [`${relativeDirectoryPrefix}${name}`]
                : [],
            );
          }),
          Match.when("Directory", () =>
            collectFilePaths(
              path.join(directory, name),
              convexConfigurationFilePath,
              `${relativeDirectoryPrefix}${name}/`,
            ),
          ),
          Match.orElse(() =>
            Effect.fail(
              UnsupportedSourceEntryError.make({
                fileSystemPath: Source.FileSystemPath.make(
                  path.join(directory, name),
                ),
              }),
            ),
          ),
        ),
      { concurrency: 1 },
    );
    return Array.flatten(relativeFilePaths);
  });

export type { InvalidOriginError, MissingRootError };

/**
 * The error channel of `Project.discover`. Use this union to type a discovery
 * error handler and match on `_tag` for its payload. Every variant supplies
 * `dependencyPaths` to watch while the issue is repaired.
 *
 * @category Errors
 */
export type DiscoveryError =
  | OutputManifest.InvalidManifestError
  | OutputManifest.ModifiedOutputError
  | MissingRootError
  | PackageTypeError
  | CommonJsSourceError
  | UnsupportedSourceEntryError
  | ReadError
  | InvalidConfigurationError
  | DirectoryConflictError
  | ApplicationDefinitionConflictError
  | InvalidGroupSegmentError
  | InvalidTableNameError
  | InvalidOriginError
  | DuplicateTableError
  | MissingSiblingError;

interface DiscoveryOptions {
  readonly requireConvexFunctionsDirectory?: boolean;
}
type Discovery = Effect.Effect<
  Project,
  DiscoveryError,
  FileSystem.FileSystem | Path.Path
>;

/**
 * Finds the nearest package from `workingDirectory`, reads its `convex.json` if
 * present and pairs the declarations in the functions directory's sibling
 * `confect/`. Set `"type": "module"` in this package, not necessarily at the
 * workspace root. No application code runs.
 *
 * **Details**
 *
 * Discovery requires `confect/`, but not the Convex functions directory or
 * generated files. Define mounts in `confect/app.ts` or in the functions
 * directory's `convex.config.ts`, never both. A generated `convex.config.ts`
 * counts as output only while its bytes match the ownership manifest. For
 * conventional file generation, set `requireConvexFunctionsDirectory: true` to
 * check the output directory before loading application code.
 *
 * **Example** (List Convex group names from a nested directory)
 *
 * ```ts
 * import { Project } from "@confect/compiler";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Effect from "effect/Effect";
 *
 * const project = await Effect.runPromise(
 *   Project.discover("./confect").pipe(Effect.provide(NodeServices.layer)),
 * );
 * const groupNames = project.groups.map((group) => group.groupName);
 * ```
 *
 * @category Constructors
 */
export const discover: {
  (workingDirectory: string): Discovery;
  (workingDirectory: string, options: DiscoveryOptions): Discovery;
} = Effect.fn("Project.discover")(function* (
  workingDirectory: string,
  options?: DiscoveryOptions,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const packageRoot = yield* findPackageRoot(workingDirectory);
  const manifestFilePath = Source.FileSystemPath.make(
    path.join(packageRoot, "package.json"),
  );
  const manifest = yield* fileSystem
    .readFileString(manifestFilePath)
    .pipe(mapReadError(manifestFilePath));
  const { browser } = yield* Schema.decodeEffect(
    Schema.fromJsonString(
      Schema.Struct({
        type: Schema.Literal("module"),
        browser: Schema.optionalKey(Schema.Unknown),
      }),
    ),
  )(manifest).pipe(
    Effect.mapError(() => PackageTypeError.make({ manifestFilePath })),
  );
  const isolateBrowserRemaps = Schema.is(
    Schema.Record(Schema.String, Schema.Unknown),
  )(browser)
    ? Record.fromEntries(
        Array.flatMap(Record.toEntries(browser), ([specifier, replacement]) =>
          !ModulePath.isRelative(specifier) &&
          typeof replacement === "string" &&
          ModulePath.isRelative(replacement)
            ? [[specifier, path.resolve(packageRoot, replacement)] as const]
            : [],
        ),
      )
    : undefined;
  const convexConfigurationFilePath = Source.FileSystemPath.make(
    path.join(packageRoot, "convex.json"),
  );
  const batch = yield* WatchBatch.current;
  if (batch !== undefined) {
    yield* batch.inputs.observeFile(convexConfigurationFilePath);
  }
  const configurationText = yield* readOptional(
    fileSystem.readFileString(convexConfigurationFilePath),
  ).pipe(mapReadError(convexConfigurationFilePath));
  const convexConfiguration = yield* Schema.decodeEffect(ConvexConfiguration)(
    configurationText ?? "{}",
  ).pipe(
    Effect.mapError((cause) =>
      InvalidConfigurationError.make({ convexConfigurationFilePath, cause }),
    ),
  );
  const functionsDirectory = Source.FunctionsDirectory.make(
    path.resolve(packageRoot, convexConfiguration.functions ?? "convex"),
  );
  const confectDirectory = Source.ConfectDirectory.make(
    path.join(path.dirname(functionsDirectory), "confect"),
  );
  const directoryConflict = () =>
    DirectoryConflictError.make({
      convexConfigurationFilePath,
      functionsDirectory,
    });
  if (Equivalence.String(functionsDirectory, confectDirectory)) {
    return yield* directoryConflict();
  }
  if (batch !== undefined) {
    yield* batch.inputs.observeFile(confectDirectory);
    yield* batch.inputs.observeSourceDirectory(confectDirectory);
    yield* batch.inputs.observeFile(path.join(confectDirectory, "app.ts"));
    yield* batch.inputs.observeFile(functionsDirectory);
    yield* batch.inputs.observeFile(
      path.join(functionsDirectory, "convex.config.ts"),
    );
    yield* batch.inputs.observeFile(
      OutputManifest.filePath(path, confectDirectory),
    );
  }
  const resolvePhysicalDirectory = (directory: string) =>
    fileSystem
      .realPath(directory)
      .pipe(mapReadError(directory, convexConfigurationFilePath));
  const existingFunctionsDirectory = yield* (
    options?.requireConvexFunctionsDirectory === true
      ? fileSystem.realPath(functionsDirectory)
      : readOptional(fileSystem.realPath(functionsDirectory))
  ).pipe(mapReadError(functionsDirectory, convexConfigurationFilePath));
  const physicalFunctionsDirectory =
    existingFunctionsDirectory ??
    (yield* resolvePhysicalDirectory(path.dirname(functionsDirectory)).pipe(
      Effect.map((parent) =>
        path.join(parent, path.basename(functionsDirectory)),
      ),
    ));
  const physicalConfectDirectory =
    yield* resolvePhysicalDirectory(confectDirectory);
  if (physicalFunctionsDirectory === physicalConfectDirectory) {
    return yield* directoryConflict();
  }
  const directoryEntries =
    existingFunctionsDirectory === undefined
      ? []
      : yield* fileSystem
          .readDirectoryEntries(functionsDirectory)
          .pipe(mapReadError(functionsDirectory, convexConfigurationFilePath));
  const functionsDefinitionFilePath = Source.FileSystemPath.make(
    path.join(functionsDirectory, "convex.config.ts"),
  );
  const hasFunctionsDefinition = Array.some(
    directoryEntries,
    (directoryEntry) =>
      directoryEntry.name === "convex.config.ts" &&
      directoryEntry.type === "File",
  );
  const functionsDefinition = !hasFunctionsDefinition
    ? "Absent"
    : (yield* OutputManifest.ownsDefinition(confectDirectory, {
          absoluteFilePath: functionsDefinitionFilePath,
          logicalModulePath: Source.LogicalModulePath.make(
            ModulePath.relative(path, packageRoot, functionsDefinitionFilePath),
          ),
        }).pipe(
          Effect.mapError((cause) =>
            PlatformError.isPlatformError(cause)
              ? ReadError.make({
                  fileSystemPath: functionsDefinitionFilePath,
                  cause,
                  dependencyPaths: [
                    functionsDefinitionFilePath,
                    OutputManifest.filePath(path, confectDirectory),
                  ],
                })
              : cause,
          ),
        ))
      ? "Generated"
      : "Authored";
  const relativeFilePaths = yield* collectFilePaths(
    confectDirectory,
    convexConfigurationFilePath,
  );
  const inventory = yield* Effect.fromResult(
    analyze(
      path,
      {
        packageRoot,
        isolateBrowserRemaps,
        functionsDirectory,
        confectDirectory,
        physicalFunctionsDirectory: Source.FunctionsDirectory.make(
          physicalFunctionsDirectory,
        ),
        physicalConfectDirectory: Source.ConfectDirectory.make(
          physicalConfectDirectory,
        ),
      },
      Array.sort(relativeFilePaths, String.Order),
      functionsDefinition,
    ),
  );
  return yield* Match.valueTags(inventory, {
    Complete: ({ project }) => Effect.succeed(project),
    Unpaired: ({ declarations, error }) =>
      (batch?.recordUnpaired(declarations) ?? Effect.void).pipe(
        Effect.andThen(Effect.fail(error)),
      ),
  });
});
