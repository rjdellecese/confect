import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as String from "effect/String";
import { OutputConflictError } from "./CodegenError";
import * as GenerationSnapshot from "./GenerationSnapshot";
import * as GroupPath from "./GroupPath";
import * as GroupPaths from "./GroupPaths";
import { CodeBlockWriter } from "./CodeBlockWriter";
import { logFileAdded, logFileModified, logFileRemoved } from "./log";
import { ConfectDirectory } from "./ConfectDirectory";
import { ConvexDirectory } from "./ConvexDirectory";
import {
  isOutputDirectory,
  removePathIfExists,
  toModuleImportPath,
  writeFileString,
} from "./utils";

const generatedGroup = (registry: string) => (contents: string) => {
  const lines = String.split(contents, /\r?\n/);
  const start = lines[0] === '"use node";' ? 2 : 0;
  return (
    (start === 0 || lines[1] === "") &&
    lines[start] === `import registeredFunctions from "${registry}";` &&
    Array.every(
      lines.slice(start + 1),
      (line) =>
        line === "" ||
        line === "export const experimental_reuseContext = true;" ||
        /^export const ([\w$]+) = registeredFunctions\.\1;$/.test(line),
    )
  );
};

const checkGroupDirectory = Effect.fnUntraced(function* (
  directory: string,
  group: GroupPath.GroupPath,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let current = directory;
  for (const part of group.pathSegments.slice(0, -1)) {
    current = path.join(current, part);
    if (
      part === "_generated" ||
      part === "node_modules" ||
      ((yield* fs.exists(current)) &&
        (!(yield* isOutputDirectory(current)) ||
          (yield* fs.exists(path.join(current, "convex.config.ts")))))
    ) {
      return yield* OutputConflictError.make({ path: current });
    }
  }
});

export const render = ({
  functionNames,
  registeredFunctionsImportPath,
  useNode = false,
  experimental_reuseContext = false,
}: Parameters<typeof renderEffect>[0]) =>
  renderEffect({
    functionNames,
    registeredFunctionsImportPath,
    useNode,
    experimental_reuseContext,
  });

const renderEffect = Effect.fnUntraced(function* ({
  functionNames,
  registeredFunctionsImportPath,
  useNode = false,
  experimental_reuseContext = false,
}: {
  functionNames: ReadonlyArray<string>;
  registeredFunctionsImportPath: string;
  useNode?: boolean;
  experimental_reuseContext?: boolean;
}) {
  const cbw = new CodeBlockWriter({ indentNumberOfSpaces: 2 });

  if (useNode) {
    yield* cbw.writeLine(`"use node";`);
    yield* cbw.blankLine();
  }

  yield* cbw.writeLine(
    `import registeredFunctions from "${registeredFunctionsImportPath}";`,
  );
  yield* cbw.newLine();
  if (experimental_reuseContext) {
    yield* cbw.writeLine("export const experimental_reuseContext = true;");
    yield* cbw.newLine();
  }
  yield* Effect.forEach(
    functionNames,
    (name) =>
      cbw.writeLine(`export const ${name} = registeredFunctions.${name};`),
    { concurrency: 1 },
  );

  return yield* cbw.toString();
});

/**
 * @internal
 */
export const generateGroupModule = ({
  groupPath,
  functionNames,
  registeredFunctionsImportPath,
  useNode = false,
  experimental_reuseContext = false,
}: Parameters<typeof generateGroupModuleEffect>[0]) =>
  generateGroupModuleEffect({
    groupPath,
    functionNames,
    registeredFunctionsImportPath,
    useNode,
    experimental_reuseContext,
  });

const generateGroupModuleEffect = Effect.fnUntraced(function* ({
  groupPath,
  functionNames,
  registeredFunctionsImportPath,
  useNode = false,
  experimental_reuseContext = false,
}: {
  groupPath: GroupPath.GroupPath;
  functionNames: ReadonlyArray<string>;
  registeredFunctionsImportPath: string;
  useNode?: boolean;
  experimental_reuseContext?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const convexDirectory = yield* ConvexDirectory.get;

  const relativeModulePath = yield* GroupPath.modulePath(groupPath);
  const modulePath = path.join(convexDirectory, relativeModulePath);

  const directoryPath = path.dirname(modulePath);
  yield* checkGroupDirectory(convexDirectory, groupPath);
  if (!(yield* fs.exists(directoryPath))) {
    yield* fs.makeDirectory(directoryPath, { recursive: true });
  }

  const functionsContentsString = yield* render({
    functionNames,
    registeredFunctionsImportPath,
    useNode,
    experimental_reuseContext,
  });

  return yield* writeFileString(
    modulePath,
    functionsContentsString,
    generatedGroup(registeredFunctionsImportPath),
  );
});

/**
 * Compute the module import specifier (relative to `modulePath`) for a group's
 * registry file under `confect/_generated/registeredFunctions/`. The registry
 * path mirrors the group's path one-to-one (see
 * `registeredFunctionsRelativePath` in `LeafModule.ts`) for both Convex and
 * Node groups.
 *
 * @internal
 */
export const registeredFunctionsImportPathForGroup = Effect.fnUntraced(
  function* (groupPath: GroupPath.GroupPath, modulePath: string) {
    const path = yield* Path.Path;
    const confectDirectory = yield* ConfectDirectory.get;

    const registeredFunctionsPath =
      path.join(
        confectDirectory,
        "_generated",
        "registeredFunctions",
        ...groupPath.pathSegments,
      ) + ".ts";

    return yield* toModuleImportPath(
      path.relative(path.dirname(modulePath), registeredFunctionsPath),
    );
  },
);

const logGroupPaths = Effect.fnUntraced(function* <R>(
  groupPaths: GroupPaths.GroupPaths,
  logFn: (fullPath: string) => Effect.Effect<void, never, R>,
): Effect.fn.Return<void, never, R | Path.Path | ConvexDirectory> {
  const path = yield* Path.Path;
  const convexDirectory = yield* ConvexDirectory.get;

  yield* Effect.forEach(
    groupPaths,
    Effect.fnUntraced(function* (gp: GroupPath.GroupPath) {
      const relativeModulePath = yield* GroupPath.modulePath(gp);
      yield* logFn(path.join(convexDirectory, relativeModulePath));
    }),
    { concurrency: 1 },
  );
});

/**
 * @internal
 */
export const generateFunctions = Effect.fnUntraced(function* (
  snapshot: GenerationSnapshot.GenerationSnapshot,
) {
  const groupPathsFromFs = yield* getGroupPathsFromFs;
  yield* applyFunctionPlan(GenerationSnapshot.plan(snapshot, groupPathsFromFs));
  return GenerationSnapshot.functionPaths(snapshot);
});

/**
 * @internal
 */
export const applyFunctionPlan = Effect.fnUntraced(function* (
  plan: GenerationSnapshot.ModulePlan,
) {
  const removed = GroupPaths.GroupPaths.make(
    HashSet.fromIterable(plan.removed),
  );
  yield* removeGroups(removed);
  yield* logGroupPaths(removed, logFileRemoved);
  yield* writeGroups(plan.changed);
});

const getGroupPathsFromFs = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const convexDirectory = yield* ConvexDirectory.get;

  const RESERVED_CONVEX_TS_FILE_NAMES = new Set([
    "schema.ts",
    "http.ts",
    "crons.ts",
    "auth.config.ts",
    "convex.config.ts",
  ]);

  const groupPathArray: Array<GroupPath.GroupPath> = [];
  const directories = [convexDirectory];
  for (const directory of directories) {
    const entries = yield* fs.readDirectoryEntries(directory);
    if (
      directory !== convexDirectory &&
      Array.some(entries, (entry) => entry.name === "convex.config.ts")
    ) {
      continue;
    }
    for (const { name, type } of entries) {
      const file = path.join(directory, name);
      if (
        type === "Directory" &&
        name !== "_generated" &&
        name !== "node_modules"
      ) {
        directories.push(file);
      } else if (
        type === "File" &&
        path.extname(name) === ".ts" &&
        !RESERVED_CONVEX_TS_FILE_NAMES.has(name)
      ) {
        const group = yield* GroupPath.fromGroupModulePath(
          path.relative(convexDirectory, file),
        );
        const registry = yield* registeredFunctionsImportPathForGroup(
          group,
          file,
        );
        const contents = yield* fs.readFileString(file);
        if (generatedGroup(registry)(contents)) {
          groupPathArray.push(group);
        }
      }
    }
  }
  return GroupPaths.GroupPaths.make(HashSet.fromIterable(groupPathArray));
});

/**
 * @internal
 */
export const removeGroups = Effect.fnUntraced(function* (
  groupPaths: GroupPaths.GroupPaths,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const convexDirectory = yield* ConvexDirectory.get;

  yield* Effect.all(
    HashSet.map(groupPaths, (groupPath) =>
      Effect.gen(function* () {
        const relativeModulePath = yield* GroupPath.modulePath(groupPath);
        const modulePath = path.join(convexDirectory, relativeModulePath);
        yield* checkGroupDirectory(convexDirectory, groupPath);
        if (!(yield* fs.exists(modulePath))) {
          return;
        }
        const registry = yield* registeredFunctionsImportPathForGroup(
          groupPath,
          modulePath,
        );
        const contents = yield* fs.readFileString(modulePath);
        if (!generatedGroup(registry)(contents)) {
          return yield* OutputConflictError.make({ path: modulePath });
        }

        yield* Effect.logDebug(`Removing group '${relativeModulePath}'...`);

        yield* removePathIfExists(modulePath);
        yield* Effect.logDebug(`Group '${relativeModulePath}' removed`);
      }),
    ),
    { concurrency: "unbounded" },
  );
});

/**
 * @internal
 */
export const writeGroups = (
  groups: ReadonlyArray<GenerationSnapshot.GroupSummary>,
) =>
  Effect.forEach(
    groups,
    Effect.fnUntraced(function* (group: GenerationSnapshot.GroupSummary) {
      const path = yield* Path.Path;
      const convexDirectory = yield* ConvexDirectory.get;
      const relativeModulePath = yield* GroupPath.modulePath(group.path);
      const modulePath = path.join(convexDirectory, relativeModulePath);
      const registeredFunctionsImportPath =
        yield* registeredFunctionsImportPathForGroup(group.path, modulePath);
      const change = yield* generateGroupModule({
        groupPath: group.path,
        functionNames: group.functionNames,
        registeredFunctionsImportPath,
        useNode: group.runtime === "Node",
        experimental_reuseContext: group.experimental_reuseContext === true,
      });
      yield* Match.value(change).pipe(
        Match.literalsExhaustive({
          Added: () => logFileAdded(modulePath),
          Modified: () => logFileModified(modulePath),
          Unchanged: () => Effect.void,
        }),
      );
    }),
    { concurrency: 1 },
  );
