import * as Source from "@confect/compiler/Source";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";
import type * as EntryBatch from "./EntryBatch";
import * as SdkRuntime from "./SdkRuntime";
import * as VirtualModules from "./VirtualModules";

const UnsupportedEntryErrorTypeId =
  "~@confect/bundle/Bundle/UnsupportedEntryError";

/**
 * A handwritten entry point has an unsupported module path or role. Child
 * components cannot provide the app's auth configuration.
 *
 * @category Errors
 */
export class UnsupportedEntryError extends Schema.TaggedError<UnsupportedEntryError>()(
  "UnsupportedEntryError",
  { absoluteFilePath: Source.FileSystemPath, reason: Schema.String },
) {
  readonly [UnsupportedEntryErrorTypeId] = UnsupportedEntryErrorTypeId;
  static is(value: unknown): value is UnsupportedEntryError {
    return Predicate.hasProperty(value, UnsupportedEntryErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.reason}`;
  }
}

const IsolateRequiredErrorTypeId =
  "~@confect/bundle/Bundle/IsolateRequiredError";

/**
 * A child component or a reserved isolate entry such as `http.ts` declares the
 * Node runtime.
 *
 * @category Errors
 */
export class IsolateRequiredError extends Schema.TaggedError<IsolateRequiredError>()(
  "IsolateRequiredError",
  {
    absoluteFilePath: Source.FileSystemPath,
    functionsDirectory: Source.FunctionsDirectory,
  },
) {
  readonly [IsolateRequiredErrorTypeId] = IsolateRequiredErrorTypeId;
  static is(value: unknown): value is IsolateRequiredError {
    return Predicate.hasProperty(value, IsolateRequiredErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: "use node" is only allowed in root action modules.`;
  }
}

/**
 * @internal
 */
export type Owner = Data.TaggedEnum<{
  Root: {
    readonly renderedConvexModules: ConvexModules.ConvexModules;
    readonly virtualModules: VirtualModules.VirtualModules;
    readonly nodeExternalPlugins: ReadonlyArray<Esbuild.Plugin>;
  };
  Component: {
    readonly functionsDirectory: Source.FunctionsDirectory;
    readonly packageRoot: Source.PackageRoot;
  };
}>;
/**
 * @internal
 */
export const Owner = Data.taggedEnum<Owner>();

const entryFromSource = (
  convexApp: ConvexApp.ConvexApp,
  owner: Owner,
  functionsDirectory: Source.FunctionsDirectory,
  usesNode: boolean,
  source: SdkRuntime.Source,
) =>
  Result.gen(function* () {
    const { path } = convexApp;
    const { absoluteFilePath } = source;
    const relativePath = Array.join(
      String.split(
        path.relative(functionsDirectory, absoluteFilePath),
        path.sep,
      ),
      "/",
    );
    const stem = String.replace(relativePath, /\.[^.]+$/u, "");
    const unsupported = (reason: string) =>
      Result.fail(UnsupportedEntryError.make({ absoluteFilePath, reason }));
    if (
      /^(_deps|_system|actions\/_deps)(?:\/|$)/iu.test(stem) ||
      /\s/u.test(relativePath)
    ) {
      return yield* unsupported(
        "Use a non-reserved Convex module path without whitespace.",
      );
    }
    if (/\.c[jt]s$/u.test(relativePath)) {
      return yield* unsupported("Use an ESM module instead of CommonJS.");
    }
    const role = Match.value(stem).pipe(
      Match.when("http", () => "http" as const),
      Match.when("crons", () => "crons" as const),
      Match.when("schema", () => "schema" as const),
      Match.when("auth.config", () => "auth" as const),
      Match.orElse(() => "functions" as const),
    );
    if (usesNode && (owner._tag === "Component" || role !== "functions")) {
      return yield* Result.fail(
        IsolateRequiredError.make({ absoluteFilePath, functionsDirectory }),
      );
    }
    if (owner._tag === "Component" && role === "auth") {
      return yield* unsupported("Declare auth.config in the root app.");
    }
    if (!usesNode && String.startsWith(relativePath, "actions/")) {
      return yield* unsupported("Move isolate functions outside actions/.");
    }
    const entry: EntryBatch.Entry = usesNode
      ? {
          absoluteFilePath,
          role: "functions",
          runtime: "Node",
          exportNames: undefined,
        }
      : {
          absoluteFilePath,
          role,
          runtime: "Convex",
          exportNames: role === "functions" ? undefined : ["default"],
          ...(role === "schema"
            ? { allowAdditionalExports: true as const }
            : null),
        };
    return entry;
  });

/**
 * @internal
 */
export interface NativeModules extends VirtualModules.VirtualModules {
  readonly entries: ReadonlyArray<EntryBatch.Entry>;
  readonly sdkPlugin: Esbuild.Plugin;
}

/**
 * @internal
 */
export const fromOwner = Effect.fn("NativeModules.fromOwner")(function* (
  convexApp: ConvexApp.ConvexApp,
  owner: Owner,
  observeDependency: (absoluteFilePath: string) => void,
) {
  const { path } = convexApp;
  const fileSystem = yield* FileSystem.FileSystem;
  const context = yield* Effect.context<never>();
  const runPluginEffect = Effect.runPromiseWith(context);
  const handwritten = Symbol();
  const isHandwritten = (
    value: unknown,
  ): value is {
    readonly [handwritten]: SdkRuntime.CheckedSource["checkAlias"];
  } => Predicate.hasProperty(value, handwritten);
  const functionsDirectory =
    owner._tag === "Root"
      ? owner.virtualModules.functionsDirectory
      : owner.functionsDirectory;
  const physicalPath =
    owner._tag === "Root"
      ? owner.virtualModules.physicalPath
      : (filePath: string) => Source.FileSystemPath.make(filePath);
  const physicalFunctionsDirectory = physicalPath(functionsDirectory);
  const sourceRoot =
    owner._tag === "Component"
      ? owner.packageRoot
      : convexApp.outputDirectories.packageRoot;
  const packaged = sourceRoot !== convexApp.outputDirectories.packageRoot;
  const sdkRuntime = SdkRuntime.make(
    convexApp,
    physicalFunctionsDirectory,
    packaged,
    owner._tag === "Root"
      ? convexApp.outputDirectories.physicalConfectDirectory
      : physicalFunctionsDirectory,
  );
  const origins = yield* Match.valueTags(owner, {
    Root: ({ renderedConvexModules }) =>
      ConvexModules.readUnmanagedModules(renderedConvexModules),
    Component: () => ConvexModules.componentModules(functionsDirectory),
  });
  const entriesByName = Array.groupBy(origins, ({ absoluteFilePath }) =>
    String.toLowerCase(String.replace(absoluteFilePath, /\.[^.]+$/u, "")),
  );
  for (const [first, second] of Record.values(entriesByName)) {
    if (second !== undefined) {
      return yield* ConvexApp.OutputCollisionError.make({
        firstFilePath: first.absoluteFilePath,
        secondFilePath: second.absoluteFilePath,
      });
    }
  }
  const sources = yield* Effect.forEach(
    origins,
    ({ absoluteFilePath }) =>
      Effect.map(fileSystem.readFileString(absoluteFilePath), (sourceText) => ({
        absoluteFilePath,
        sourceText: Source.SourceText.make(sourceText),
      })),
    { concurrency: 1 },
  );
  const checkedSources = yield* Effect.fromResult(
    Result.all(
      Array.map(sources, (source) =>
        sdkRuntime.checkSource({
          ...source,
          absoluteFilePath: physicalPath(source.absoluteFilePath),
        }),
      ),
    ),
  );
  const entries = yield* Effect.fromResult(
    Result.all(
      Array.zipWith(sources, checkedSources, (source, { nodeRequirement }) =>
        entryFromSource(
          convexApp,
          owner,
          functionsDirectory,
          nodeRequirement?._tag === "Directive",
          source,
        ),
      ),
    ),
  );
  const sourcesByPath = Record.fromIterableBy(
    checkedSources,
    (source) => source.absoluteFilePath,
  );
  const loadSource =
    (runtime: EntryBatch.Entry["runtime"]) =>
    ({
      absoluteFilePath,
      sourceText,
      nodeRequirement,
      checkAlias,
    }: SdkRuntime.CheckedSource): Esbuild.OnLoadResult => {
      if (runtime === "Convex" && nodeRequirement !== undefined) {
        return VirtualModules.nodeDependencyError(
          absoluteFilePath,
          nodeRequirement,
        );
      }
      return {
        contents: sourceText,
        pluginData: { [handwritten]: checkAlias },
        resolveDir: path.dirname(absoluteFilePath),
        loader: "default",
      };
    };
  const nativeModules: NativeModules = {
    convexApp,
    functionsDirectory,
    physicalPath,
    entries,
    sdkPlugin: sdkRuntime.plugin,
    plugins: (runtime) => [
      sdkRuntime.plugin,
      {
        name: "convex-entries",
        setup(build) {
          build.onResolve(
            { filter: /.*/, namespace: "file" },
            ({ importer, path: specifier, kind, pluginData, resolveDir }) => {
              const imports: unknown = pluginData;
              if (packaged || !isHandwritten(imports)) {
                return undefined;
              }
              const candidates = convexApp.runtimeImports.pathAliasCandidates(
                importer,
                specifier,
              );
              if (Result.isFailure(candidates)) {
                return { errors: [{ text: candidates.failure.message }] };
              }
              if (candidates.success.length === 0) {
                return undefined;
              }
              return Effect.findFirstFilter(candidates.success, (candidate) =>
                Effect.gen(function* () {
                  yield* Effect.fromResult(
                    imports[handwritten](specifier, candidate),
                  );
                  const resolved = yield* Effect.promise(() =>
                    build.resolve(candidate, { importer, kind, resolveDir }),
                  );
                  return resolved.errors.length === 0
                    ? Result.succeed(resolved)
                    : Result.fail(undefined);
                }),
              ).pipe(
                Effect.map(Option.getOrUndefined),
                Effect.catch((error) =>
                  Effect.succeed({ errors: [{ text: error.message }] }),
                ),
                runPluginEffect,
              );
            },
          );
          build.onLoad(
            { filter: /.*/, namespace: "file" },
            ({ path: file }) => {
              const filePath = Source.FileSystemPath.make(file);
              if (
                owner._tag === "Component" ||
                Record.has(sourcesByPath, filePath)
              ) {
                observeDependency(filePath);
              }
              if (!Record.has(sourcesByPath, filePath)) {
                return undefined;
              }
              return loadSource(runtime)(sourcesByPath[filePath]);
            },
          );
        },
      },
      ...(owner._tag === "Root"
        ? owner.virtualModules.plugins(runtime)
        : [VirtualModules.serverOnlyPlugin]),
      ...(owner._tag === "Root" && runtime === "Node"
        ? owner.nodeExternalPlugins
        : []),
      {
        name: "convex-helpers",
        setup(build) {
          build.onLoad(
            { filter: /\.[cm]?[jt]sx?$/, namespace: "file" },
            ({ path: absoluteFilePath }) => {
              if (
                !String.startsWith(absoluteFilePath, sourceRoot + path.sep) ||
                /(^|[/\\])node_modules[/\\]/u.test(
                  path.relative(sourceRoot, absoluteFilePath),
                )
              ) {
                return undefined;
              }
              return fileSystem.readFileString(absoluteFilePath).pipe(
                Effect.flatMap((sourceText) =>
                  Effect.fromResult(
                    sdkRuntime.checkSource({
                      sourceText: Source.SourceText.make(sourceText),
                      absoluteFilePath:
                        Source.FileSystemPath.make(absoluteFilePath),
                    }),
                  ).pipe(Effect.map(loadSource(runtime))),
                ),
                Effect.catch((error) =>
                  Effect.succeed({ errors: [{ text: error.message }] }),
                ),
                runPluginEffect,
              );
            },
          );
        },
      },
    ],
  };
  return nativeModules;
});
