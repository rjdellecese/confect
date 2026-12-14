import * as Predicate from "effect/Predicate";
import { Spec } from "@confect/core";
import * as Command from "effect/cli/Command";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { pipe } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as Bundler from "../Bundler";
import * as BuildError from "../BuildError";
import * as CodegenError from "../CodegenError";
import { LegacySchemaFileError } from "../CodegenError";
import { ConfectDirectory } from "../ConfectDirectory";
import * as ConvexConfig from "../ConvexConfig";
import { ConvexDirectory } from "../ConvexDirectory";
import * as DocName from "../DocName";
import * as FunctionPaths from "../FunctionPaths";
import * as FunctionModule from "../FunctionModule";
import * as GenerationSnapshot from "../GenerationSnapshot";
import * as EntryPoint from "../EntryPoint";
import type { ImplModulePath } from "../ImplModulePath";
import {
  implPathForSpec,
  loadAll,
  registeredFunctionsRelativePath,
  validateAllImpls,
  withImplFiles,
} from "../LeafModule";
import type { LeafModule, LoadedLeafModule } from "../LeafModule";
import {
  logFileAdded,
  logFileModified,
  logFileRemoved,
  logPending,
  logSuccess,
  logWarn,
} from "../log";
import { ProjectRoot } from "../ProjectRoot";
import * as RootDependencies from "../RootDependencies";
import { assemblyNodesFromLeaves } from "../SpecAssemblyNode";
import * as TableModule from "../TableModule";
import * as templates from "../templates";
import * as Target from "../Target";
import {
  generateAuthConfig,
  generateCrons,
  generateHttp,
  componentHeader,
  isOutputDirectory,
  removePathIfExists,
  toModuleImportPath,
  touchConvexSchema,
  writeFileStringAndLog,
  writeFileString,
} from "../utils";

const GENERATED_DIRNAME = "_generated";

const GENERATED_SPEC_PATH = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "spec.ts"),
);
const GENERATED_SCHEMA_PATH = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "schema.ts"),
);
const GENERATED_CONVEX_SCHEMA_PATH = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "convexSchema.ts"),
);
const GENERATED_ID_PATH = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "id.ts"),
);
const GENERATED_COMPONENTS_PATH = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "components.ts"),
);
const GENERATED_TABLES_DIRNAME = Effect.map(Path.Path, (path) =>
  path.join(GENERATED_DIRNAME, "tables"),
);

const LEGACY_PATHS = Effect.gen(function* () {
  const path = yield* Path.Path;

  return [
    path.join(GENERATED_DIRNAME, "registeredFunctions.ts"),
    path.join(GENERATED_DIRNAME, "nodeRegisteredFunctions.ts"),
    path.join(GENERATED_DIRNAME, "impl.ts"),
    path.join(GENERATED_DIRNAME, "nodeImpl.ts"),
    // `_generated/nodeSpec.ts` is not part of the generated output (all groups
    // live in `_generated/spec.ts`); delete any copy left by an older version.
    path.join(GENERATED_DIRNAME, "nodeSpec.ts"),
  ];
});

/**
 * @internal
 */
export const codegen = Command.make("codegen", Target.flags, () =>
  Effect.gen(function* () {
    yield* logPending("Performing initial sync…");
    yield* codegenHandler.pipe(
      Effect.asVoid,
      Effect.tap(() => logSuccess("Generated files are up-to-date")),
    );
  }),
).pipe(
  Command.withDescription(
    "Generate Confect bindings and Convex entry points for the app or a component.",
  ),
);

const runCodegen = Effect.gen(function* () {
  // Reject a legacy `confect/schema.ts` up front so the user-facing
  // migration message surfaces before bundling user code.
  yield* rejectLegacySchemaFile;
  const component = yield* generateComponents;
  // List `confect/tables/*.ts` (filename-only—no bundling yet) so the
  // `_generated/id.ts` constructor can be emitted *before* we bundle any
  // user-authored table module. Tables import from `_generated/id.ts` for
  // cross-table id refs, so it must exist on disk first.
  const tableModules = yield* TableModule.discover;
  yield* warnIfNoTables(tableModules);
  yield* generateTableNamesAndIds(tableModules, component);
  // Now that `_generated/id.ts` is on disk, bundle each table module and
  // check its default export is an `UnnamedTable`. Surface diagnostics
  // here (rather than later) so they appear before impl-validation noise.
  yield* TableModule.validate(tableModules);
  yield* validateNoDocNameCollisions(tableModules);
  yield* generateTableWrappers(tableModules, component);
  yield* removeObsoleteTableWrappers(tableModules);
  yield* generateRuntimeSchema(tableModules, component);
  const leaves = yield* loadAll;
  if (component === undefined) {
    yield* removeLegacyFiles;
  }
  const snapshot = yield* Effect.fromResult(
    GenerationSnapshot.fromLoadedLeaves(leaves),
  );
  yield* generateAssembledSpecs(leaves);
  yield* Effect.all(
    [
      component === undefined ? removeGeneratedApi : Effect.void,
      generateRefs,
      component === undefined ? removeGeneratedNodeApi : Effect.void,
      generateDocs(tableModules),
      generateServices(component),
      generateServerBuilders,
      generateConvexSchema(tableModules),
      component === undefined ? Effect.void : generateContract(component),
    ],
    { concurrency: "unbounded" },
  );
  yield* validateAllImpls(leaves);
  yield* generateGroupRegisteredFunctions(leaves, component);
  yield* removeObsoleteRegisteredFunctions(leaves);
  const [functionPaths] = yield* Effect.all(
    [
      FunctionModule.generateFunctions(snapshot),
      generateConvexSchemaReexport,
      logGenerated(generateHttp),
      logGenerated(generateCrons),
      component === undefined ? logGenerated(generateAuthConfig) : Effect.void,
    ],
    { concurrency: "unbounded" },
  );
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const optionalFiles = yield* Effect.filter(
    [
      "http.ts",
      "crons.ts",
      ...(component === undefined ? ["auth.ts"] : []),
      ...Record.values(RootDependencies.FILENAMES),
    ],
    (file) => fs.exists(path.join(confectDirectory, file)),
  );
  const optionalEntries = Array.map(
    optionalFiles,
    (file) => [path.resolve(confectDirectory, file), file] as const,
  );
  yield* Bundler.withBatch(
    Array.map(optionalEntries, ([entry]) => entry),
    Effect.forEach(
      optionalEntries,
      ([entry, file]) =>
        Bundler.check(entry).pipe(
          Effect.mapError((error) => BuildError.fromBundlerError(file, error)),
        ),
      { concurrency: 1, discard: true },
    ),
  );
  return {
    functionPaths,
    snapshot,
  };
});

/**
 * @internal
 */
export const generateWithSnapshot = runCodegen.pipe(
  Effect.withSpan("Cli.codegen"),
);

/**
 * @internal
 */
export const codegenHandler = generateWithSnapshot.pipe(
  Effect.tap(() => touchConvexSchema),
  Effect.map(({ functionPaths }) => ({ functionPaths })),
);

/**
 * @internal
 */
export const updateDeclarations = Effect.fn("Cli.updateDeclarations")(
  function* (
    snapshot: GenerationSnapshot.GenerationSnapshot,
    declarations: Array.NonEmptyReadonlyArray<EntryPoint.Declaration>,
    affectedImpls: ReadonlyArray<ImplModulePath>,
  ) {
    const path = yield* Path.Path;
    const { paths, tables } = EntryPoint.planDeclarations(
      declarations,
      affectedImpls,
      path,
    );
    yield* TableModule.validate(tables);
    return yield* withImplFiles(paths, (leaves) =>
      Effect.gen(function* () {
        const next = yield* Effect.fromResult(
          GenerationSnapshot.update(snapshot, leaves),
        );
        yield* validateAllImpls(leaves);
        const component = (yield* ConvexDirectory.isComponent)
          ? (yield* readDefinition).name
          : undefined;
        yield* generateGroupRegisteredFunctions(leaves, component);
        yield* FunctionModule.applyFunctionPlan(
          GenerationSnapshot.diff(snapshot, next),
        );
        return next;
      }),
    );
  },
);

const generateConfectGeneratedDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  if (!(yield* fs.exists(path.join(confectDirectory, "_generated")))) {
    yield* fs.makeDirectory(path.join(confectDirectory, "_generated"), {
      recursive: true,
    });
    yield* logFileAdded(path.join(confectDirectory, "_generated") + "/");
  }
});

const removeLegacyFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const legacyPaths = yield* LEGACY_PATHS;

  yield* Effect.forEach(
    legacyPaths,
    Effect.fnUntraced(function* (relativePath: string) {
      const absolutePath = path.join(confectDirectory, relativePath);
      if (yield* fs.exists(absolutePath)) {
        yield* removePathIfExists(absolutePath);
        yield* logFileRemoved(absolutePath);
      }
    }),
    { concurrency: 1 },
  );
});

const generateAssembledSpecs = Effect.fnUntraced(function* (
  leaves: ReadonlyArray<LeafModule>,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedSpecPath = yield* GENERATED_SPEC_PATH;

  // A single assembled spec holds every group regardless of runtime—a Node
  // group's `makeNode()` lives in its imported leaf spec, so the assembled
  // file is runtime-agnostic. Always emit it (even empty) so downstream
  // readers (`loadGeneratedSpec`, `generateRefs`) always find a spec module.
  const nodes = assemblyNodesFromLeaves(
    (yield* ConvexDirectory.isComponent)
      ? Array.map(leaves, (leaf) => ({
          ...leaf,
          specImportPath: `${leaf.specImportPath}.js`,
        }))
      : leaves,
  );
  const specContents = yield* templates.assembledSpec({ nodes });
  yield* writeFileStringAndLog(
    path.join(confectDirectory, generatedSpecPath),
    specContents,
  );
});

const generateGroupRegisteredFunctions = Effect.fnUntraced(function* (
  leaves: ReadonlyArray<LoadedLeafModule>,
  component: string | undefined,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  yield* Effect.forEach(
    leaves,
    Effect.fnUntraced(function* (leaf: LoadedLeafModule) {
      const registryRelativePath = yield* registeredFunctionsRelativePath(leaf);
      const registryPath = path.join(
        confectDirectory,
        "_generated",
        registryRelativePath,
      );
      const registryDir = path.dirname(registryPath);
      const fs = yield* FileSystem.FileSystem;
      if (!(yield* fs.exists(registryDir))) {
        yield* fs.makeDirectory(registryDir, { recursive: true });
      }

      const implRelativePath = yield* implPathForSpec(leaf.relativePath);
      const tableNamesImportPath = yield* toModuleImportPath(
        path.relative(
          path.dirname(registryPath),
          path.join(confectDirectory, "_generated", "tableNames.ts"),
        ),
      );
      // The group's own leaf spec (sibling of its impl), referenced
      // type-only by the registry to shape its returned record.
      const specImportPath = yield* toModuleImportPath(
        path.relative(
          path.dirname(registryPath),
          path.join(confectDirectory, leaf.relativePath),
        ),
      );
      const implImportPath = yield* toModuleImportPath(
        path.relative(
          path.dirname(registryPath),
          path.join(confectDirectory, implRelativePath),
        ),
      );

      const rootDependenciesImportPaths =
        yield* RootDependencies.importPathsFrom(registryPath);

      const contents = yield* templates.registeredFunctionsForGroup({
        component,
        spec: leaf.spec,
        tableNamesImportPath,
        specImportPath,
        implImportPath,
        rootDependenciesImportPaths,
      });

      yield* writeFileStringAndLog(registryPath, contents);
    }),
    { concurrency: 1 },
  );
});

const removeObsoleteBinding = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (
    !(yield* fs.exists(filePath)) ||
    (yield* fs.lstat(filePath)).type !== "File" ||
    !(yield* isOutputDirectory(path.dirname(filePath)))
  ) {
    return;
  }
  const contents = yield* fs.readFileString(filePath);
  if (
    String.startsWith(componentHeader)(contents) ||
    String.includes(
      " * Registration tree consumed by the generated Convex entry point.",
    )(contents) ||
    String.includes(" * Table handle for `")(contents)
  ) {
    yield* removePathIfExists(filePath);
    yield* logFileRemoved(filePath);
  }
});

const removeObsoleteRegisteredFunctions = Effect.fnUntraced(function* (
  leaves: ReadonlyArray<LeafModule>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const registryRoot = path.join(
    confectDirectory,
    "_generated",
    "registeredFunctions",
  );

  if (!(yield* fs.exists(registryRoot))) {
    return;
  }

  const expectedPaths = yield* Effect.forEach(
    leaves,
    (leaf) => registeredFunctionsRelativePath(leaf),
    { concurrency: 1 },
  );
  const expected = new Set(expectedPaths);

  const existing = yield* fs.readDirectory(registryRoot, { recursive: true });
  yield* Effect.forEach(
    existing,
    (relativePath) => {
      if (path.extname(relativePath) !== ".ts") {
        return Effect.void;
      }
      const normalized = path.join("registeredFunctions", relativePath);
      if (!expected.has(normalized)) {
        return removeObsoleteBinding(path.join(registryRoot, relativePath));
      }
      return Effect.void;
    },
    { concurrency: 1 },
  );
});

const getGeneratedSpecPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedSpecPath = yield* GENERATED_SPEC_PATH;
  return path.join(confectDirectory, generatedSpecPath);
});

const loadGeneratedSpec = Effect.gen(function* () {
  const specPath = yield* getGeneratedSpecPath;
  const { module: specModule } = yield* Bundler.bundle(specPath);
  const spec = Predicate.hasProperty(specModule, "default")
    ? specModule.default
    : undefined;

  if (!Spec.isSpec(spec)) {
    return yield* Effect.die(
      new Error("_generated/spec.ts does not export a valid Spec"),
    );
  }

  return spec;
});

const emptyFunctionPaths = FunctionPaths.FunctionPaths.make(HashSet.empty());

/**
 * @internal
 */
export const loadPreviousFunctionPaths = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const specPath = yield* getGeneratedSpecPath;

  if (!(yield* fs.exists(specPath))) {
    return emptyFunctionPaths;
  }

  const specResult = yield* loadGeneratedSpec.pipe(Effect.result);

  return Result.match(specResult, {
    onFailure: () => emptyFunctionPaths,
    onSuccess: (spec) => FunctionPaths.make(spec),
  });
});

/**
 * Remove a now-obsolete `_generated/<name>.ts` if present (and log it), for
 * projects upgrading from a version that still emitted it.
 */
const removeObsoleteGeneratedFile = Effect.fnUntraced(function* (
  fileName: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const filePath = path.join(confectDirectory, "_generated", fileName);

  if (yield* fs.exists(filePath)) {
    yield* removePathIfExists(filePath);
    yield* logFileRemoved(filePath);
  }
});

const removeGeneratedApi = removeObsoleteGeneratedFile("api.ts");

// `_generated/nodeApi.ts` is obsolete for the same reason.
const removeGeneratedNodeApi = removeObsoleteGeneratedFile("nodeApi.ts");

/**
 * The user-authored `confect/schema.ts` is no longer supported: codegen now
 * owns both `_generated/schema.ts` (runtime) and `_generated/convexSchema.ts`
 * (deploy), derived from a single scan of `confect/tables/*.ts`. Detect a stray
 * file and fail with a clear migration message—leaving it in place would
 * silently shadow the codegen-owned
 * `_generated/schema.ts`/`_generated/convexSchema.ts`.
 */
const rejectLegacySchemaFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const legacyPath = path.join(confectDirectory, "schema.ts");

  if (yield* fs.exists(legacyPath)) {
    return yield* LegacySchemaFileError.make({ schemaPath: "schema.ts" });
  }
});

/**
 * Surface a yellow `⚠` warning when codegen sees no tables—either the
 * `confect/tables/` directory is missing or it contains no `.ts` files.
 * Generation still succeeds (emitting an empty `DatabaseSchema` and
 * `defineSchema({})`), since action-only/table-free Confect backends are
 * legal—but the warning catches the much more common case of a typoed directory
 * or files placed under the wrong root.
 */
const warnIfNoTables = (tableModules: ReadonlyArray<TableModule.TableModule>) =>
  tableModules.length === 0
    ? logWarn(
        `No tables discovered in \`confect/${TableModule.TABLES_DIRNAME}/\`. ` +
          `Generating an empty schema; add a \`Table.make(...)\` module under that ` +
          `directory unless this backend is intentionally tables-free.`,
      )
    : Effect.void;

const tableModuleBindings = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
  generatedFilePath: string,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedDir = path.dirname(generatedFilePath);

  const generatedTablesDirname = yield* GENERATED_TABLES_DIRNAME;

  return yield* Effect.forEach(
    tableModules,
    Effect.fnUntraced(function* (tableModule: TableModule.TableModule) {
      const wrapperAbsolutePath = path.join(
        confectDirectory,
        generatedTablesDirname,
        `${tableModule.tableName}.ts`,
      );
      const importPath = yield* toModuleImportPath(
        path.relative(generatedDir, wrapperAbsolutePath),
      );
      return {
        importPath,
        tableName: tableModule.tableName,
      };
    }),
    { concurrency: 1 },
  );
});

const generateTableNamesAndIds = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
  component: string | undefined,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedIdPath = yield* GENERATED_ID_PATH;
  const idPath = path.join(confectDirectory, generatedIdPath);

  const tableNames = Array.map(
    tableModules,
    (tableModule) => tableModule.tableName,
  );
  yield* writeFileStringAndLog(
    path.join(confectDirectory, GENERATED_DIRNAME, "tableNames.ts"),
    templates.tableNames(tableNames),
  );
  yield* writeFileStringAndLog(idPath, templates.renderId(component));
});

const generateTableWrappers = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
  component: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedTablesDirname = yield* GENERATED_TABLES_DIRNAME;
  const wrappersDir = path.join(confectDirectory, generatedTablesDirname);

  if (!(yield* fs.exists(wrappersDir))) {
    yield* fs.makeDirectory(wrappersDir, { recursive: true });
  }

  yield* Effect.forEach(
    tableModules,
    Effect.fnUntraced(function* (tableModule: TableModule.TableModule) {
      const wrapperPath = path.join(
        confectDirectory,
        generatedTablesDirname,
        `${tableModule.tableName}.ts`,
      );
      const unnamedAbsolutePath = path.join(
        confectDirectory,
        tableModule.relativePath,
      );
      const unnamedImportPath = yield* toModuleImportPath(
        path.relative(path.dirname(wrapperPath), unnamedAbsolutePath),
      );
      const contents = yield* templates.tableWrapper({
        tableName: tableModule.tableName,
        unnamedImportPath,
        component,
      });
      yield* writeFileStringAndLog(wrapperPath, contents);
    }),
    { concurrency: "unbounded" },
  );
});

/**
 * Remove any stale `_generated/tables/*.ts` wrapper whose source table has been
 * deleted or renamed. Mirrors `removeObsoleteRegisteredFunctions` for the
 * wrapper directory.
 */
const removeObsoleteTableWrappers = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedTablesDirname = yield* GENERATED_TABLES_DIRNAME;
  const wrappersDir = path.join(confectDirectory, generatedTablesDirname);

  if (!(yield* fs.exists(wrappersDir))) {
    return;
  }

  const expected = new Set(
    Array.map(tableModules, (tableModule) => `${tableModule.tableName}.ts`),
  );
  const existing = yield* fs.readDirectory(wrappersDir, { recursive: true });
  yield* Effect.forEach(
    existing,
    (entry) => {
      if (path.extname(entry) !== ".ts") {
        return Effect.void;
      }
      if (!expected.has(entry)) {
        return removeObsoleteBinding(path.join(wrappersDir, entry));
      }
      return Effect.void;
    },
    { concurrency: 1 },
  );
});

const generateRuntimeSchema = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
  component: string | undefined,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedSchemaPath = yield* GENERATED_SCHEMA_PATH;
  const schemaPath = path.join(confectDirectory, generatedSchemaPath);

  const bindings = yield* tableModuleBindings(tableModules, schemaPath);
  const contents = yield* templates.runtimeSchema({
    tableModules: bindings,
    component,
  });

  yield* writeFileStringAndLog(schemaPath, contents);
});

const generateConvexSchema = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const generatedConvexSchemaPath = yield* GENERATED_CONVEX_SCHEMA_PATH;
  const convexSchemaPath = path.join(
    confectDirectory,
    generatedConvexSchemaPath,
  );

  const bindings = yield* tableModuleBindings(tableModules, convexSchemaPath);
  const contents = yield* templates.convexSchema({ tableModules: bindings });

  yield* writeFileStringAndLog(convexSchemaPath, contents);
});

const generateConvexSchemaReexport = Effect.gen(function* () {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const convexDirectory = yield* ConvexDirectory.get;
  const generatedConvexSchemaRelativePath = yield* GENERATED_CONVEX_SCHEMA_PATH;

  const convexSchemaPath = path.join(convexDirectory, "schema.ts");
  const generatedConvexSchemaPath = path.join(
    confectDirectory,
    generatedConvexSchemaRelativePath,
  );

  const convexSchemaImportPath = yield* toModuleImportPath(
    path.relative(path.dirname(convexSchemaPath), generatedConvexSchemaPath),
  );

  const schemaContents = yield* templates.schema({
    convexSchemaImportPath,
  });

  if ((yield* writeFileString(convexSchemaPath, schemaContents)) === "Added") {
    yield* logFileAdded(convexSchemaPath);
  }
});

const generateServices = Effect.fnUntraced(function* (
  component: string | undefined,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  const confectGeneratedDirectory = path.join(confectDirectory, "_generated");

  const servicesPath = path.join(confectGeneratedDirectory, "services.ts");
  const generatedSchemaPath = yield* GENERATED_SCHEMA_PATH;
  const schemaImportPath = yield* toModuleImportPath(
    path.relative(
      path.dirname(servicesPath),
      path.join(confectDirectory, generatedSchemaPath),
    ),
  );

  const servicesContentsString = yield* templates.services({
    schemaImportPath,
    component,
  });

  yield* writeFileStringAndLog(servicesPath, servicesContentsString);
});

const generateServerBuilders = Effect.gen(function* () {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const serverPath = path.join(
    confectDirectory,
    GENERATED_DIRNAME,
    "server.ts",
  );
  yield* writeFileStringAndLog(
    serverPath,
    templates.serverBuilders({
      component: yield* ConvexDirectory.isComponent,
      rootDependenciesImportPaths:
        yield* RootDependencies.importPathsFrom(serverPath),
    }),
  );
});

/**
 * Two tables whose names fold to the same PascalCase document type name (e.g.
 * `user_profiles` and `userProfiles` → `UserProfilesDoc`) would emit duplicate
 * interfaces in `_generated/docs.ts`. Catch that up front with a clear error
 * rather than letting `tsc` report a duplicate-identifier later.
 */
const validateNoDocNameCollisions = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
) {
  const collisions = pipe(
    tableModules,
    Array.groupBy((tableModule) =>
      DocName.fromTableName(tableModule.tableName),
    ),
    Record.toEntries,
    Array.filter(([, group]) => group.length > 1),
    Array.map(([docName, group]) => ({
      docName,
      tableNames: Array.map(group, (tableModule) => tableModule.tableName),
    })),
  );

  if (Array.isReadonlyArrayNonEmpty(collisions)) {
    return yield* CodegenError.ConflictingDocNameError.make({ collisions });
  }
});

const generateDocs = Effect.fnUntraced(function* (
  tableModules: ReadonlyArray<TableModule.TableModule>,
) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  const confectGeneratedDirectory = path.join(confectDirectory, "_generated");

  const docsPath = path.join(confectGeneratedDirectory, "docs.ts");
  const generatedSchemaPath = yield* GENERATED_SCHEMA_PATH;
  const schemaImportPath = yield* toModuleImportPath(
    path.relative(
      path.dirname(docsPath),
      path.join(confectDirectory, generatedSchemaPath),
    ),
  );

  const docsContentsString = yield* templates.docs({
    schemaImportPath,
    tables: Array.map(tableModules, (tableModule) => ({
      tableName: tableModule.tableName,
      docName: DocName.fromTableName(tableModule.tableName),
    })),
  });

  yield* writeFileStringAndLog(docsPath, docsContentsString);
});

const generateRefs = Effect.gen(function* () {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  const confectGeneratedDirectory = path.join(confectDirectory, "_generated");
  const refsPath = path.join(confectGeneratedDirectory, "refs.ts");
  const refsDir = path.dirname(refsPath);
  const generatedSpecPath = yield* GENERATED_SPEC_PATH;

  const specImportPath = yield* toModuleImportPath(
    path.relative(refsDir, path.join(confectDirectory, generatedSpecPath)),
  );

  const refsContents = (yield* ConvexDirectory.isComponent)
    ? templates.componentRefs
    : yield* templates.refs({ specImportPath });

  yield* writeFileStringAndLog(refsPath, refsContents);
});

const generateContract = Effect.fnUntraced(function* (component: string) {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  yield* writeFileStringAndLog(
    path.join(confectDirectory, GENERATED_DIRNAME, "contract.ts"),
    templates.contract(component),
  );
});

const readDefinition = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const convexDirectory = yield* ConvexDirectory.get;
  const projectRoot = yield* ProjectRoot.get;
  const convexConfigPath = path.join(
    convexDirectory,
    ConvexConfig.CONVEX_CONFIG_FILENAME,
  );
  const component = yield* ConvexDirectory.isComponent;
  return component || (yield* fs.exists(convexConfigPath))
    ? yield* ConvexConfig.discoverDefinition(
        convexConfigPath,
        path.relative(projectRoot, convexConfigPath),
        component,
      )
    : { name: undefined, components: [] };
});

/**
 * Generate `confect/_generated/components.ts`—the typed registry of Convex
 * components installed in `convex/convex.config.ts` (see
 * {@link templates.components}). The file is emitted even when there is no
 * `convex.config.ts` (as an empty registry) so the import surface stays stable.
 * It must exist before impl validation because impl modules may import it.
 *
 * @internal
 */
export const generateComponents = Effect.gen(function* () {
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const definition = yield* readDefinition;

  const confectGeneratedDirectory = path.join(
    confectDirectory,
    GENERATED_DIRNAME,
  );
  const generatedComponentsPath = yield* GENERATED_COMPONENTS_PATH;
  const componentsPath = path.join(confectDirectory, generatedComponentsPath);

  const contents = yield* templates.components({
    component: definition.name,
    components: Array.map(
      definition.components,
      ({ name, componentDefinitionPath }) => ({
        name,
        typeImportPath: ConvexConfig.typeImportPath(
          path,
          componentDefinitionPath,
          confectGeneratedDirectory,
        ),
      }),
    ),
  });

  yield* generateConfectGeneratedDirectory;
  yield* writeFileStringAndLog(componentsPath, contents);
  return definition.name;
});

const logGenerated = (effect: typeof generateHttp) =>
  effect.pipe(
    Effect.tap(
      Option.match({
        onNone: () => Effect.void,
        onSome: ({ change, convexFilePath }) =>
          Match.value(change).pipe(
            Match.literalsExhaustive({
              Added: () => logFileAdded(convexFilePath),
              Modified: () => logFileModified(convexFilePath),
              Removed: () => logFileRemoved(convexFilePath),
              Unchanged: () => Effect.void,
            }),
          ),
      }),
    ),
  );
