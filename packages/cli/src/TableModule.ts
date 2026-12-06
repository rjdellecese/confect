import * as Predicate from "effect/Predicate";
import * as String from "effect/String";
import * as Record from "effect/Record";
import { Identifier } from "@confect/core";
import * as Table from "@confect/core/Table";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import { fromBundlerError, mapBatchEntryError } from "./BuildError";
import * as Bundler from "./Bundler";
import {
  DuplicateTableNameError,
  InvalidTableDefaultExportError,
  InvalidTableFilenameError,
} from "./CodegenError";
import { ConfectDirectory } from "./ConfectDirectory";
import { retryWhileRefused } from "./utils";

export const TABLES_DIRNAME = "tables";

/**
 * Discovered metadata for a single user-authored table module under
 * `confect/tables/`.
 *
 * - `relativePath`—path from `confect/` to the file (e.g. `tables/notes.ts`).
 * - `tableName`—the file basename (e.g. `notes`). This is also the import binding
 *   used in generated files, and the table name surfaced to Convex.
 */
export interface TableModule {
  readonly relativePath: string;
  readonly tableName: string;
}

const tableNameFromRelativePath = Effect.fnUntraced(function* (
  relativePath: string,
) {
  const path = yield* Path.Path;
  const { name } = path.parse(relativePath);
  return name;
});

/**
 * Lists the table modules under `confect/tables/`, or none when the directory
 * is missing. Windows refuses to inspect a directory that has been deleted
 * while another process, such as esbuild's watcher, still holds a handle inside
 * it, so a refused scan is retried for about a second until the deletion
 * completes before the refusal is reported.
 *
 * @internal
 */
export const discoverTableFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const tablesDirectory = path.join(confectDirectory, TABLES_DIRNAME);

  const allPaths = yield* Effect.gen(function* () {
    if (!(yield* fs.exists(tablesDirectory))) {
      return [] as ReadonlyArray<string>;
    }
    return yield* fs.readDirectory(tablesDirectory, { recursive: true });
  }).pipe(retryWhileRefused("PermissionDenied"));

  return pipe(
    allPaths,
    Array.filter(
      (p) => String.endsWith(".ts")(p) && !String.endsWith(".test.ts")(p),
    ),
    Array.map((p) => path.join(TABLES_DIRNAME, p)),
  );
});

const byTableName = Order.mapInput(
  Order.String,
  (tableModule: TableModule) => tableModule.tableName,
);

/**
 * Discover every `confect/tables/**\/*.ts` module by listing the directory.
 * Validates that each filename is a legal table identifier—the table name is
 * derived from the file basename, so the filename must be a valid JavaScript
 * identifier with no leading underscore (Convex reserves `_<name>` for system
 * tables).
 *
 * This step does _not_ bundle the table modules. It runs early in the codegen
 * pipeline so the `_generated/id.ts` constructor can be emitted _before_ any
 * user-authored table is bundled (those modules import from `_generated/id.ts`
 * for cross-table refs).
 *
 * A missing `confect/tables/` directory is allowed and produces an empty list.
 *
 * Fails with {@link InvalidTableFilenameError} if any filename is not a valid
 * table identifier, or {@link DuplicateTableNameError} if two files resolve to
 * the same table name (the directory is scanned recursively but names are
 * derived from the basename alone, so `tables/a/notes.ts` and
 * `tables/b/notes.ts` would collide).
 *
 * @internal
 */
export const discover = Effect.gen(function* () {
  const relativePaths = yield* discoverTableFiles;

  const tableModules = yield* Effect.forEach(
    relativePaths,
    Effect.fnUntraced(function* (relativePath: string) {
      const tableName = yield* tableNameFromRelativePath(relativePath);
      yield* Effect.try({
        try: () => Identifier.validateConfectTableIdentifier(tableName),
        catch: (e) =>
          InvalidTableFilenameError.make({
            tablePath: relativePath,
            reason: e instanceof Error ? e.message : globalThis.String(e),
          }),
      });
      return { relativePath, tableName } satisfies TableModule;
    }),
    { concurrency: "unbounded" },
  );

  const sorted = pipe(tableModules, Array.sortBy(byTableName));

  const collisions = Array.map(
    Array.filter(
      Record.toEntries(
        Array.groupBy(sorted, (tableModule) => tableModule.tableName),
      ),
      ([, group]) => group.length > 1,
    ),
    ([tableName, group]) => ({
      tableName,
      tablePaths: Array.map(group, (tableModule) => tableModule.relativePath),
    }),
  );

  if (collisions.length > 0) {
    return yield* DuplicateTableNameError.make({ collisions });
  }

  return sorted;
});

/**
 * Bundle every discovered table module and verify that its default export is an
 * {@link Table.UnnamedTable} (the result of `Table.make(...)` before a name has
 * been bound). Fails with {@link InvalidTableDefaultExportError} if any
 * module's default export is missing or has the wrong shape.
 *
 * Must run _after_ `_generated/id.ts` has been emitted, because user-authored
 * table modules typically `import { Id } from "../_generated/id"` for
 * cross-table references.
 *
 * @internal
 */
export const validate = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule>,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  const validateRelativePath = Effect.fnUntraced(function* (
    relativePath: string,
  ) {
    const absolutePath = path.resolve(confectDirectory, relativePath);
    const { module } = yield* Bundler.bundle(absolutePath).pipe(
      Effect.mapError((error) => fromBundlerError(relativePath, error)),
    );

    if (
      !Predicate.hasProperty(module, "default") ||
      !Table.isUnnamedTable(module.default)
    ) {
      return yield* InvalidTableDefaultExportError.make({
        tablePath: relativePath,
      });
    }
  });

  const relativePaths = Array.map(
    tableModules,
    ({ relativePath }) => relativePath,
  );
  const entries = Array.map(
    relativePaths,
    (relativePath) =>
      [path.resolve(confectDirectory, relativePath), relativePath] as const,
  );
  yield* Bundler.withBatch(
    Array.map(entries, ([entry]) => entry),
    Effect.forEach(relativePaths, validateRelativePath, { concurrency: 4 }),
  ).pipe(mapBatchEntryError(entries));
});
