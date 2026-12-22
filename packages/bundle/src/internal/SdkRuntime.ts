import * as ConfectApp from "@confect/compiler/ConfectApp";
import type * as ConvexApp from "@confect/compiler/ConvexApp";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";

/**
 * @internal
 */
export interface Source {
  readonly sourceText: string;
  readonly absoluteFilePath: string;
}

/**
 * @internal
 */
export const virtualSdk: ConfectApp.VirtualSdk = {
  api: `import { anyApi, componentsGeneric } from "convex/server";
export const api = anyApi;
export const internal = anyApi;
export const components = componentsGeneric();`,
  server: `export {
  queryGeneric as query,
  mutationGeneric as mutation,
  actionGeneric as action,
  internalQueryGeneric as internalQuery,
  internalMutationGeneric as internalMutation,
  internalActionGeneric as internalAction,
  httpActionGeneric as httpAction,
} from "convex/server";
export const env = process.env;`,
};

const analyze = (
  { sourceText, absoluteFilePath }: Source,
  verbatimModuleSyntax: boolean,
) =>
  Result.try({
    try: () =>
      ConfectApp.analyzeSourceText(
        sourceText,
        absoluteFilePath,
        true,
        verbatimModuleSyntax,
      ),
    catch: (cause) =>
      ConfectApp.ModuleReadError.make({
        absoluteFilePath,
        cause: globalThis.String(cause),
      }),
  });

const sdkExports = Record.map(
  virtualSdk,
  (sourceText, name) =>
    ConfectApp.analyzeSourceText(sourceText, `${name}.js`, true, true)
      .helperExportNames,
);

const sdkModule = (relativePath: string) =>
  Match.value(String.replace(relativePath, /\.[jt]s$/u, "")).pipe(
    Match.when("api", () => "api" as const),
    Match.when("server", () => "server" as const),
    Match.orElse(() => undefined),
  );

const sourceRuntime = (
  { path, runtimeImports }: ConvexApp.ConvexApp,
  packaged: boolean,
  sdkDirectory: string,
  source: Source,
) =>
  Result.gen(function* () {
    const { imports, usesNode } = yield* analyze(
      source,
      runtimeImports.emitOptions.verbatimModuleSyntax === true,
    );
    const importerFilePath = source.absoluteFilePath;
    for (const edge of imports) {
      if (ConfectApp.isImportError(edge)) {
        return yield* Result.fail(edge);
      }
      const { moduleSpecifier, line, column } = edge;
      const aliases = packaged
        ? []
        : yield* runtimeImports.pathAliasCandidates(
            importerFilePath,
            moduleSpecifier,
          );
      const target = Array.findFirst(
        [
          ...aliases,
          path.resolve(path.dirname(importerFilePath), moduleSpecifier),
        ],
        String.startsWith(sdkDirectory + path.sep),
      );
      if (Option.isNone(target)) {
        continue;
      }
      const sdkPath = path.relative(sdkDirectory, target.value);
      const diagnostic = { moduleSpecifier, line, column, importerFilePath };
      if (
        packaged &&
        edge._tag === "Static" &&
        edge.form === "sideEffect" &&
        sdkPath === "dataModel.js"
      ) {
        continue;
      }
      const name = sdkModule(sdkPath);
      if (
        name === undefined ||
        edge._tag !== "Static" ||
        (edge.form !== "sideEffect" && edge.importedNames.length === 0)
      ) {
        return yield* Result.fail(
          ConfectApp.UnsupportedSdkImportError.make({
            ...diagnostic,
            sdkDirectory,
          }),
        );
      }
      const [missing] = Array.difference(edge.importedNames, sdkExports[name]);
      if (missing !== undefined) {
        return yield* Result.fail(
          ConfectApp.MissingSdkExportError.make({
            ...diagnostic,
            exportName: missing,
          }),
        );
      }
    }
    return usesNode;
  });

/**
 * @internal
 */
export interface SdkRuntime {
  readonly plugin: Esbuild.Plugin;
  readonly checkSource: (
    source: Source,
  ) => Result.Result<boolean, ConfectApp.LoadError>;
}

/**
 * @internal
 */
export const make = (
  convexApp: ConvexApp.ConvexApp,
  physicalFunctionsDirectory: string,
  packaged: boolean,
  sdkResolveDirectory: string,
): SdkRuntime => {
  const { path } = convexApp;
  const sdkDirectory = path.join(physicalFunctionsDirectory, "_generated");
  const packagedModel = (target: string) =>
    packaged && target === path.join(sdkDirectory, "dataModel.js");
  const sdkPlugin: Esbuild.Plugin = {
    name: "convex-sdk",
    setup(build) {
      build.onResolve(
        { filter: /.*/ },
        ({ resolveDir, kind, path: specifier }) => {
          if (kind === "entry-point") {
            return undefined;
          }
          const target = path.resolve(resolveDir, specifier);
          if (
            !String.startsWith(target, sdkDirectory + path.sep) ||
            packagedModel(target)
          ) {
            return undefined;
          }
          const name = sdkModule(path.relative(sdkDirectory, target));
          return name === undefined || kind !== "import-statement"
            ? { errors: [{ text: `Unsupported SDK import ${specifier}` }] }
            : { path: path.join(sdkDirectory, `${name}.js`) };
        },
      );
      build.onLoad(
        { filter: /.*/, namespace: "file" },
        ({ path: filePath }) => {
          if (
            !String.startsWith(filePath, sdkDirectory + path.sep) ||
            packagedModel(filePath)
          ) {
            return undefined;
          }
          const name = sdkModule(path.relative(sdkDirectory, filePath));
          return name === undefined
            ? { errors: [{ text: `Unsupported SDK module ${filePath}` }] }
            : {
                contents: virtualSdk[name],
                resolveDir: sdkResolveDirectory,
                loader: "js",
              };
        },
      );
    },
  };
  return {
    plugin: sdkPlugin,
    checkSource: (source) =>
      sourceRuntime(convexApp, packaged, sdkDirectory, source),
  };
};
