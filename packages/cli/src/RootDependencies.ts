import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import { ConfectDirectory } from "./ConfectDirectory";
import { toModuleImportPath } from "./utils";

/**
 * The files under `confect/` whose default exports are the application's root
 * dependencies: `shared` is a layer whose services every function can use, and
 * each of the others is a layer for one kind of function only.
 *
 * @internal
 */
export const FILENAMES = {
  shared: "dependencies.ts",
  query: "dependencies.query.ts",
  mutation: "dependencies.mutation.ts",
  action: "dependencies.action.ts",
  nodeAction: "dependencies.nodeAction.ts",
} as const;

/**
 * Which functions a root dependencies file reaches.
 *
 * @internal
 */
export type Kind = keyof typeof FILENAMES;

/**
 * A path for each root dependencies file the application has.
 *
 * @internal
 */
export type Paths = { readonly [K in Kind]: Option.Option<string> };

/**
 * The absolute path of each root dependencies file the application has.
 *
 * @internal
 */
export const discover = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  return yield* Effect.all(
    Record.map(FILENAMES, (filename) => {
      const absolutePath = path.join(confectDirectory, filename);
      return fs
        .exists(absolutePath)
        .pipe(
          Effect.map((exists) =>
            exists ? Option.some(absolutePath) : Option.none<string>(),
          ),
        );
    }),
    { concurrency: 1 },
  );
});

/**
 * The specifier with which the generated module at `generatedModulePath`
 * imports each root dependencies file the application has.
 *
 * @internal
 */
export const importPathsFrom = Effect.fnUntraced(function* (
  generatedModulePath: string,
) {
  const path = yield* Path.Path;
  const absolutePaths = yield* discover;
  return yield* Effect.all(
    Record.map(absolutePaths, (absolutePath) =>
      Option.match(absolutePath, {
        onNone: () => Effect.succeed(Option.none<string>()),
        onSome: (existing) =>
          toModuleImportPath(
            path.relative(path.dirname(generatedModulePath), existing),
          ).pipe(Effect.asSome),
      }),
    ),
    { concurrency: 1 },
  );
});
