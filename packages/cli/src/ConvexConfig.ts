import * as Predicate from "effect/Predicate";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as esbuild from "esbuild";
import { fromBundlerError } from "./BuildError";
import type { BuildError } from "./BuildError";
import * as Bundler from "./Bundler";
import { InvalidConvexConfigError } from "./CodegenError";
import { toPosixPath } from "./utils";

export const CONVEX_CONFIG_FILENAME = "convex.config.ts";

/**
 * A component installed on the app via `app.use(...)` in
 * `convex/convex.config.ts`.
 */
export interface InstalledComponent {
  /**
   * The mount name (`app.use`'s `name` option, falling back to the name the
   * component was defined with).
   */
  readonly name: string;
  /**
   * The directory the component's definition lives in, mirroring the Convex
   * runtime's convention (a `componentDefinitionPath` identifies the
   * definition's directory): the import specifier minus its trailing
   * `convex.config` segment when it was bare (e.g. `@convex-dev/workpool`), or
   * the resolved absolute directory when it was relative (a locally-defined
   * component).
   */
  readonly componentDefinitionPath: string;
}

const COMPONENT_CONFIG_NAMESPACE = "confect-component-config";

/**
 * Matches the trailing `convex.config` segment of a component-definition import
 * (with or without an extension), e.g. `@convex-dev/workpool/convex.config` or
 * `./waitlist/convex.config.ts`.
 */
const CONVEX_CONFIG_SUFFIX = /[/\\]convex\.config(\.[cm]?[jt]s)?$/;

/**
 * `convex/server`'s `app.use(definition)` rejects any definition object that
 * lacks a string `componentDefinitionPath` ("This code only works in Convex
 * runtime"): that property is normally stamped on by the Convex backend's
 * module system when it evaluates a definition bundle. To evaluate
 * `convex.config.ts` in plain Node, this plugin intercepts every non-entry
 * import of a `convex.config` module (mirroring the Convex CLI's own
 * `componentPlugin`) and swaps in a virtual wrapper that re-exports the real
 * definition with `componentDefinitionPath` and `defaultName` filled in—the
 * exact shape of Convex's `ImportedComponentDefinition`.
 *
 * @internal
 */
export const componentConfigPlugin = (path: Path.Path): esbuild.Plugin => ({
  name: "confect:component-config",
  setup(build) {
    build.onResolve({ filter: /convex\.config/ }, (args) => {
      // The app's own `convex.config.ts` is the entry point; only imports of
      // *component* definitions get wrapped.
      if (args.kind === "entry-point") {
        return undefined;
      }

      // Claim a wrapper's import of the real definition into the file
      // namespace: bundled, the definition's own nested `convex.config`
      // imports re-enter this plugin and get stamped; externalized, an npm
      // definition would be evaluated natively by Node, where its top-level
      // `component.use(...)` of unstamped nested definitions throws.
      if (args.namespace === COMPONENT_CONFIG_NAMESPACE) {
        return { path: args.path };
      }
      if (args.namespace !== "file" && args.namespace !== "") {
        return undefined;
      }

      const importer =
        args.importer !== "" ? args.importer : path.join(args.resolveDir, "_");

      // Component definitions are conventionally imported extensionless
      // (`.../convex.config`), which npm `exports` maps resolve but plain
      // file resolution may not—probe the same candidates Convex does.
      const extension = path.extname(args.path);
      const candidates = [
        args.path,
        ...(extension === ".js"
          ? [String.slice(0, -".js".length)(args.path) + ".ts"]
          : []),
        ...(extension !== ".js" && extension !== ".ts"
          ? [args.path + ".js", args.path + ".ts"]
          : []),
      ];

      return pipe(
        candidates,
        Array.map((candidate) => Bundler.resolveModule(candidate, importer)),
        Option.firstSomeOf,
        Option.match({
          onNone: () => undefined,
          onSome: (resolved) => ({
            path: resolved,
            namespace: COMPONENT_CONFIG_NAMESPACE,
            pluginData: { specifier: args.path },
          }),
        }),
      );
    });

    build.onLoad(
      { filter: /.*/, namespace: COMPONENT_CONFIG_NAMESPACE },
      (args) =>
        Effect.gen(function* () {
          const { specifier } = yield* Schema.decodeUnknownEffect(
            ComponentConfigPluginData,
          )(args.pluginData);
          // The injected path is the definition's *directory*, matching the
          // Convex runtime's convention—so even if a future convex version
          // stops reading `defaultName`, `app.use`'s last-resort fallback
          // (`componentDefinitionPath.split("/").pop()`) still yields the
          // conventional component name rather than `convex.config`. Convex's
          // codegen doesn't trust relative specifiers as identifiers (the
          // importer's location is lost after bundling), so those are recorded
          // as the resolved absolute directory; bare specifiers keep their
          // package prefix so the generated type import stays a package
          // specifier.
          const isBareSpecifier =
            !String.startsWith(".")(specifier) && !path.isAbsolute(specifier);
          const componentDefinitionPath = isBareSpecifier
            ? String.replace(CONVEX_CONFIG_SUFFIX, "")(specifier)
            : path.dirname(args.path);
          const JsonString = Schema.fromJsonString(Schema.String);
          const modulePath = yield* Schema.encodeEffect(JsonString)(args.path);
          const definitionPath = yield* Schema.encodeEffect(JsonString)(
            componentDefinitionPath,
          );

          // The real module is imported (not inlined) so any nested
          // `convex.config` imports resolve from the definition's own file
          // rather than from this virtual wrapper. `defaultName` comes from
          // `defineComponent(name)`'s `_name`, keeping `app.use`'s name
          // resolution identical to the Convex runtime's.
          return {
            loader: "js",
            resolveDir: path.dirname(args.path),
            contents: Array.join(
              [
                `import real from ${modulePath};`,
                `export default { ...real, componentDefinitionPath: ${definitionPath}, defaultName: real._name };`,
              ],
              "\n",
            ),
          } satisfies esbuild.OnLoadResult;
        }).pipe(Effect.runPromise),
    );
  },
});

/**
 * The subset of `app.export()` (Convex's `AppDefinitionAnalysis`) that the
 * registry needs: each installed component's mount name and the
 * `componentDefinitionPath` injected by {@link componentConfigPlugin}.
 */
const AppDefinitionAnalysis = Schema.Struct({
  childComponents: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
    }),
  ),
});

const ComponentConfigPluginData = Schema.Struct({ specifier: Schema.String });

interface Definition {
  readonly _isRoot: boolean;
  // oxlint-disable-next-line quality/no-unknown-returns -- A project's convex.config.ts is loaded from disk; only decoding its export can establish which components the CLI should generate.
  export(): unknown;
}

const isDefinition = (app: unknown): app is Definition =>
  typeof app === "object" &&
  app !== null &&
  "_isRoot" in app &&
  typeof app._isRoot === "boolean" &&
  "export" in app &&
  typeof app.export === "function";

const byName = Order.mapInput(
  Order.String,
  (component: InstalledComponent) => component.name,
);

/**
 * Convex component names must be alphanumeric plus underscores (see
 * `defineComponent`'s docs). Beyond rejecting genuinely invalid names, this is
 * a drift tripwire: if a future convex version stopped resolving names the way
 * we rely on (e.g. `defaultName` disappearing), the fallback name would be a
 * path segment like `convex.config`—caught here as a clear error instead of
 * silently emitting a broken registry.
 */
const VALID_COMPONENT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Bundle and evaluate `convex/convex.config.ts` and list the components
 * installed on the app, in mount-name order. `displayPath` is used in error
 * messages (mirroring how impl/spec bundling reports relative paths).
 */
export const discoverDefinition = Effect.fn(
  "ConvexConfig.discoverInstalledComponents",
)(function* (
  convexConfigPath: string,
  displayPath: string,
  component: boolean,
): Effect.fn.Return<
  { name: string | undefined; components: ReadonlyArray<InstalledComponent> },
  BuildError | InvalidConvexConfigError,
  Path.Path | FileSystem.FileSystem
> {
  const path = yield* Path.Path;

  const { module } = yield* Bundler.bundle(convexConfigPath, {
    plugins: [componentConfigPlugin(path)],
  }).pipe(Effect.mapError((error) => fromBundlerError(displayPath, error)));

  const app = Predicate.hasProperty(module, "default")
    ? module.default
    : undefined;

  if (!isDefinition(app) || app._isRoot === component) {
    return yield* InvalidConvexConfigError.make({
      configPath: displayPath,
      reason: component
        ? "--component-dir requires a default export created by `defineComponent()`."
        : "it must default-export the app definition created by `defineApp()`. Use --component-dir to target a component.",
    });
  }
  const definitionName =
    component && Predicate.hasProperty(app, "_name") ? app._name : undefined;
  if (
    component &&
    (typeof definitionName !== "string" ||
      !VALID_COMPONENT_NAME.test(definitionName))
  ) {
    return yield* InvalidConvexConfigError.make({
      configPath: displayPath,
      reason:
        "`defineComponent()` requires an alphanumeric name with optional underscores.",
    });
  }
  const kind = component ? "component" : "app";

  const decodeAnalysis = yield* Effect.try({
    try: () => Schema.decodeUnknownEffect(AppDefinitionAnalysis)(app.export()),
    catch: (cause) =>
      InvalidConvexConfigError.make({
        configPath: displayPath,
        reason: `exporting the ${kind} definition threw: ${globalThis.String(cause)}.`,
      }),
  });

  const decoded = yield* decodeAnalysis.pipe(
    Effect.mapError((cause) =>
      InvalidConvexConfigError.make({
        configPath: displayPath,
        reason: `the ${kind} definition's installed components could not be read: ${cause.message}.`,
      }),
    ),
  );

  const components = pipe(
    decoded.childComponents,
    Array.map(
      ({ name, path: componentDefinitionPath }): InstalledComponent => ({
        name,
        componentDefinitionPath,
      }),
    ),
    Array.sort(byName),
  );

  const invalidNames = pipe(
    components,
    Array.map(({ name }) => name),
    Array.filter((name) =>
      Option.isNone(String.match(VALID_COMPONENT_NAME)(name)),
    ),
  );
  if (Array.isArrayNonEmpty(invalidNames)) {
    return yield* InvalidConvexConfigError.make({
      configPath: displayPath,
      reason: `component names must be alphanumeric plus underscores, but got: ${pipe(
        invalidNames,
        Array.map((name) => `"${name}"`),
        Array.join(", "),
      )}. Pass a valid \`name\` to \`app.use\`.`,
    });
  }

  const duplicateNames = pipe(
    components,
    Array.groupBy(({ name }) => name),
    Record.toEntries,
    Array.filter(([, group]) => group.length > 1),
    Array.map(([name]) => name),
  );
  if (Array.isArrayNonEmpty(duplicateNames)) {
    return yield* InvalidConvexConfigError.make({
      configPath: displayPath,
      reason: `multiple components are installed under the same name (${Array.join(duplicateNames, ", ")}); pass a unique \`name\` to \`app.use\` for each.`,
    });
  }

  return {
    name: typeof definitionName === "string" ? definitionName : undefined,
    components,
  };
});

export const discoverInstalledComponents = (
  configPath: string,
  displayPath: string,
) =>
  discoverDefinition(configPath, displayPath, false).pipe(
    Effect.map(({ components }) => components),
  );

/**
 * The module specifier the generated registry's `ComponentApi` type import
 * should use for a component, following Convex's own codegen convention:
 * `<definition directory>/_generated/component.js`. Bare (npm) definition
 * directories are used verbatim; locally-defined components (recorded as
 * absolute directories) become a relative path from `confect/_generated`.
 *
 * @internal
 */
export const typeImportPath = (
  path: Path.Path,
  componentDefinitionPath: string,
  confectGeneratedDirectory: string,
): string => {
  if (!path.isAbsolute(componentDefinitionPath)) {
    return componentDefinitionPath;
  }
  const relative = toPosixPath(
    path,
    path.relative(confectGeneratedDirectory, componentDefinitionPath),
  );
  return String.startsWith(".")(relative) ? relative : `./${relative}`;
};
