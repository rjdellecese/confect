import * as Source from "@confect/compiler/Source";
import * as NodeBuffer from "node:buffer";
import type * as ConfectApp from "@confect/compiler/ConfectApp";
import * as Project from "@confect/compiler/Project";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Iterable from "effect/Iterable";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";

/**
 * @internal
 */
export const DefinitionPath = Schema.String.pipe(
  Schema.brand("@confect/bundle/DefinitionPath"),
);

/**
 * @internal
 */
export type DefinitionPath = typeof DefinitionPath.Type;

/**
 * @internal
 */
export const rootPath = DefinitionPath.make("");

const DefinitionOriginErrorTypeId =
  "~@confect/bundle/Bundle/DefinitionOriginError";

/**
 * A component definition is missing a supported configuration file or an
 * identifiable package origin.
 *
 * @category Errors
 */
export class DefinitionOriginError extends Schema.TaggedError<DefinitionOriginError>()(
  "DefinitionOriginError",
  { absoluteFilePath: Source.FileSystemPath, cause: Schema.String },
) {
  readonly [DefinitionOriginErrorTypeId] = DefinitionOriginErrorTypeId;
  static is(value: unknown): value is DefinitionOriginError {
    return Predicate.hasProperty(value, DefinitionOriginErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.cause}`;
  }
}

const DefinitionCollisionErrorTypeId =
  "~@confect/bundle/Bundle/DefinitionCollisionError";

/**
 * Two physical component definitions have the same logical package identity.
 * Resolve the conflicting installations before bundling.
 *
 * @category Errors
 */
export class DefinitionCollisionError extends Schema.TaggedError<DefinitionCollisionError>()(
  "DefinitionCollisionError",
  {
    definitionPath: DefinitionPath,
    firstFilePath: Source.FileSystemPath,
    secondFilePath: Source.FileSystemPath,
  },
) {
  readonly [DefinitionCollisionErrorTypeId] = DefinitionCollisionErrorTypeId;
  static is(value: unknown): value is DefinitionCollisionError {
    return Predicate.hasProperty(value, DefinitionCollisionErrorTypeId);
  }
  override get message() {
    return `${this.definitionPath}: Both ${this.firstFilePath} and ${this.secondFilePath} define this component.`;
  }
}

const DefinitionCycleErrorTypeId =
  "~@confect/bundle/Bundle/DefinitionCycleError";

/**
 * A definition depends on itself, directly or through another component.
 *
 * @category Errors
 */
export class DefinitionCycleError extends Schema.TaggedError<DefinitionCycleError>()(
  "DefinitionCycleError",
  { definitionPaths: Schema.Array(DefinitionPath) },
) {
  readonly [DefinitionCycleErrorTypeId] = DefinitionCycleErrorTypeId;
  static is(value: unknown): value is DefinitionCycleError {
    return Predicate.hasProperty(value, DefinitionCycleErrorTypeId);
  }
  override get message() {
    return `Component dependency cycle: ${Array.join(this.definitionPaths, " → ")}`;
  }
}

const DefinitionImportErrorTypeId =
  "~@confect/bundle/Bundle/DefinitionImportError";

/**
 * A dependency in the bundled configuration doesn't match the checked
 * definition graph or a mounted component is missing from the bundle.
 *
 * @category Errors
 */
export class DefinitionImportError extends Schema.TaggedError<DefinitionImportError>()(
  "DefinitionImportError",
  { absoluteFilePath: Source.FileSystemPath, dependency: Schema.String },
) {
  readonly [DefinitionImportErrorTypeId] = DefinitionImportErrorTypeId;
  static is(value: unknown): value is DefinitionImportError {
    return Predicate.hasProperty(value, DefinitionImportErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: Unmatched component import ${this.dependency}`;
  }
}

interface DefinitionSource {
  readonly absoluteFilePath: Source.FileSystemPath;
  readonly functionsDirectory: Source.FunctionsDirectory;
  readonly definitionPath: DefinitionPath;
  readonly packageRoot: Source.PackageRoot;
  readonly mounts: ReadonlyArray<ConfectApp.ComponentMount>;
}

/**
 * A child instance named by its parent. Multiple instances may refer to one
 * `definitionPath` while keeping their own state.
 *
 * @category Models
 */
export interface Mount {
  readonly name: Source.MountName;
  readonly definitionPath: DefinitionPath;
}

interface DefinitionLinks {
  readonly dependencies: ReadonlyArray<DefinitionPath>;
  readonly mounts: ReadonlyArray<Mount>;
}

/**
 * @internal
 */
export interface DefinitionGraph {
  readonly root: DefinitionSource;
  readonly children: ReadonlyArray<DefinitionSource>;
  readonly plugin: Esbuild.Plugin;
  readonly links: (
    definitionSource: DefinitionSource,
    externalImports: ReadonlyArray<Source.ModuleSpecifier>,
  ) => Result.Result<DefinitionLinks, DefinitionImportError>;
}

const Package = Schema.Struct({
  name: Schema.NonEmptyString,
  version: Schema.optionalKey(Schema.NonEmptyString),
});

const componentSource = Effect.fn("DefinitionGraph.componentSource")(function* (
  { packageRoot, path }: ConfectApp.ConfectApp,
  {
    absoluteFilePath,
    mounts,
  }: ConfectApp.ConfectApp["childDefinitions"][number],
  observeDependency: (absoluteFilePath: string) => void,
) {
  const originError = (cause: string) =>
    DefinitionOriginError.make({ absoluteFilePath, cause });
  if (!/^convex\.config\.[jt]s$/u.test(path.basename(absoluteFilePath))) {
    return yield* originError(
      "Use convex.config.ts or convex.config.js for component definitions.",
    );
  }
  const functionsDirectory = Source.FunctionsDirectory.make(
    path.dirname(absoluteFilePath),
  );
  const scope = yield* Project.findPackageRoot(functionsDirectory).pipe(
    Effect.mapError((cause) => originError(cause.message)),
  );
  const scopeOwner =
    scope === packageRoot
      ? undefined
      : yield* Project.readPackageOwner(
          scope,
          packageRoot,
          observeDependency,
        ).pipe(Effect.mapError((cause) => originError(cause.message)));
  const owner = scopeOwner?.directory ?? packageRoot;
  const relativeDirectory = Array.join(
    Array.map(
      String.split(path.relative(owner, functionsDirectory), path.sep),
      encodeURIComponent,
    ),
    "/",
  );
  const source = (prefix: string): DefinitionSource => ({
    mounts,
    packageRoot: Source.PackageRoot.make(owner),
    absoluteFilePath,
    functionsDirectory,
    definitionPath: DefinitionPath.make(
      relativeDirectory === "" ? prefix : `${prefix}/${relativeDirectory}`,
    ),
  });
  if (scopeOwner === undefined || scopeOwner.directory === packageRoot) {
    return source("local");
  }
  const manifest = yield* Schema.decodeUnknownEffect(Package)(
    scopeOwner.manifest,
  ).pipe(Effect.mapError((cause) => originError(cause.message)));
  const version =
    manifest.version === undefined
      ? ""
      : `@${encodeURIComponent(manifest.version)}`;
  return source(`npm/${encodeURIComponent(manifest.name)}${version}`);
});

/**
 * @internal
 */
export const dependencySpecifier = (definitionPath: DefinitionPath) =>
  `./_componentDeps/${NodeBuffer.Buffer.from(definitionPath).toString("base64url")}`;

/**
 * @internal
 */
export const environmentSpecifier = "confect:definition-environment";

/**
 * @internal
 */
export const fromConfectApp = Effect.fn("DefinitionGraph.fromConfectApp")(
  function* (
    confectApp: ConfectApp.ConfectApp,
    physicalPath: (absoluteFilePath: string) => Source.FileSystemPath,
    observeDependency: (absoluteFilePath: string) => void,
  ) {
    const {
      definitionModules,
      physicalFunctionsDirectory,
      applicationDefinitionSource,
      path,
    } = confectApp;
    const fileSystem = yield* FileSystem.FileSystem;
    const root: DefinitionSource = {
      mounts: confectApp.componentMounts,
      packageRoot: confectApp.packageRoot,
      definitionPath: rootPath,
      absoluteFilePath:
        applicationDefinitionSource === undefined
          ? Source.FileSystemPath.make(
              path.join(physicalFunctionsDirectory, "convex.config.ts"),
            )
          : physicalPath(applicationDefinitionSource.absoluteFilePath),
      functionsDirectory: physicalFunctionsDirectory,
    };
    const configJs = Source.FileSystemPath.make(
      path.join(physicalFunctionsDirectory, "convex.config.js"),
    );
    const inputs = yield* Project.bundleInputs;
    if (inputs !== undefined) {
      yield* inputs.observeFile(configJs);
    }
    if (yield* fileSystem.exists(configJs)) {
      return yield* DefinitionOriginError.make({
        absoluteFilePath: configJs,
        cause:
          applicationDefinitionSource === undefined
            ? "Use convex.config.ts for the Confect app definition."
            : `Remove this file to keep the app definition at ${applicationDefinitionSource.absoluteFilePath}.`,
      });
    }
    const componentSources = yield* Effect.forEach(
      confectApp.childDefinitions,
      (childDefinition) =>
        componentSource(confectApp, childDefinition, observeDependency),
      { concurrency: 1 },
    );
    const children = Array.sort(
      componentSources,
      Order.mapInput(
        String.Order,
        (source: DefinitionSource) => source.definitionPath,
      ),
    );
    for (const [first, second] of Record.values(
      Array.groupBy(children, (source) => source.definitionPath),
    )) {
      if (second !== undefined) {
        return yield* DefinitionCollisionError.make({
          definitionPath: first.definitionPath,
          firstFilePath: first.absoluteFilePath,
          secondFilePath: second.absoluteFilePath,
        });
      }
    }
    const byFile = Record.fromIterableBy(
      children,
      (source) => source.absoluteFilePath,
    );
    const bySpecifier = Record.fromIterableBy(children, (source) =>
      dependencySpecifier(source.definitionPath),
    );
    const graph: DefinitionGraph = {
      root,
      children,
      plugin: {
        name: "confect-definitions",
        setup(build) {
          build.onLoad(
            { filter: /.*/, namespace: environmentSpecifier },
            () => ({
              contents: `const env = { NODE_ENV: "${confectApp.runtimeImports.nodeEnv}" };
export { env as "process.env", env as "globalThis.process.env" };`,
              loader: "js",
            }),
          );
          build.onResolve(
            { filter: /.*/ },
            ({ importer, path: specifier, kind }) => {
              if (kind === "entry-point") {
                return specifier === environmentSpecifier
                  ? { path: specifier, namespace: environmentSpecifier }
                  : { path: specifier };
              }
              const dependency = HashMap.get(
                definitionModules,
                Source.FileSystemPath.make(importer),
              ).pipe(
                Option.flatMap(({ imports }) =>
                  Array.findFirst(
                    imports,
                    (edge) => edge.moduleSpecifier === specifier,
                  ),
                ),
                Option.getOrUndefined,
              );
              if (dependency === undefined) {
                return undefined;
              }
              return dependency.kind === "component"
                ? {
                    path: dependencySpecifier(
                      byFile[dependency.absoluteFilePath].definitionPath,
                    ),
                    external: true,
                  }
                : {
                    path: dependency.absoluteFilePath,
                    suffix: dependency.urlSuffix,
                  };
            },
          );
          build.onLoad(
            { filter: /.*/, namespace: "file" },
            ({ path: file }) => {
              const filePath = Source.FileSystemPath.make(file);
              if (
                filePath === root.absoluteFilePath &&
                applicationDefinitionSource === undefined
              ) {
                return {
                  contents:
                    'import { defineApp } from "convex/server"; export default defineApp();',
                  resolveDir: confectApp.physicalConfectDirectory,
                  loader: "js",
                };
              }
              observeDependency(filePath);
              const checked = HashMap.get(definitionModules, filePath).pipe(
                Option.getOrUndefined,
              );
              const unsupported = Array.findFirst(
                checked?.imports ?? [],
                (edge) => edge.kind === "unsupportedComponent",
              );
              if (Option.isSome(unsupported)) {
                return {
                  errors: [
                    {
                      text: `${filePath}: Import only the default component definition from ${unsupported.value.moduleSpecifier}.`,
                    },
                  ],
                };
              }
              if (checked?.usesNode === true) {
                return {
                  errors: [
                    {
                      text: `${filePath}: Component definitions cannot use Node.`,
                    },
                  ],
                };
              }
              if (
                filePath !== root.absoluteFilePath &&
                /^convex\.config\.[jt]s$/u.test(path.basename(filePath)) &&
                !Record.has(byFile, filePath)
              ) {
                return {
                  errors: [
                    { text: `Unchecked component definition: ${filePath}` },
                  ],
                };
              }
              return checked?.sourceText === undefined
                ? undefined
                : {
                    contents: checked.sourceText,
                    resolveDir: path.dirname(filePath),
                    loader: String.endsWith(filePath, "ts") ? "ts" : "js",
                  };
            },
          );
        },
      },
      links: ({ absoluteFilePath, mounts }, externalImports) =>
        Result.gen(function* () {
          const dependencies = yield* Result.all(
            Array.map(Array.dedupe(externalImports), (specifier) =>
              Record.has(bySpecifier, specifier)
                ? Result.succeed(bySpecifier[specifier].definitionPath)
                : Result.fail(
                    DefinitionImportError.make({
                      absoluteFilePath,
                      dependency: specifier,
                    }),
                  ),
            ),
          );
          const linkedMounts = yield* Result.all(
            Array.map(mounts, ({ name, componentDefinitionPath }) => {
              const definition = byFile[componentDefinitionPath];
              return definition !== undefined &&
                Array.contains(dependencies, definition.definitionPath)
                ? Result.succeed({
                    name,
                    definitionPath: definition.definitionPath,
                  })
                : Result.fail(
                    DefinitionImportError.make({
                      absoluteFilePath,
                      dependency: componentDefinitionPath,
                    }),
                  );
            }),
          );
          return {
            dependencies: Array.sort(dependencies, String.Order),
            mounts: linkedMounts,
          };
        }),
    };
    return graph;
  },
);

interface DefinitionFrame {
  readonly paths: ReadonlyArray<DefinitionPath>;
  readonly index: number;
  readonly parent: DefinitionFrame | undefined;
}

interface Traversal {
  readonly frame: DefinitionFrame;
  readonly active: HashSet.HashSet<DefinitionPath>;
  readonly finished: HashSet.HashSet<DefinitionPath>;
}

const cycleError = (frame: DefinitionFrame) => {
  const reversed = Array.unfold<DefinitionFrame | undefined, DefinitionPath>(
    frame,
    (current) =>
      current === undefined
        ? Option.none()
        : Option.some([current.paths[current.index], current.parent]),
  );
  return DefinitionCycleError.make({
    definitionPaths: Array.reverse(reversed),
  });
};

/**
 * @internal
 */
export const checkCycles = (
  dependencies: Readonly<Record<DefinitionPath, ReadonlyArray<DefinitionPath>>>,
) => {
  type Check = Result.Result<
    HashSet.HashSet<DefinitionPath>,
    DefinitionCycleError
  >;
  const initial: Traversal = {
    frame: { paths: Record.keys(dependencies), index: 0, parent: undefined },
    active: HashSet.empty(),
    finished: HashSet.empty(),
  };
  const advance = (next: Traversal) =>
    Option.some([Result.succeed(next.finished), next] as const);
  const checks = Iterable.unfold<Traversal | undefined, Check>(
    initial,
    (state) => {
      if (state === undefined) {
        return Option.none();
      }
      const { frame, active, finished } = state;
      const { paths, index, parent } = frame;
      if (index === paths.length) {
        if (parent === undefined) {
          return Option.none();
        }
        const definitionPath = parent.paths[parent.index];
        return advance({
          frame: { ...parent, index: parent.index + 1 },
          active: HashSet.remove(active, definitionPath),
          finished: HashSet.add(finished, definitionPath),
        });
      }
      const definitionPath = paths[index];
      if (HashSet.has(finished, definitionPath)) {
        return advance({ ...state, frame: { ...frame, index: index + 1 } });
      }
      if (HashSet.has(active, definitionPath)) {
        return Option.some([Result.fail(cycleError(frame)), undefined]);
      }
      return advance({
        frame: { paths: dependencies[definitionPath], index: 0, parent: frame },
        active: HashSet.add(active, definitionPath),
        finished,
      });
    },
  );
  return Iterable.reduce<Check, Check>(
    checks,
    Result.succeed(initial.finished),
    (_, check) => check,
  );
};
