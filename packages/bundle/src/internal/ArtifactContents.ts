import * as BundleFile from "./BundleFile";
import * as Source from "@confect/compiler/Source";
import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as Array from "effect/Array";
import * as Equivalence from "effect/Equivalence";
import * as Data from "effect/Data";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ProjectBundle from "../ProjectBundle";
import * as DefinitionGraph from "./DefinitionGraph";
import * as DeploymentOptions from "./DeploymentOptions";
import * as ExternalPackage from "./ExternalPackage";
import * as SourceMap from "./SourceMap";

const isRelativePath = Schema.is(DeploymentOptions.RelativePath);
const isRelativeFilePath = Schema.is(DeploymentOptions.RelativeFilePath);

const File = Schema.Struct({
  path: DeploymentOptions.RelativePath.pipe(
    Schema.brand("@confect/bundle/ModulePath"),
  ),
  source: Source.SourceText.check(Schema.isNonEmpty()),
  sourceMap: BundleFile.SourceMapText.check(Schema.isNonEmpty()),
});
const Imports = {
  staticImports: Schema.Array(File.fields.path),
  dynamicImports: Schema.Array(File.fields.path),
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
    externalPackages: Schema.Array(ExternalPackage.Name),
  }),
]);
const Definition = Schema.Struct({
  ...File.fields,
  path: Schema.Literal("convex.config.js").pipe(
    Schema.brand("@confect/bundle/ModulePath"),
  ),
  dependencies: Schema.Array(
    DefinitionGraph.DefinitionPath.check(Schema.isNonEmpty()),
  ),
  mounts: Schema.Array(
    Schema.Struct({
      name: Source.MountName.check(
        Schema.isPattern(/^(?!_+$)[A-Za-z_][A-Za-z0-9_]{0,63}$/u),
      ),
      definitionPath: DefinitionGraph.DefinitionPath.check(Schema.isNonEmpty()),
    }),
  ),
});
const Component = Schema.Struct({
  definitionPath: DefinitionGraph.DefinitionPath.check(Schema.isNonEmpty()),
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

const orderedPaths = <Path extends string>(paths: ReadonlyArray<Path>) =>
  Array.sort(Array.dedupe(paths), String.Order);
const portableFile = ({ path, source, sourceMap }: typeof File.Type) => ({
  path,
  source: withoutSourceLabels(source, analyze({ path, source, sourceMap })),
  sourceMap: Option.getOrUndefined(SourceMap.portable(path, sourceMap)),
});
const chunkFile = (path: BundleFile.ModulePath) =>
  Array.lastNonEmpty(String.split(path, "/"));

const importedPackageNames = (
  pins: ReadonlyArray<typeof ExternalPackage.Pin.Type>,
) => Array.flatMap(pins, (pin) => (pin.imported ? [pin.name] : []));

const portableModules = (
  modules: ReadonlyArray<ProjectBundle.Module>,
  imported: ReadonlyArray<typeof ExternalPackage.Name.Type>,
) => {
  const byPath = Record.fromIterableBy(modules, (module) => module.path);
  const paths = modulePaths(byPath);
  const chunks = Record.fromEntries(
    Array.map(
      Array.filter(paths, (path) => byPath[path].role === "chunk"),
      (path, index) =>
        [
          path,
          BundleFile.ModulePath.make(
            String.replace(
              path,
              /[A-Z0-9]{8}\.js$/u,
              `${String.padStart(globalThis.String(index), 8, "0")}.js`,
            ),
          ),
        ] as const,
    ),
  );
  const renamed = (path: BundleFile.ModulePath) => chunks[path] ?? path;
  const portableSource = (module: ProjectBundle.Module) => {
    const { path, source } = module;
    const mapped =
      module.role === "chunk"
        ? String.replace(
            source,
            /\/\/# sourceMappingURL=[A-Z0-9]{8}\.js\.map\n$/u,
            `//# sourceMappingURL=${chunkFile(renamed(path))}.map\n`,
          )
        : source;
    const analyzed = analyze(module);
    if (Result.isFailure(analyzed)) {
      return mapped;
    }
    const rewritten = Array.reduce(
      analyzed.success.imports,
      mapped,
      (text, edge) => {
        if (
          ConfectApp.isImportError(edge) ||
          !/^\.\.?\//u.test(edge.moduleSpecifier)
        ) {
          return text;
        }
        const target = importedPath(path, edge.moduleSpecifier);
        if (target === undefined || !Record.has(chunks, target)) {
          return text;
        }
        const replacement = chunkFile(chunks[target]);
        const end = edge.end - 1;
        return (
          String.slice(text, 0, end - replacement.length) +
          replacement +
          String.slice(text, end)
        );
      },
    );
    return withoutSourceLabels(rewritten, analyzed);
  };
  return Array.sort(
    Array.map(paths, (path) => {
      const module = byPath[path];
      return {
        sourceMap: Option.getOrUndefined(
          SourceMap.portable(path, module.sourceMap),
        ),
        path: renamed(path),
        source: portableSource(module),
        runtime: module.runtime,
        role: module.role,
        staticImports: orderedPaths(Array.map(module.staticImports, renamed)),
        dynamicImports: orderedPaths(Array.map(module.dynamicImports, renamed)),
        ...(module.runtime === "Node"
          ? {
              externalPackages: orderedPaths(
                Array.flatMap(module.externalImports, (specifier) => {
                  const name = ExternalPackage.packageName(specifier);
                  return name !== undefined &&
                    !ExternalPackage.isBuiltin(specifier) &&
                    Array.contains(imported, name)
                    ? [name]
                    : [];
                }),
              ),
            }
          : null),
      };
    }),
    Order.mapInput(
      String.Order,
      (module: { readonly path: string }) => module.path,
    ),
  );
};
const portableRoot = (
  { definition, modules }: ProjectBundle.Root,
  imported: ReadonlyArray<typeof ExternalPackage.Name.Type>,
) => ({
  definition: {
    ...portableFile(definition),
    dependencies: definition.dependencies,
    mounts: definition.mounts,
  },
  modules: portableModules(modules, imported),
});

/**
 * @internal
 */
export const fromProjectBundle = (
  projectBundle: ProjectBundle.ProjectBundle,
) => ({
  version: Contents.fields.version.literal,
  options: projectBundle.options,
  ...portableRoot(
    projectBundle.root,
    importedPackageNames(projectBundle.options.externalPackages),
  ),
  components: Array.map(projectBundle.components, (component) => ({
    definitionPath: component.definitionPath,
    ...portableRoot(component, []),
  })),
});

const isOrdered = (paths: ReadonlyArray<string>) =>
  Array.every(paths, (path, index) => index === 0 || paths[index - 1] < path);
const equivalentPaths = Equivalence.Array(Equivalence.String);
const samePaths = <Path extends string>(
  expected: ReadonlyArray<Path>,
  actual: ReadonlyArray<NoInfer<Path>>,
) => equivalentPaths(expected, orderedPaths(actual));

const validDefinitionPath = (path: DefinitionGraph.DefinitionPath) => {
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
          /^(?:%40[a-zA-Z0-9._-]+%2F)?[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._-]+(?:%2B[a-zA-Z0-9.-]+)?)?$/u.test(
            segment,
          ) && isRelativePath(name)
        );
      }
      return (
        isRelativeFilePath(name) &&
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
  SourceMap.isValid(sourceMap) &&
  String.endsWith(
    source,
    `//# sourceMappingURL=${Array.lastNonEmpty(String.split(path, "/"))}.map\n`,
  );

const analyze = ({ source, path }: typeof File.Type) =>
  Result.try(() =>
    ConfectApp.analyzeSourceText(source, path, true, true, "JavaScript"),
  );

// Convex misreports stack frames when esbuild collapses lines. Keep the
// newlines, but strip checkout-specific path labels so the digest stays portable.
// esbuild puts labels before code and legal notices after it, even when a
// package scope in the label looks like a license marker.
const withoutSourceLabels = (
  source: string,
  analysis: ReturnType<typeof analyze>,
) => {
  if (Result.isFailure(analysis)) {
    return source;
  }
  const sourceLabels = Array.filter(
    analysis.success.nonTrailingLineComments,
    ({ value }) => String.startsWith(value, " "),
  );
  return (
    Array.join(
      Array.map(sourceLabels, ({ start }, index) =>
        String.slice(source, sourceLabels[index - 1]?.end ?? 0, start),
      ),
      "",
    ) + String.slice(source, sourceLabels.at(-1)?.end ?? 0)
  );
};

const validDefinition = (
  definition: typeof Definition.Type,
  children: HashSet.HashSet<DefinitionGraph.DefinitionPath>,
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

const importedPath = (
  path: BundleFile.ModulePath,
  specifier: Source.ModuleSpecifier,
) => {
  const directories = Array.initNonEmpty(String.split(path, "/"));
  const segments = String.split(specifier, "/");
  const parents = Array.takeWhile(
    segments,
    (segment) => segment === "..",
  ).length;
  if (parents > directories.length) {
    return undefined;
  }
  return BundleFile.ModulePath.make(
    Array.join(
      [
        ...Array.dropRight(directories, parents),
        ...Array.drop(segments, parents === 0 ? 1 : parents),
      ],
      "/",
    ),
  );
};

type ModuleImport = Data.TaggedEnum<{
  Bundled: {
    readonly path: BundleFile.ModulePath;
    readonly kind: "Static" | "Dynamic";
  };
  External: { readonly name: typeof ExternalPackage.Name.Type };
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
  modules: Readonly<Record<BundleFile.ModulePath, typeof Module.Type>>,
): Option.Option<ReadonlyArray<typeof ExternalPackage.Name.Type>> => {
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

const reachablePaths = <Path extends string>(
  roots: ReadonlyArray<Path>,
  dependencies: Readonly<Record<Path, ReadonlyArray<Path>>>,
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
        paths,
        {
          paths: next,
          visited: HashSet.union(visited, HashSet.fromIterable(next)),
        },
      ] as const);
    },
  );
  return Array.flatten(levels);
};

const modulePaths = (
  byPath: Readonly<
    Record<
      BundleFile.ModulePath,
      Pick<
        ProjectBundle.Module,
        "path" | "role" | "staticImports" | "dynamicImports"
      >
    >
  >,
) =>
  reachablePaths(
    orderedPaths(
      Array.flatMap(Record.values(byPath), (module) =>
        module.role === "chunk" ? [] : [module.path],
      ),
    ),
    Record.map(byPath, (module) => [
      ...module.staticImports,
      ...module.dynamicImports,
    ]),
  );

const validModules = (
  modules: ReadonlyArray<typeof Module.Type>,
  packages: ReadonlyArray<typeof ExternalPackage.Name.Type>,
) => {
  const byPath = Record.fromIterableBy(modules, (module) => module.path);
  const paths = Array.map(modules, (module) => module.path);
  return (
    isOrdered(paths) &&
    HashSet.size(HashSet.fromIterable(Array.map(paths, String.toLowerCase))) ===
      paths.length &&
    Array.every(modules, (module) =>
      Option.exists(
        externalNames(module, byPath),
        (names) =>
          module.runtime !== "Node" ||
          (isOrdered(module.externalPackages) &&
            Array.every(names, (name) =>
              Array.contains(module.externalPackages, name),
            ) &&
            Array.every(module.externalPackages, (name) =>
              Array.contains(packages, name),
            )),
      ),
    ) &&
    modulePaths(byPath).length === modules.length
  );
};

/**
 * @internal
 */
export const validate = (contents: typeof Contents.Type) => {
  const { options, components, modules, definition } = contents;
  const packages = Array.map(options.externalPackages, ({ name }) => name);
  const imported = importedPackageNames(options.externalPackages);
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
    reachablePaths(imported, dependenciesByName).length !== packages.length ||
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
    reachablePaths(definition.dependencies, dependencies).length !==
      components.length ||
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
