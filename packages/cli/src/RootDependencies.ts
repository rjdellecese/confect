import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ConfectDirectory } from "./ConfectDirectory";
import { toModuleImportPath } from "./utils";

/**
 * The file under `confect/` whose default export is the application's root
 * dependencies: a layer whose services every group can use.
 *
 * @internal
 */
export const ROOT_DEPENDENCIES_FILENAME = "dependencies.ts";

/**
 * The absolute path of `confect/dependencies.ts`, when the application has one.
 *
 * @internal
 */
export const discover = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  const absolutePath = path.join(confectDirectory, ROOT_DEPENDENCIES_FILENAME);
  return (yield* fs.exists(absolutePath))
    ? Option.some(absolutePath)
    : Option.none<string>();
});

/**
 * The specifier with which the generated module at `generatedModulePath`
 * imports `confect/dependencies.ts`, when the application has one.
 *
 * @internal
 */
export const importPathFrom = Effect.fnUntraced(function* (
  generatedModulePath: string,
) {
  const path = yield* Path.Path;
  const rootDependenciesPath = yield* discover;
  if (Option.isNone(rootDependenciesPath)) {
    return Option.none<string>();
  }
  return yield* toModuleImportPath(
    path.relative(
      path.dirname(generatedModulePath),
      rootDependenciesPath.value,
    ),
  ).pipe(Effect.asSome);
});
