/**
 * Locate application inputs before any generated helpers exist. Discovery
 * checks file names and pairing, not the contents of application modules.
 */
import * as Array from "effect/Array";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as String from "effect/String";
import {
  validateConfectFunctionIdentifier,
  validateConfectTableIdentifier,
} from "@confect/core/Identifier";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const ProjectErrorTypeId = "~@confect/compiler/Project/ProjectError";

/**
 * A discovery or evaluation failure with the offending path and known watch
 * inputs, including candidates for a missing import or sibling.
 *
 * @category Errors
 */
export class ProjectError extends Schema.TaggedError<ProjectError>()(
  "ProjectError",
  {
    code: Schema.Literals([
      "MissingRoot",
      "InvalidConfig",
      "FileSystem",
      "InvalidName",
      "MissingPair",
      "DuplicateTable",
      "Evaluation",
      "InvalidExport",
    ]),
    path: Schema.String,
    line: Schema.optionalKey(Schema.Finite),
    column: Schema.optionalKey(Schema.Finite),
    detail: Schema.String,
    dependencies: Schema.Array(Schema.String),
  },
) {
  readonly [ProjectErrorTypeId] = ProjectErrorTypeId;

  /**
   * Checks whether an unknown failure is a compiler project error.
   */
  static is(value: unknown): value is ProjectError {
    return Predicate.hasProperty(value, ProjectErrorTypeId);
  }

  override get message() {
    const location =
      this.line === undefined
        ? this.path
        : `${this.path}:${this.line}:${this.column}`;
    return `${location}: ${this.detail}`;
  }
}

/**
 * A declaration's role, absolute file name and slash-separated path relative to
 * the package root. Import `exportName` from `file` to recover the value.
 *
 * @category Models
 */
export interface Origin<Role extends string> {
  readonly role: Role;
  readonly path: string;
  readonly file: string;
  readonly exportName: "default";
}

/**
 * A paired group with its slash-separated Convex module name. Parent groups
 * need not have files of their own.
 *
 * @category Models
 */
export interface Group {
  readonly name: string;
  readonly spec: Origin<"spec">;
  readonly impl: Origin<"impl">;
}

/**
 * A table's application-wide name and unnamed definition module.
 *
 * @category Models
 */
export interface Table {
  readonly name: string;
  readonly source: Origin<"table">;
}

/**
 * Optional application entry points, including each scope of dependency
 * providers. Middleware and native handlers are imports, not entry points.
 *
 * @category Models
 */
export type Special = (typeof roles)[number];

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
  readonly special: ReadonlyArray<Origin<Special>>;
  readonly config: Origin<"config"> | undefined;
  readonly dependencies: ReadonlyArray<string>;
}

const roles = [
  "auth",
  "http",
  "crons",
  "dependencies",
  "dependencies.query",
  "dependencies.mutation",
  "dependencies.action",
  "dependencies.nodeAction",
] as const;
const special = new Map<string, Special>(
  Array.map(roles, (role) => [`${role}.ts`, role]),
);

const analyze = (
  path: Path.Path,
  roots: Pick<Project, "root" | "functions" | "confect">,
  files: ReadonlyArray<string>,
  hasConfig: boolean,
): Result.Result<Project, ProjectError> => {
  const { root, functions, confect } = roots;
  const origin = <Role extends string>(
    role: Role,
    file: string,
  ): Origin<Role> => ({
    role,
    file,
    path: Array.join(String.split(path.relative(root, file), path.sep), "/"),
    exportName: "default",
  });
  const groups: Array<Group> = [];
  const tables = new Map<string, Table>();
  const optional: Array<Origin<Special>> = [];
  const available = new Set(files);
  const config = path.join(functions, "convex.config.ts");
  const dependencies = [
    path.join(root, "package.json"),
    path.join(root, "convex.json"),
    confect,
    config,
  ];
  for (const relative of files) {
    const file = path.join(confect, relative);
    const role = special.get(relative);
    if (role !== undefined) {
      optional.push(origin(role, file));
      continue;
    }
    const table = String.startsWith("tables/")(relative);
    const pair = /^(.*)\.(spec|impl)\.ts$/u.exec(relative);
    if (!table && pair === null) {
      continue;
    }
    const name = table ? path.basename(relative, ".ts") : (pair?.[1] ?? "");
    const valid = Result.try({
      try: () => {
        if (table) {
          validateConfectTableIdentifier(name);
        } else {
          for (const segment of String.split(name, "/")) {
            validateConfectFunctionIdentifier(segment);
          }
        }
      },
      catch: (cause) =>
        ProjectError.make({
          code: "InvalidName",
          path: file,
          detail: globalThis.String(cause),
          dependencies,
        }),
    });
    if (Result.isFailure(valid)) {
      return Result.fail(valid.failure);
    }
    if (table) {
      const previous = tables.get(name);
      if (previous !== undefined) {
        return Result.fail(
          ProjectError.make({
            code: "DuplicateTable",
            path: file,
            detail: `Table "${name}" is also defined by ${previous.source.path}`,
            dependencies,
          }),
        );
      }
      tables.set(name, { name, source: origin("table", file) });
      continue;
    }
    const spec = `${name}.spec.ts`;
    const impl = `${name}.impl.ts`;
    const sibling = relative === spec ? impl : spec;
    if (!available.has(sibling)) {
      return Result.fail(
        ProjectError.make({
          code: "MissingPair",
          path: file,
          detail: `Missing sibling ${sibling}`,
          dependencies: [...dependencies, file, path.join(confect, sibling)],
        }),
      );
    }
    if (relative === spec) {
      groups.push({
        name,
        spec: origin("spec", file),
        impl: origin("impl", path.join(confect, impl)),
      });
    }
  }
  return Result.succeed({
    ...roots,
    groups,
    tables: [...tables.values()],
    special: optional,
    config: hasConfig ? origin("config", config) : undefined,
    dependencies,
  });
};

const io = (file: string) =>
  Effect.mapError((cause: PlatformError.PlatformError) =>
    ProjectError.make({
      code: "FileSystem",
      path: file,
      detail: globalThis.String(cause),
      dependencies: [file],
    }),
  );

const optional = <A>(effect: Effect.Effect<A, PlatformError.PlatformError>) =>
  Effect.catchIf(
    effect,
    (error) => error.reason._tag === "NotFound",
    () => Effect.undefined,
  );

const findRoot = Effect.fn("Project.findRoot")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let root = yield* fs.realPath(cwd).pipe(io(cwd));
  while (true) {
    const manifest = path.join(root, "package.json");
    if (
      (yield* optional(fs.stat(manifest)).pipe(io(manifest)))?.type === "File"
    ) {
      return root;
    }
    const parent = path.dirname(root);
    if (parent === root) {
      return yield* ProjectError.make({
        code: "MissingRoot",
        path: cwd,
        detail: "No enclosing package.json",
        dependencies: [cwd],
      });
    }
    root = parent;
  }
});

const Config = Schema.fromJsonString(
  Schema.Struct({
    functions: Schema.optionalKey(Schema.NonEmptyString),
  }),
);

const collect = (
  directory: string,
  prefix = "",
): Effect.Effect<
  Array<string>,
  ProjectError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files: Array<string> = [];
    for (const entry of yield* fs
      .readDirectoryEntries(directory)
      .pipe(io(directory))) {
      if (entry.type === "Directory") {
        if (
          entry.name === "_generated" ||
          entry.name === "node_modules" ||
          (prefix === "" && entry.name === "middleware")
        ) {
          continue;
        }
        files.push(
          ...(yield* collect(
            path.join(directory, entry.name),
            `${prefix}${entry.name}/`,
          )),
        );
      } else if (
        entry.type === "File" &&
        String.endsWith(".ts")(entry.name) &&
        !String.endsWith(".d.ts")(entry.name)
      ) {
        files.push(`${prefix}${entry.name}`);
      }
    }
    return files;
  });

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
export const discover = Effect.fn("Project.discover")(function* (cwd: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const root = yield* findRoot(cwd);
  const config = path.join(root, "convex.json");
  const text = yield* optional(fs.readFileString(config)).pipe(io(config));
  const settings = yield* Schema.decodeEffect(Config)(text ?? "{}").pipe(
    Effect.mapError(() =>
      ProjectError.make({
        code: "InvalidConfig",
        path: config,
        detail:
          "Expected a JSON object with an optional non-empty functions path",
        dependencies: [config],
      }),
    ),
  );
  const functions = path.resolve(root, settings.functions ?? "convex");
  const confect = path.join(path.dirname(functions), "confect");
  if (functions === confect) {
    return yield* ProjectError.make({
      code: "InvalidConfig",
      path: config,
      detail: "The functions and confect directories must be distinct",
      dependencies: [config],
    });
  }
  const watchConfig = Effect.mapError((error: ProjectError) =>
    ProjectError.make({
      code: error.code,
      path: error.path,
      detail: error.detail,
      dependencies: [config, ...error.dependencies],
    }),
  );
  const entries = yield* fs
    .readDirectoryEntries(functions)
    .pipe(io(functions), watchConfig);
  const hasConfig = Array.some(
    entries,
    (entry) => entry.name === "convex.config.ts" && entry.type === "File",
  );
  const files = yield* collect(confect).pipe(watchConfig);
  const result = analyze(
    path,
    { root, functions, confect },
    files.sort(),
    hasConfig,
  );
  if (Result.isFailure(result)) {
    return yield* result.failure;
  }
  return result.success;
});
