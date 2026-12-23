import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Bundle from "../Bundle";
import * as DefinitionGraph from "./DefinitionGraph";
import * as DeploymentOptions from "./DeploymentOptions";
import * as ExternalPackage from "./ExternalPackage";

const SourceMap = Schema.Struct({
  version: Schema.Literal(3),
  sources: Schema.Array(Schema.NonEmptyString),
  mappings: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9+/;,]*$/u)),
  names: Schema.Array(Schema.String),
});
const EncodedSourceMap = Schema.fromJsonString(SourceMap);

const isRelativePath = Schema.is(DeploymentOptions.RelativePath);
const portableSourceName = Match.type<string>().pipe(
  Match.when("isolate:async_hooks", () => "virtual/isolate/async_hooks"),
  Match.when(
    `${DefinitionGraph.environmentSpecifier}:${DefinitionGraph.environmentSpecifier}`,
    () => "virtual/definition-environment",
  ),
  Match.orElse((source) => String.replace(source, /^(?:\.\.\/)+/u, "")),
);
const portableMap = (sourceMap: string) =>
  Option.flatMap(
    Schema.decodeOption(EncodedSourceMap, { onExcessProperty: "error" })(
      sourceMap,
    ),
    (map) =>
      Schema.encodeOption(EncodedSourceMap)({
        ...map,
        sources: Array.map(map.sources, portableSourceName),
      }),
  );

const File = Schema.Struct({
  path: DeploymentOptions.RelativePath,
  source: Schema.NonEmptyString,
  sourceMap: Schema.NonEmptyString,
});
const Imports = {
  staticImports: Schema.Array(DeploymentOptions.RelativePath),
  dynamicImports: Schema.Array(DeploymentOptions.RelativePath),
};
const ChildRole = Schema.Literals([
  "schema",
  "http",
  "crons",
  "functions",
  "chunk",
]);
const ChildModule = Schema.Struct({
  ...File.fields,
  runtime: Schema.Literal("Convex"),
  role: ChildRole,
  ...Imports,
});
const Module = Schema.Union([
  Schema.Struct({
    ...File.fields,
    runtime: ChildModule.fields.runtime,
    role: Schema.Literals([...ChildRole.literals, "auth"]),
    ...Imports,
  }),
  Schema.Struct({
    ...File.fields,
    runtime: Schema.Literal("Node"),
    role: Schema.Literals(["functions", "chunk"]),
    ...Imports,
  }),
]);
const Definition = Schema.Struct({
  ...File.fields,
  path: Schema.Literal("convex.config.js"),
  dependencies: Schema.Array(Schema.NonEmptyString),
  mounts: Schema.Array(
    Schema.Struct({
      name: Schema.String.check(
        Schema.isPattern(/^(?!_+$)[A-Za-z_][A-Za-z0-9_]{0,63}$/u),
      ),
      definitionPath: Schema.NonEmptyString,
    }),
  ),
});
const Component = Schema.Struct({
  definitionPath: Schema.NonEmptyString,
  definition: Definition,
  modules: Schema.Array(ChildModule),
});

/**
 * @internal
 */
export const Contents = Schema.Struct({
  version: Schema.Literal(1),
  options: DeploymentOptions.DeploymentOptions,
  definition: Definition,
  modules: Schema.Array(Module),
  components: Schema.Array(Component),
});

const orderedPaths = (paths: ReadonlyArray<string>) =>
  Array.sort(Array.dedupe(paths), String.Order);
const portableFile = ({ path, source, sourceMap }: typeof File.Type) => ({
  path,
  source,
  sourceMap: Option.getOrUndefined(portableMap(sourceMap)),
});
const portableRoot = ({
  definition,
  modules,
}: Pick<Bundle.ProjectBundle, "definition" | "modules">) => ({
  definition: {
    ...portableFile(definition),
    dependencies: definition.dependencies,
    mounts: definition.mounts,
  },
  modules: Array.map(
    Array.sort(
      modules,
      Order.mapInput(String.Order, (module: Bundle.Module) => module.path),
    ),
    (module) => ({
      ...portableFile(module),
      runtime: module.runtime,
      role: module.role,
      staticImports: orderedPaths(module.staticImports),
      dynamicImports: orderedPaths(module.dynamicImports),
    }),
  ),
});

/**
 * @internal
 */
export const fromProjectBundle = (projectBundle: Bundle.ProjectBundle) => ({
  version: Contents.fields.version.literal,
  options: projectBundle.options,
  ...portableRoot(projectBundle),
  components: Array.map(projectBundle.components, (component) => ({
    definitionPath: component.definitionPath,
    ...portableRoot(component),
  })),
});

const isOrdered = (paths: ReadonlyArray<string>) =>
  Array.every(paths, (path, index) => index === 0 || paths[index - 1] < path);
const samePaths = (
  expected: ReadonlyArray<string>,
  actual: ReadonlyArray<string>,
) => {
  const sorted = orderedPaths(actual);
  return (
    expected.length === sorted.length &&
    Array.every(expected, (path, index) => path === sorted[index])
  );
};

const validDefinitionPath = (path: string) => {
  const [origin, ...segments] = String.split(path, "/");
  return (
    (origin === "local" || (origin === "npm" && segments.length > 0)) &&
    Array.every(segments, (segment, index) => {
      const decoded = Result.try(() => decodeURIComponent(segment));
      if (Result.isFailure(decoded)) {
        return false;
      }
      const name = decoded.success;
      if (origin === "npm" && index === 0) {
        return (
          /^(?:%40[a-zA-Z0-9._-]+%2F)?[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.+_-]+)?$/u.test(
            segment,
          ) && isRelativePath(name)
        );
      }
      return (
        isRelativePath(name) &&
        !String.includes(name, "/") &&
        Result.getOrElse(
          Result.try(() => encodeURIComponent(name)),
          () => "",
        ) === segment
      );
    })
  );
};

const validFile = ({ path, source, sourceMap }: typeof File.Type) =>
  Option.exists(
    Schema.decodeOption(EncodedSourceMap, { onExcessProperty: "error" })(
      sourceMap,
    ),
    (map) =>
      Array.every(map.sources, isRelativePath) &&
      Option.contains(Schema.encodeOption(EncodedSourceMap)(map), sourceMap),
  ) &&
  String.endsWith(
    source,
    `//# sourceMappingURL=${Array.lastNonEmpty(String.split(path, "/"))}.map\n`,
  );

const analyze = ({ source, path }: typeof File.Type) =>
  Result.try(() => ConfectApp.analyzeSourceText(source, path, true, true));

const validDefinition = (
  definition: typeof Definition.Type,
  children: HashSet.HashSet<string>,
) => {
  const { dependencies, mounts } = definition;
  if (
    !validFile(definition) ||
    !isOrdered(dependencies) ||
    !Array.every(dependencies, (path) => HashSet.has(children, path)) ||
    HashSet.size(
      HashSet.fromIterable(Array.map(mounts, (mount) => mount.name)),
    ) !== mounts.length ||
    !Array.every(mounts, (mount) =>
      Array.contains(dependencies, mount.definitionPath),
    )
  ) {
    return false;
  }
  const analyzed = analyze(definition);
  if (Result.isFailure(analyzed)) {
    return false;
  }
  const { imports, usesNode, hasDefaultExport } = analyzed.success;
  return (
    !usesNode &&
    hasDefaultExport &&
    Array.every(imports, (edge) => edge._tag === "Static") &&
    samePaths(
      orderedPaths(
        Array.map(dependencies, DefinitionGraph.dependencySpecifier),
      ),
      Array.flatMap(imports, (edge) =>
        edge._tag === "Static" ? [edge.moduleSpecifier] : [],
      ),
    )
  );
};

const validIdentity = ({ role, path, runtime }: typeof Module.Type) =>
  Match.value(role).pipe(
    Match.when("auth", () => path === "auth.config.js"),
    Match.whenOr("http", "crons", "schema", () => path === `${role}.js`),
    Match.when("chunk", () =>
      runtime === "Node"
        ? /^_deps\/node\/[A-Z0-9]+\.js$/u.test(path)
        : /^_deps\/[A-Z0-9]+\.js$/u.test(path),
    ),
    Match.when(
      "functions",
      () =>
        /^[^\s]+\.js$/u.test(path) &&
        !/^(?:(?:convex\.config|auth\.config|http|crons|schema)\.js$|(?:_deps|_system|_generated|actions\/_deps)(?:[/.]|$))/iu.test(
          path,
        ) &&
        (runtime === "Node" || !String.startsWith(path, "actions/")),
    ),
    Match.exhaustive,
  );

const importedPath = (path: string, specifier: string) => {
  const directories = Array.initNonEmpty(String.split(path, "/"));
  const segments = String.split(specifier, "/");
  const parents = Array.takeWhile(
    segments,
    (segment) => segment === "..",
  ).length;
  if (parents > directories.length) {
    return undefined;
  }
  return Array.join(
    [
      ...Array.dropRight(directories, parents),
      ...Array.drop(segments, parents === 0 ? 1 : parents),
    ],
    "/",
  );
};

type ModuleImport = Data.TaggedEnum<{
  Bundled: { readonly path: string; readonly kind: "Static" | "Dynamic" };
  External: { readonly name: string };
  Builtin: Record<never, never>;
}>;
const ModuleImport = Data.taggedEnum<ModuleImport>();

const validPackageSpecifier = (specifier: string) => {
  const path = String.replace(specifier, /[?#].*$/su, "");
  return Array.every(
    String.split(String.replace(path, /\/$/u, ""), "/"),
    (segment) =>
      Result.match(
        Result.try(() => decodeURIComponent(segment)),
        {
          onFailure: () => false,
          onSuccess: (decoded) =>
            isRelativePath(decoded) && !String.includes(decoded, "/"),
        },
      ),
  );
};

const externalNames = (
  module: typeof Module.Type,
  modules: Readonly<Record<string, typeof Module.Type>>,
): Option.Option<ReadonlyArray<string>> => {
  if (!validIdentity(module) || !validFile(module)) {
    return Option.none();
  }
  const analyzed = analyze(module);
  if (Result.isFailure(analyzed)) {
    return Option.none();
  }
  const { imports, usesNode, hasDefaultExport } = analyzed.success;
  const { runtime, role, path } = module;
  if (
    (usesNode && runtime !== "Node") ||
    (!usesNode && runtime === "Node" && role === "functions") ||
    (role !== "functions" && role !== "chunk" && !hasDefaultExport) ||
    ((role === "schema" || role === "auth") && imports.length > 0)
  ) {
    return Option.none();
  }
  const edges = Array.flatMap(imports, (edge): ReadonlyArray<ModuleImport> => {
    if (ConfectApp.isImportError(edge) || edge._tag === "Require") {
      return [];
    }
    const specifier = edge.moduleSpecifier;
    if (!/^\.\.?\//u.test(specifier)) {
      if (runtime !== "Node") {
        return [];
      }
      if (ExternalPackage.isBuiltin(specifier)) {
        return [ModuleImport.Builtin()];
      }
      if (!validPackageSpecifier(specifier)) {
        return [];
      }
      const name = ExternalPackage.packageName(specifier);
      return name === undefined ? [] : [ModuleImport.External({ name })];
    }
    const target = importedPath(path, specifier);
    return target !== undefined &&
      Record.has(modules, target) &&
      modules[target].runtime === runtime &&
      modules[target].role !== "schema" &&
      modules[target].role !== "auth"
      ? [ModuleImport.Bundled({ path: target, kind: edge._tag })]
      : [];
  });
  const paths = (kind: "Dynamic" | "Static") =>
    Array.flatMap(edges, (edge) =>
      edge._tag === "Bundled" && edge.kind === kind ? [edge.path] : [],
    );
  if (
    imports.length !== edges.length ||
    !samePaths(module.staticImports, paths("Static")) ||
    !samePaths(module.dynamicImports, paths("Dynamic"))
  ) {
    return Option.none();
  }
  return Option.some(
    Array.flatMap(edges, (edge) =>
      edge._tag === "External" ? [edge.name] : [],
    ),
  );
};

const reachable = (
  roots: ReadonlyArray<string>,
  dependencies: Readonly<Record<string, ReadonlyArray<string>>>,
) => {
  const levels = Array.unfold(
    { paths: roots, visited: HashSet.fromIterable(roots) },
    ({ paths, visited }) => {
      if (paths.length === 0) {
        return Option.none();
      }
      const next = Array.dedupe(
        Array.filter(
          Array.flatMap(paths, (path) => dependencies[path]),
          (path) => !HashSet.has(visited, path),
        ),
      );
      return Option.some([
        paths.length,
        {
          paths: next,
          visited: HashSet.union(visited, HashSet.fromIterable(next)),
        },
      ] as const);
    },
  );
  return Number.sumAll(levels) === Record.size(dependencies);
};

const validModules = (
  modules: ReadonlyArray<typeof Module.Type>,
  packages: ReadonlyArray<string>,
) => {
  const byPath = Record.fromIterableBy(modules, (module) => module.path);
  const paths = Array.map(modules, (module) => module.path);
  return (
    isOrdered(paths) &&
    HashSet.size(HashSet.fromIterable(Array.map(paths, String.toLowerCase))) ===
      paths.length &&
    Option.exists(
      Option.all(Array.map(modules, (module) => externalNames(module, byPath))),
      (names) =>
        Array.every(Array.flatten(names), (name) =>
          Array.contains(packages, name),
        ),
    ) &&
    reachable(
      Array.flatMap(modules, (module) =>
        module.role === "chunk" ? [] : [module.path],
      ),
      Record.map(byPath, (module) => [
        ...module.staticImports,
        ...module.dynamicImports,
      ]),
    )
  );
};

/**
 * @internal
 */
export const validate = (contents: typeof Contents.Type) => {
  const { options, components, modules, definition } = contents;
  const packages = Array.map(options.externalPackages, ({ name }) => name);
  const imported = Array.flatMap(options.externalPackages, (pin) =>
    pin.imported ? [pin.name] : [],
  );
  const dependenciesByName = Record.fromEntries(
    Array.map(
      options.externalPackages,
      (pin) => [pin.name, pin.dependencies] as const,
    ),
  );
  if (
    !isOrdered(packages) ||
    !Array.every(
      options.externalPackages,
      (pin) =>
        isOrdered(pin.dependencies) &&
        Array.every(pin.dependencies, (name) =>
          Record.has(dependenciesByName, name),
        ),
    ) ||
    !reachable(imported, dependenciesByName) ||
    (packages.length > 0 &&
      !Array.some(modules, (module) => module.runtime === "Node"))
  ) {
    return "options" as const;
  }
  if (
    !Array.some(modules, (module) => module.role === "schema") ||
    !validModules(modules, imported)
  ) {
    return "modules" as const;
  }
  const paths = Array.map(components, (component) => component.definitionPath);
  const children = HashSet.fromIterable(paths);
  if (
    !isOrdered(paths) ||
    !Array.every(paths, validDefinitionPath) ||
    !validDefinition(definition, children) ||
    !Array.every(
      components,
      (child) =>
        validDefinition(child.definition, children) &&
        validModules(child.modules, []),
    )
  ) {
    return "components" as const;
  }
  const dependencies = Record.fromEntries(
    Array.map(
      components,
      (child) => [child.definitionPath, child.definition.dependencies] as const,
    ),
  );
  if (
    !reachable(definition.dependencies, dependencies) ||
    Result.isFailure(
      Result.try(() => DefinitionGraph.checkCycles(dependencies)).pipe(
        Result.flatMap((result) => result),
      ),
    )
  ) {
    return "components" as const;
  }
  return undefined;
};
