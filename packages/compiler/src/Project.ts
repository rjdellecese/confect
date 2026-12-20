/**
 * Locate application inputs before any generated helpers exist. Discovery
 * checks file names and pairing, not the contents of application modules.
 */
import {
  validateConfectFunctionIdentifier,
  validateConfectTableIdentifier,
} from "@confect/core/Identifier";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Source from "./Source";

const MissingRootErrorTypeId = "~@confect/compiler/Project/MissingRootError";

/**
 * No package manifest encloses the starting directory.
 *
 * @category Errors
 */
export class MissingRootError extends Schema.TaggedError<MissingRootError>()(
  "MissingRootError",
  {
    cwd: Schema.String,
  },
) {
  readonly [MissingRootErrorTypeId] = MissingRootErrorTypeId;
  static is(value: unknown): value is MissingRootError {
    return Predicate.hasProperty(value, MissingRootErrorTypeId);
  }
  get dependencies() {
    return [this.cwd] as const;
  }
  override get message() {
    return `${this.cwd}: No enclosing package.json`;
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
  path: Schema.String,
  cause: Schema.declare(PlatformError.isPlatformError),
  dependencies: Schema.NonEmptyArray(Schema.String),
}) {
  readonly [ReadErrorTypeId] = ReadErrorTypeId;
  static is(value: unknown): value is ReadError {
    return Predicate.hasProperty(value, ReadErrorTypeId);
  }
  override get message() {
    return `${this.path}: ${this.cause.message}`;
  }
}

const InvalidConfigErrorTypeId =
  "~@confect/compiler/Project/InvalidConfigError";

/**
 * `convex.json` could not be decoded as a project configuration.
 *
 * @category Errors
 */
export class InvalidConfigError extends Schema.TaggedError<InvalidConfigError>()(
  "InvalidConfigError",
  {
    path: Schema.String,
    cause: Schema.declare(Schema.isSchemaError),
  },
) {
  readonly [InvalidConfigErrorTypeId] = InvalidConfigErrorTypeId;
  static is(value: unknown): value is InvalidConfigError {
    return Predicate.hasProperty(value, InvalidConfigErrorTypeId);
  }
  get dependencies() {
    return [this.path] as const;
  }
  override get message() {
    return `${this.path}: Expected a JSON object with an optional non-empty functions path. ${this.cause.message}`;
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
    path: Schema.String,
    directory: Schema.String,
  },
) {
  readonly [DirectoryConflictErrorTypeId] = DirectoryConflictErrorTypeId;
  static is(value: unknown): value is DirectoryConflictError {
    return Predicate.hasProperty(value, DirectoryConflictErrorTypeId);
  }
  get dependencies() {
    return [this.path] as const;
  }
  override get message() {
    return `${this.path}: Choose a functions directory distinct from ${this.directory}`;
  }
}

const InvalidOriginErrorTypeId =
  "~@confect/compiler/Project/InvalidOriginError";

/**
 * The module path does not match the required layout for its role.
 *
 * @category Errors
 */
export class InvalidOriginError extends Schema.TaggedError<InvalidOriginError>()(
  "InvalidOriginError",
  {
    path: Schema.String,
    role: Source.Role,
    cause: Schema.declare(Schema.isSchemaError),
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [InvalidOriginErrorTypeId] = InvalidOriginErrorTypeId;
  static is(value: unknown): value is InvalidOriginError {
    return Predicate.hasProperty(value, InvalidOriginErrorTypeId);
  }
  override get message() {
    return `${this.path}: Invalid ${this.role} origin: ${this.cause.message}`;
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
    path: Schema.String,
    segment: Schema.String,
    cause: Schema.String,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [InvalidGroupSegmentErrorTypeId] = InvalidGroupSegmentErrorTypeId;
  static is(value: unknown): value is InvalidGroupSegmentError {
    return Predicate.hasProperty(value, InvalidGroupSegmentErrorTypeId);
  }
  override get message() {
    return `${this.path}: ${this.cause}`;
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
    path: Schema.String,
    tableName: Schema.String,
    cause: Schema.String,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [InvalidTableNameErrorTypeId] = InvalidTableNameErrorTypeId;
  static is(value: unknown): value is InvalidTableNameError {
    return Predicate.hasProperty(value, InvalidTableNameErrorTypeId);
  }
  override get message() {
    return `${this.path}: ${this.cause}`;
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
    tableName: Schema.String,
    first: Source.Table,
    second: Source.Table,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [DuplicateTableErrorTypeId] = DuplicateTableErrorTypeId;
  static is(value: unknown): value is DuplicateTableError {
    return Predicate.hasProperty(value, DuplicateTableErrorTypeId);
  }
  override get message() {
    return `${this.second.file}: Table "${this.tableName}" is also defined by ${this.first.path}`;
  }
}

const MissingSiblingErrorTypeId =
  "~@confect/compiler/Project/MissingSiblingError";

/**
 * A spec or implementation has no sibling. The existing source determines which
 * counterpart is missing.
 *
 * @category Errors
 */
export class MissingSiblingError extends Schema.TaggedError<MissingSiblingError>()(
  "MissingSiblingError",
  {
    present: Schema.Union([Source.Spec, Source.Impl]),
    roots: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [MissingSiblingErrorTypeId] = MissingSiblingErrorTypeId;
  static is(value: unknown): value is MissingSiblingError {
    return Predicate.hasProperty(value, MissingSiblingErrorTypeId);
  }
  get missing() {
    return this.present.role === "spec"
      ? String.replace(/\.spec\.ts$/u, ".impl.ts")(this.present.file)
      : String.replace(/\.impl\.ts$/u, ".spec.ts")(this.present.file);
  }
  get dependencies() {
    return [...this.roots, this.present.file, this.missing] as const;
  }
  override get message() {
    return `${this.present.file}: Missing sibling ${this.missing}`;
  }
}

/**
 * A paired group with its slash-separated Convex module name. Parent groups
 * need not have files of their own.
 *
 * @category Models
 */
export interface Group {
  readonly name: string;
  readonly spec: typeof Source.Spec.Type;
  readonly impl: typeof Source.Impl.Type;
}

/**
 * A table's application-wide name and unnamed definition module.
 *
 * @category Models
 */
export interface Table {
  readonly name: string;
  readonly source: typeof Source.Table.Type;
}

/**
 * A project's absolute roots, importable declarations and paths to monitor for
 * topology changes. `config` refers to the Convex app definition, not the
 * package's optional `convex.json`.
 *
 * @category Models
 */
export interface Project {
  readonly root: string;
  readonly functions: string;
  readonly confect: string;
  readonly groups: ReadonlyArray<Group>;
  readonly tables: ReadonlyArray<Table>;
  readonly special: ReadonlyArray<typeof Source.Entry.Type>;
  readonly config: typeof Source.Config.Type | undefined;
  readonly dependencies: ReadonlyArray<string>;
}

const analyze = (
  path: Path.Path,
  roots: Pick<Project, "root" | "functions" | "confect">,
  files: ReadonlyArray<string>,
  hasConfig: boolean,
) =>
  Result.gen(function* () {
    const { root, functions, confect } = roots;
    const config = path.join(functions, "convex.config.ts");
    const dependencies = [
      path.join(root, "package.json"),
      path.join(root, "convex.json"),
      confect,
      config,
    ] as const;
    const origin = <A extends Source.Origin>(
      schema: Schema.Decoder<A>,
      role: A["role"],
      file: string,
    ) =>
      Schema.decodeUnknownResult(schema)({
        role,
        file,
        path: Array.join(
          String.split(path.relative(root, file), path.sep),
          "/",
        ),
        exportName: "default",
      }).pipe(
        Result.mapError((cause) =>
          InvalidOriginError.make({ path: file, role, cause, dependencies }),
        ),
      );
    const available = HashSet.fromIterable(files);
    const inputs = yield* Result.all(
      Array.map(files, (relative) =>
        Result.gen(function* () {
          const file = path.join(confect, relative);
          const stem = String.slice(0, -3)(relative);
          if (Schema.is(Source.Special)(stem)) {
            return yield* origin(Source.Entry, stem, file);
          }
          if (String.startsWith("tables/")(relative)) {
            const name = path.basename(relative, ".ts");
            yield* Result.try({
              try: () => validateConfectTableIdentifier(name),
              catch: (cause) =>
                InvalidTableNameError.make({
                  path: file,
                  tableName: name,
                  cause: globalThis.String(cause),
                  dependencies,
                }),
            });
            return { name, source: yield* origin(Source.Table, "table", file) };
          }
          const pair = /^(.*)\.(spec|impl)\.ts$/u.exec(relative);
          if (pair === null) {
            return undefined;
          }
          const name = pair[1];
          yield* Result.all(
            Array.map(String.split(name, "/"), (segment) =>
              Result.try({
                try: () => validateConfectFunctionIdentifier(segment),
                catch: (cause) =>
                  InvalidGroupSegmentError.make({
                    path: file,
                    segment,
                    cause: globalThis.String(cause),
                    dependencies,
                  }),
              }),
            ),
          );
          const spec = `${name}.spec.ts`;
          const impl = `${name}.impl.ts`;
          if (!HashSet.has(available, spec) || !HashSet.has(available, impl)) {
            const present =
              relative === spec
                ? yield* origin(Source.Spec, "spec", file)
                : yield* origin(Source.Impl, "impl", file);
            return yield* Result.fail(
              MissingSiblingError.make({ present, roots: dependencies }),
            );
          }
          if (relative === impl) {
            return undefined;
          }
          return {
            name,
            spec: yield* origin(Source.Spec, "spec", file),
            impl: yield* origin(Source.Impl, "impl", path.join(confect, impl)),
          };
        }),
      ),
    );
    const entries = Array.filter(inputs, Predicate.isNotUndefined);
    const tables = Array.filter(
      entries,
      (entry): entry is Table => "source" in entry,
    );
    const duplicate = Array.findFirst(
      Record.values(Array.groupBy(tables, (table) => table.name)),
      (group) => group.length > 1,
    );
    if (Option.isSome(duplicate)) {
      const [first, second] = duplicate.value;
      return yield* Result.fail(
        DuplicateTableError.make({
          tableName: first.name,
          first: first.source,
          second: second.source,
          dependencies,
        }),
      );
    }
    return {
      ...roots,
      groups: Array.filter(entries, (entry): entry is Group => "spec" in entry),
      tables,
      special: Array.filter(
        entries,
        (entry): entry is typeof Source.Entry.Type => "role" in entry,
      ),
      config: hasConfig
        ? yield* origin(Source.Config, "config", config)
        : undefined,
      dependencies,
    } satisfies Project;
  });

const io = (path: string, ...watch: ReadonlyArray<string>) =>
  Effect.mapError((cause: PlatformError.PlatformError) =>
    ReadError.make({ path, cause, dependencies: [path, ...watch] }),
  );

const optional = <A>(effect: Effect.Effect<A, PlatformError.PlatformError>) =>
  Effect.catchIf(
    effect,
    (error) => error.reason._tag === "NotFound",
    () => Effect.undefined,
  );

const findRoot = Effect.fn("Project.findRoot")(function* (cwd: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const search = (
    directory: string,
  ): Effect.Effect<string, ReadError | MissingRootError> =>
    Effect.gen(function* () {
      const manifest = path.join(directory, "package.json");
      const stat = yield* optional(fs.stat(manifest)).pipe(io(manifest));
      if (stat?.type === "File") {
        return directory;
      }
      const parent = path.dirname(directory);
      if (parent === directory) {
        return yield* MissingRootError.make({ cwd });
      }
      return yield* search(parent);
    });
  const start = yield* fs.realPath(cwd).pipe(io(cwd));
  return yield* search(start);
});

const Config = Schema.fromJsonString(
  Schema.Struct({
    functions: Schema.optionalKey(Schema.NonEmptyString),
  }),
);

const collect = (
  directory: string,
  config: string,
  prefix = "",
): Effect.Effect<
  ReadonlyArray<string>,
  ReadError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs
      .readDirectoryEntries(directory)
      .pipe(io(directory, config));
    const files = yield* Effect.forEach(
      entries,
      ({ name, type }) => {
        if (
          type === "Directory" &&
          name !== "_generated" &&
          name !== "node_modules" &&
          !(prefix === "" && name === "middleware")
        ) {
          return collect(
            path.join(directory, name),
            config,
            `${prefix}${name}/`,
          );
        }
        return Effect.succeed(
          type === "File" &&
            String.endsWith(".ts")(name) &&
            !String.endsWith(".d.ts")(name)
            ? [`${prefix}${name}`]
            : [],
        );
      },
      { concurrency: 1 },
    );
    return Array.flatten(files);
  });

/**
 * Failures reported by discovery. Match on `_tag` for the specific payload;
 * every variant supplies `dependencies` to watch while the issue is repaired.
 *
 * @category Errors
 */
export type DiscoveryError =
  | MissingRootError
  | ReadError
  | InvalidConfigError
  | DirectoryConflictError
  | InvalidGroupSegmentError
  | InvalidTableNameError
  | InvalidOriginError
  | DuplicateTableError
  | MissingSiblingError;

/**
 * Finds the nearest package from `cwd`, reads its `convex.json` if present and
 * pairs the declarations in the functions directory's sibling `confect/`.
 * Neither generated tree is required. No application code runs.
 *
 * **Example** (List Convex module names from a nested directory)
 *
 * ```ts
 * import { Project } from "@confect/compiler";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Effect from "effect/Effect";
 *
 * const project = await Effect.runPromise(
 *   Project.discover("./confect").pipe(Effect.provide(NodeServices.layer)),
 * );
 * const modules = project.groups.map((group) => group.name);
 * ```
 *
 * @category Constructors
 */
export const discover: (
  cwd: string,
) => Effect.Effect<Project, DiscoveryError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("Project.discover")(function* (cwd: string) {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const root = yield* findRoot(cwd);
    const config = path.join(root, "convex.json");
    const text = yield* optional(fs.readFileString(config)).pipe(io(config));
    const settings = yield* Schema.decodeEffect(Config)(text ?? "{}").pipe(
      Effect.mapError((cause) =>
        InvalidConfigError.make({ path: config, cause }),
      ),
    );
    const functions = path.resolve(root, settings.functions ?? "convex");
    const confect = path.join(path.dirname(functions), "confect");
    const physical = (directory: string) =>
      fs.realPath(directory).pipe(io(directory, config));
    if (
      functions === confect ||
      (yield* physical(functions)) === (yield* physical(confect))
    ) {
      return yield* DirectoryConflictError.make({
        path: config,
        directory: functions,
      });
    }
    const entries = yield* fs
      .readDirectoryEntries(functions)
      .pipe(io(functions, config));
    const hasConfig = Array.some(
      entries,
      (entry) => entry.name === "convex.config.ts" && entry.type === "File",
    );
    const files = yield* collect(confect, config);
    return yield* Effect.fromResult(
      analyze(
        path,
        { root, functions, confect },
        Array.sort(files, String.Order),
        hasConfig,
      ),
    );
  });
