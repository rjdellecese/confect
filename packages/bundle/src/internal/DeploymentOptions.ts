import * as NodeModule from "node:module";
import type * as Project from "@confect/compiler/Project";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SemVer from "effect/SemVer";
import * as String from "effect/String";

const DeploymentConfigurationErrorTypeId =
  "~@confect/bundle/Bundle/DeploymentConfigurationError";

/**
 * The direct build cannot represent a project setting or identify the app's
 * installed Convex runtime. Configuration values aren't included in the error.
 *
 * @category Errors
 */
export class DeploymentConfigurationError extends Schema.TaggedError<DeploymentConfigurationError>()(
  "DeploymentConfigurationError",
  { setting: Schema.Literals(["convex.json", "functions", "convex", "node"]) },
) {
  readonly [DeploymentConfigurationErrorTypeId] =
    DeploymentConfigurationErrorTypeId;
  static is(value: unknown): value is DeploymentConfigurationError {
    return Predicate.hasProperty(value, DeploymentConfigurationErrorTypeId);
  }
  override get message() {
    return `Unsupported deployment configuration: ${this.setting}`;
  }
}

/**
 * @internal
 */
export const RelativePath = Schema.NonEmptyString.check(
  Schema.makeFilter(
    (value) =>
      !/[\\:?#%\p{Cc}]/u.test(value) &&
      Array.every(
        String.split(value, "/"),
        (segment) => segment !== "" && segment !== "." && segment !== "..",
      ),
  ),
);

const NodeVersion = Schema.Literals(["22", "24", "26"]);
const Memory = Schema.Literals([512, 2048]);
const Version = Schema.String.check(
  Schema.makeFilter((version) => Result.isSuccess(SemVer.parse(version))),
);
const ConvexPackage = Schema.Struct({
  name: Schema.Literal("convex"),
  version: Version,
});
/**
 * @internal
 */
export const isBuiltin = (specifier: string) =>
  !/^(?:node:)?(?:bun|ws|undici)(?::|$)/u.test(specifier) &&
  (NodeModule.isBuiltin(specifier) ||
    /^(?:node:sea|node:test\/reporters)$/u.test(specifier));

const NodePackageName = Schema.String.check(
  Schema.isPattern(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u),
  Schema.makeFilter(
    (name) =>
      name !== "convex" &&
      name !== "bun" &&
      !isBuiltin(name) &&
      name.length <= 214,
  ),
);

/**
 * @internal
 */
export const packageName = (specifier: string) => {
  if (!Schema.is(RelativePath)(specifier)) {
    return undefined;
  }
  const segments = String.split(specifier, "/");
  const name = String.startsWith(specifier, "@")
    ? Array.join(Array.take(segments, 2), "/")
    : segments[0];
  return Schema.is(NodePackageName)(name) ? name : undefined;
};

/**
 * @internal
 */
export const DeploymentOptions = Schema.Struct({
  functionsDirectory: RelativePath,
  convexVersion: Version,
  nodeVersion: Schema.NullOr(NodeVersion),
  nodeDefaultMemoryMb: Schema.NullOr(Memory),
  externalPackages: Schema.Array(
    Schema.Struct({ name: NodePackageName, version: Version }),
  ),
});

/**
 * The app's relative functions directory, installed Convex version, Node
 * runtime settings and exact package pins. A null setting leaves that choice to
 * the deployment. Node built-ins don't need installation.
 *
 * @category Models
 */
export interface Options extends Schema.Schema.Type<typeof DeploymentOptions> {}

const Configuration = Schema.Struct({
  functions: Schema.optionalKey(Schema.NonEmptyString),
  node: Schema.optionalKey(
    Schema.Struct({
      nodeVersion: Schema.optionalKey(NodeVersion),
      defaultMemoryMb: Schema.optionalKey(Memory),
      externalPackages: NodePackageName.pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
  bundler: Schema.optionalKey(
    Schema.Struct({
      includeSourcesContent: Schema.optionalKey(Schema.Literal(false)),
    }),
  ),
  $schema: Schema.optionalKey(Schema.String),
  codegen: Schema.optionalKey(Schema.Unknown),
  aiFiles: Schema.optionalKey(Schema.Unknown),
  generateCommonJSApi: Schema.optionalKey(Schema.Boolean),
  typescriptCompiler: Schema.optionalKey(Schema.String),
});

/**
 * @internal
 */
export const fromProject = Effect.fn("DeploymentOptions.fromProject")(
  function* (
    project: Project.Project,
    observeDependency: (absoluteFilePath: string) => void,
  ) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const { packageRoot, functionsDirectory } = project;
    const configurationPath = path.join(packageRoot, "convex.json");
    const configuration = yield* fileSystem
      .readFileString(configurationPath)
      .pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed("{}"),
        ),
        Effect.flatMap(
          Schema.decodeEffect(Schema.fromJsonString(Configuration), {
            onExcessProperty: "error",
          }),
        ),
        Effect.mapError(() =>
          DeploymentConfigurationError.make({ setting: "convex.json" }),
        ),
      );
    const relativeDirectory = Array.join(
      String.split(path.relative(packageRoot, functionsDirectory), path.sep),
      "/",
    );
    if (
      !Schema.is(RelativePath)(relativeDirectory) ||
      path.resolve(packageRoot, configuration.functions ?? "convex") !==
        functionsDirectory
    ) {
      return yield* DeploymentConfigurationError.make({ setting: "functions" });
    }
    const convexPackage = yield* Effect.try({
      try: () =>
        NodeModule.createRequire(
          path.join(packageRoot, "package.json"),
        ).resolve("convex/package.json"),
      catch: () => DeploymentConfigurationError.make({ setting: "convex" }),
    }).pipe(
      Effect.tap((manifest) => Effect.sync(() => observeDependency(manifest))),
      Effect.flatMap((manifest) => fileSystem.readFileString(manifest)),
      Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(ConvexPackage))),
      Effect.mapError(() =>
        DeploymentConfigurationError.make({ setting: "convex" }),
      ),
    );
    const { node } = configuration;
    if ((node?.externalPackages?.length ?? 0) !== 0) {
      return yield* DeploymentConfigurationError.make({ setting: "node" });
    }
    const options: Options = {
      functionsDirectory: relativeDirectory,
      convexVersion: convexPackage.version,
      nodeVersion: node?.nodeVersion ?? null,
      nodeDefaultMemoryMb: node?.defaultMemoryMb ?? null,
      externalPackages: [],
    };
    return options;
  },
);
