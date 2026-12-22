import type * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";

interface VirtualModule {
  readonly sourceText: string;
  readonly localImports: ReadonlyArray<{
    readonly moduleSpecifier: string;
    readonly absoluteFilePath: string;
    readonly urlSuffix: string;
  }>;
}

/**
 * @internal
 */
export const fromConvexApp = (convexApp: ConvexApp.ConvexApp) => {
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const { outputDirectories, runtimeImports, path } = convexApp;
  const { physicalConfectDirectory, confectDirectory } = outputDirectories;
  const physicalPath = (absoluteFilePath: string) =>
    path.resolve(
      physicalConfectDirectory,
      path.relative(confectDirectory, absoluteFilePath),
    );
  const { Convex, Node } = runtimeImports.deploymentModules;
  const applicationModules = HashMap.filterMap(
    Convex === Node ? Convex : HashMap.union(Convex, Node),
    ({ applicationSourceText, localImports }) =>
      applicationSourceText === undefined
        ? Result.fail(undefined)
        : Result.succeed({
            sourceText: applicationSourceText,
            localImports: Array.filter(
              localImports,
              ({ resolution }) => resolution === "fixed",
            ),
          }),
  );
  const helpers = Array.map(
    renderedConvexModules.helperModules,
    ({ absoluteFilePath, sourceText }) => {
      const filePath = physicalPath(absoluteFilePath);
      const localImports = HashMap.get(applicationModules, filePath).pipe(
        Option.map((module) => module.localImports),
        Option.getOrElse(() => []),
      );
      return [filePath, { sourceText, localImports }] as const;
    },
  );
  const wrappers = Array.map(
    renderedConvexModules.modules,
    ({ absoluteFilePath, sourceText, imports }) =>
      [
        physicalPath(absoluteFilePath),
        {
          sourceText,
          localImports: Array.flatMap(imports, (moduleImport) =>
            moduleImport.kind === "package" || moduleImport.typeOnly
              ? []
              : [
                  {
                    moduleSpecifier: moduleImport.moduleSpecifier,
                    absoluteFilePath: physicalPath(
                      moduleImport.origin.absoluteFilePath,
                    ),
                    urlSuffix: "",
                  },
                ],
          ),
        },
      ] as const,
  );
  const generatedModules = HashMap.fromIterable<string, VirtualModule>([
    ...helpers,
    ...wrappers,
  ]);
  const byFilePath = HashMap.union(applicationModules, generatedModules);
  const pathsBySuffixedInput = HashMap.fromIterable(
    Array.flatMap(
      applicationModules.pipe(HashMap.values, Array.fromIterable),
      ({ localImports }) =>
        Array.flatMap(localImports, ({ absoluteFilePath, urlSuffix }) =>
          urlSuffix === ""
            ? []
            : [
                [
                  Array.join(
                    String.split(
                      path.relative(
                        outputDirectories.packageRoot,
                        absoluteFilePath,
                      ),
                      path.sep,
                    ),
                    "/",
                  ) + urlSuffix,
                  absoluteFilePath,
                ] as const,
              ],
        ),
    ),
  );
  const plugin: Esbuild.Plugin = {
    name: "confect",
    setup(build) {
      build.onResolve(
        { filter: /.*/ },
        ({ kind, importer, path: specifier }) => {
          if (kind === "entry-point") {
            return { path: physicalPath(specifier) };
          }
          return HashMap.get(byFilePath, importer).pipe(
            Option.flatMap(({ localImports }) =>
              Array.findFirst(
                localImports,
                ({ moduleSpecifier }) => moduleSpecifier === specifier,
              ),
            ),
            Option.map(({ absoluteFilePath, urlSuffix }) => ({
              path: absoluteFilePath,
              suffix: urlSuffix,
            })),
            Option.getOrUndefined,
          );
        },
      );
      build.onLoad({ filter: /.*/, namespace: "file" }, ({ path: filePath }) =>
        HashMap.get(byFilePath, filePath).pipe(
          Option.map(({ sourceText }): Esbuild.OnLoadResult => ({
            contents: sourceText,
            loader: String.endsWith(filePath, "ts") ? "ts" : "js",
            resolveDir: HashMap.has(generatedModules, filePath)
              ? physicalConfectDirectory
              : path.dirname(filePath),
          })),
          Option.getOrUndefined,
        ),
      );
    },
  };
  return {
    convexApp,
    renderedConvexModules,
    physicalPath,
    plugin,
    dependencyPaths: (input: string) => {
      const filePath = HashMap.get(pathsBySuffixedInput, input).pipe(
        Option.getOrElse(() =>
          path.resolve(outputDirectories.packageRoot, input),
        ),
      );
      return input === "isolate:async_hooks" ||
        String.startsWith(input, "(disabled):") ||
        HashMap.has(generatedModules, filePath)
        ? []
        : [filePath];
    },
  };
};

/**
 * @internal
 */
export type VirtualModules = ReturnType<typeof fromConvexApp>;

/**
 * @internal
 */
export const isolateAsyncHooks: Esbuild.Plugin = {
  name: "convex-isolate",
  setup(build) {
    build.onResolve({ filter: /^(node:)?async_hooks$/ }, () => ({
      path: "async_hooks",
      namespace: "isolate",
    }));
    build.onLoad({ filter: /.*/, namespace: "isolate" }, () => ({
      contents: `export const { AsyncLocalStorage, AsyncResource } = globalThis;
export default { AsyncLocalStorage, AsyncResource };`,
      loader: "js",
    }));
  },
};
