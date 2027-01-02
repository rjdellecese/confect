import * as Source from "@confect/compiler/Source";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import type * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";

interface VirtualModule {
  readonly sourceText: Source.SourceText;
  readonly localImports: ReadonlyArray<{
    readonly moduleSpecifier: Source.ModuleSpecifier;
    readonly absoluteFilePath: Source.FileSystemPath;
    readonly urlSuffix: string;
  }>;
}

/**
 * @internal
 */
export const nodeDependencyError = (
  absoluteFilePath: string,
  requirement: ConvexApp.NodeDependencyError["requirement"],
): Esbuild.OnLoadResult => {
  const error = ConvexApp.NodeDependencyError.make({
    rootFilePath: Source.FileSystemPath.make(absoluteFilePath),
    absoluteFilePath: Source.FileSystemPath.make(absoluteFilePath),
    requirement,
  });
  return { errors: [{ text: error.message }] };
};

/**
 * @internal
 */
export interface VirtualModules {
  readonly convexApp: ConvexApp.ConvexApp;
  readonly functionsDirectory: Source.FunctionsDirectory;
  readonly physicalPath: (absoluteFilePath: string) => Source.FileSystemPath;
  readonly plugins: (
    runtime: ConvexModules.RenderedModule["runtime"],
  ) => ReadonlyArray<Esbuild.Plugin>;
}

const isApplicationFile = (
  { path, outputDirectories: { packageRoot } }: ConvexApp.ConvexApp,
  workspacePackageRoots: ReadonlyArray<string>,
  filePath: string,
) => {
  if (
    !String.startsWith(filePath, packageRoot + path.sep) ||
    /[/\\]node_modules[/\\]/u.test(filePath)
  ) {
    return false;
  }
  return !Array.some(workspacePackageRoots, (root) =>
    String.startsWith(filePath, root + path.sep),
  );
};

/**
 * @internal
 */
export const fromConvexApp = (
  convexApp: ConvexApp.ConvexApp,
  renderedConvexModules: ConvexModules.ConvexModules,
  observeDependency: (absoluteFilePath: string) => void,
): VirtualModules => {
  const { outputDirectories, runtimeImports, path } = convexApp;
  const { physicalConfectDirectory, confectDirectory } = outputDirectories;
  const physicalPath: VirtualModules["physicalPath"] = (absoluteFilePath) =>
    Source.FileSystemPath.make(
      path.resolve(
        physicalConfectDirectory,
        path.relative(confectDirectory, absoluteFilePath),
      ),
    );
  const plugin = (
    runtime: ConvexModules.RenderedModule["runtime"],
  ): Esbuild.Plugin => {
    const { modules: checkedModules, workspacePackageRoots } =
      runtimeImports.deploymentGraphs[runtime];
    const fixedLocalImports = ({
      localImports,
    }: HashMap.HashMap.Value<typeof checkedModules>) =>
      Array.filter(localImports, ({ resolution }) => resolution === "fixed");
    const applicationModules = HashMap.filterMap(checkedModules, (module) =>
      module.applicationSourceText === undefined
        ? Result.fail(undefined)
        : Result.succeed({
            sourceText: module.applicationSourceText,
            localImports: fixedLocalImports(module),
          }),
    );
    const helpers = Array.map(
      renderedConvexModules.helperModules,
      ({ absoluteFilePath, sourceText }) => {
        const filePath = physicalPath(absoluteFilePath);
        const localImports = HashMap.get(checkedModules, filePath).pipe(
          Option.orElse(() => HashMap.get(runtimeImports.modules, filePath)),
          Option.map(fixedLocalImports),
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
    const generatedModules = HashMap.fromIterable<
      Source.FileSystemPath,
      VirtualModule
    >([...helpers, ...wrappers]);
    const helperModules = HashMap.fromIterable(helpers);
    const byFilePath = HashMap.union(applicationModules, generatedModules);
    const isVirtual = (filePath: Source.FileSystemPath) =>
      HashMap.has(generatedModules, filePath) ||
      HashMap.get(checkedModules, filePath).pipe(
        Option.exists((module) => module.virtual),
      );
    return {
      name: "confect",
      setup(build) {
        const resolvingPackage = Symbol();
        build.onResolve(
          { filter: /.*/ },
          ({ path: specifier, pluginData, ...options }) => {
            const { kind } = options;
            const importer = Source.FileSystemPath.make(options.importer);
            if (pluginData === resolvingPackage) {
              return undefined;
            }
            if (kind === "entry-point") {
              return { path: physicalPath(specifier) };
            }
            const fixedImport = HashMap.get(byFilePath, importer).pipe(
              Option.flatMap(({ localImports }) =>
                Array.findFirst(
                  localImports,
                  ({ moduleSpecifier }) => moduleSpecifier === specifier,
                ),
              ),
            );
            if (Option.isSome(fixedImport)) {
              const { absoluteFilePath, urlSuffix } = fixedImport.value;
              return { path: absoluteFilePath, suffix: urlSuffix };
            }
            if (
              (!HashMap.has(byFilePath, importer) ||
                HashMap.has(helperModules, importer)) &&
              /^\.\.?\//u.test(specifier)
            ) {
              const target = path.resolve(path.dirname(importer), specifier);
              const generatedPath = String.replace(
                target,
                /(?:\.[jt]s)?$/u,
                ".ts",
              );
              if (
                HashMap.has(
                  helperModules,
                  Source.FileSystemPath.make(generatedPath),
                )
              ) {
                return { path: generatedPath };
              }
              if (
                String.startsWith(
                  target,
                  path.join(physicalConfectDirectory, "_generated") + path.sep,
                )
              ) {
                return {
                  errors: [{ text: `Unknown Confect helper ${specifier}` }],
                };
              }
            }
            if (
              runtime !== "Convex" ||
              !runtimeImports.hasIsolateBrowserMap ||
              !HashMap.has(byFilePath, importer)
            ) {
              return undefined;
            }
            return Effect.promise(() =>
              build.resolve(specifier, {
                ...options,
                pluginData: resolvingPackage,
              }),
            ).pipe(
              Effect.map((resolved): Esbuild.OnResolveResult | undefined => {
                if (
                  resolved.namespace !== "file" ||
                  resolved.external ||
                  !isApplicationFile(
                    convexApp,
                    workspacePackageRoots,
                    resolved.path,
                  )
                ) {
                  return undefined;
                }
                const checked = HashMap.get(checkedModules, importer).pipe(
                  Option.exists(({ localImports }) =>
                    Array.some(
                      localImports,
                      (edge) =>
                        edge.moduleSpecifier === specifier &&
                        edge.absoluteFilePath === resolved.path,
                    ),
                  ),
                );
                return checked
                  ? undefined
                  : {
                      errors: [
                        {
                          text: `${specifier} resolves to unchecked application file ${resolved.path}. Use an exact package name and a relative file target in the app's browser map.`,
                        },
                      ],
                    };
              }),
              Effect.runPromise,
            );
          },
        );
        build.onLoad({ filter: /.*/, namespace: "file" }, ({ path: file }) => {
          const filePath = Source.FileSystemPath.make(file);
          if (!isVirtual(filePath)) {
            observeDependency(filePath);
          }
          const checked = HashMap.get(checkedModules, filePath).pipe(
            Option.getOrUndefined,
          );
          if (
            runtime === "Convex" &&
            checked?.applicationSourceText !== undefined &&
            checked.nodeRequirement !== undefined
          ) {
            return nodeDependencyError(filePath, checked.nodeRequirement);
          }
          return HashMap.get(byFilePath, filePath).pipe(
            Option.map(({ sourceText }): Esbuild.OnLoadResult => ({
              contents: sourceText,
              loader: String.endsWith(filePath, "ts") ? "ts" : "js",
              resolveDir: isVirtual(filePath)
                ? physicalConfectDirectory
                : path.dirname(filePath),
            })),
            Option.getOrUndefined,
          );
        });
      },
    };
  };
  return {
    convexApp,
    functionsDirectory: outputDirectories.functionsDirectory,
    physicalPath,
    plugins: (runtime) => [plugin(runtime), serverOnlyPlugin],
  };
};

/**
 * @internal
 */
export const serverOnlyPlugin: Esbuild.Plugin = {
  name: "confect-server-only",
  setup(build) {
    build.onResolve({ filter: /^server-only$/ }, () => ({
      namespace: "confect-marker",
      path: "server-only",
      sideEffects: false,
    }));
    build.onLoad({ filter: /.*/, namespace: "confect-marker" }, () => ({
      contents: "",
      loader: "js",
    }));
  },
};

/**
 * @internal
 */
export const isolatePlugin = ({
  nodeSourcePaths,
}: ConvexApp.ConvexApp): Esbuild.Plugin => ({
  name: "convex-isolate",
  setup(build) {
    if (!HashSet.isEmpty(nodeSourcePaths)) {
      build.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) =>
        HashSet.has(nodeSourcePaths, path)
          ? nodeDependencyError(path, { _tag: "NodeSource" })
          : undefined,
      );
    }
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
});
