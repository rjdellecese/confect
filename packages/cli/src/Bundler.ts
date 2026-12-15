import { createRequire, isBuiltin } from "node:module";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { resolveModulePath } from "exsolve";
import { identity, pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Cache from "effect/Cache";
import * as Chunk from "effect/Chunk";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Iterable from "effect/Iterable";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as String from "effect/String";
import * as esbuild from "esbuild";
import { BundlerError } from "./BuildError";
import { logCoalescedBuildWarnings } from "./log";
import * as PackageSelfReference from "./PackageSelfReference";
import * as TypeScriptConfig from "./TypeScriptConfig";

export interface Bundled {
  readonly module: unknown;
  readonly metafile: esbuild.Metafile;
}

/**
 * Esbuild stores the metafile's input keys (and each input's `imports[].path`)
 * relative to the build's `absWorkingDir`. Callers reach for the metafile with
 * absolute paths (e.g. {@link directlyImports}), so we normalize every
 * key/import path to absolute up front. That way the lookup logic stays
 * oblivious to whatever cwd was used during bundling.
 *
 * `original` (the specifier as written, before resolution) is filled in from
 * `path` when esbuild omits it—esbuild only sets it when it differs from the
 * resolved path, which is exactly the externalized-bare-specifier case that
 * absolutizing `path` would otherwise mangle into `<cwd>/@confect/server`.
 * {@link importersOfPackage} relies on `original` always being the raw
 * specifier.
 */
const absolutizeMetafile = (
  path: Path.Path,
  metafile: esbuild.Metafile,
  cwd: string,
  inputPaths: ReadonlyMap<string, string>,
): esbuild.Metafile => {
  const absolutize = (p: string) => path.resolve(cwd, p);
  const inputPath = (p: string) =>
    inputPaths.get(absolutize(p)) ?? absolutize(p);
  const inputs = Record.mapEntries(metafile.inputs, (value, key) => [
    inputPath(key),
    {
      ...value,
      imports: Array.map(value.imports, (i) => ({
        ...i,
        path: inputPath(i.path),
        original: i.original ?? i.path,
      })),
    },
  ]);
  const outputs = Record.mapEntries(metafile.outputs, (value, key) => {
    const output = {
      ...value,
      inputs: Record.mapKeys(value.inputs, inputPath),
      imports: Array.map(value.imports, (imported) =>
        imported.external === true
          ? imported
          : { ...imported, path: absolutize(imported.path) },
      ),
    };
    if (value.entryPoint !== undefined && value.entryPoint !== "") {
      output.entryPoint = inputPath(value.entryPoint);
    }
    return [absolutize(key), output];
  });
  return { inputs, outputs };
};

const canonicalInputPaths = Effect.fnUntraced(function* (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  metafile: esbuild.Metafile,
  cwd: string,
) {
  const inputPaths = yield* Effect.forEach(
    Record.keys(metafile.inputs),
    (input) => {
      const absolute = path.resolve(cwd, input);
      return fs.realPath(absolute).pipe(
        Effect.orElseSucceed(() => absolute),
        Effect.map((real) => [absolute, real] as const),
      );
    },
    { concurrency: 1 },
  );
  return new Map(inputPaths);
});

const resolveEsm = Option.liftThrowable(
  (
    specifier: string,
    from: string,
    cache: Map<string, unknown> | boolean = true,
    conditions: Array<string> = ["node", "import"],
  ) => resolveModulePath(specifier, { from, conditions, cache }),
);

const resolveCjs = Option.liftThrowable((specifier: string, importer: string) =>
  createRequire(importer).resolve(specifier),
);

const withCjsFallback =
  (esm: (specifier: string, importer: string) => Option.Option<string>) =>
  (specifier: string, importer: string) =>
    Option.orElse(esm(specifier, importer), () =>
      resolveCjs(specifier, importer),
    );

export const resolveModule = withCjsFallback(resolveEsm);

const makeBuildResolver = (
  build: esbuild.PluginBuild,
  path: Path.Path,
  fs: FileSystem.FileSystem,
) => {
  const modules = new Map<string, unknown>();
  const paths = Effect.runSync(
    Cache.makeWith(fs.realPath, {
      capacity: 512,
      timeToLive: (exit) =>
        Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
    }),
  );
  build.onStart(() => {
    modules.clear();
    paths.pipe(Cache.invalidateAll, Effect.runSync);
  });
  const esm = (
    specifier: string,
    importer: string,
    conditions?: Array<string>,
  ) => resolveEsm(specifier, `${path.dirname(importer)}/`, modules, conditions);
  return {
    resolve: withCjsFallback(esm),
    resolveExternalEsm: esm,
    realPath: (resolved: string) =>
      paths.pipe(
        Cache.get(resolved),
        Effect.orElseSucceed(() => resolved),
        Effect.runPromise,
      ),
  };
};

/**
 * Resolves the watcher's bare specifiers: it bundles a dependency whose real
 * path, following symlinks, lives outside `node_modules`—mirroring Vite's
 * "linked dependencies are not externalized" heuristic—and leaves every other
 * package external. `skipPatterns` leave tsconfig `paths` aliases and package
 * self-references to esbuild's native resolution.
 *
 * @internal
 */
export const bundleWorkspacePlugin = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  skipPatterns: ReadonlyArray<RegExp>,
): esbuild.Plugin => ({
  name: "confect:bundle-workspace",
  setup(build) {
    const resolver = makeBuildResolver(build, path, fs);
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.namespace !== "file" && args.namespace !== "") {
        return undefined;
      }
      if (isBuiltin(args.path) || path.isAbsolute(args.path)) {
        return undefined;
      }
      if (Array.some(skipPatterns, (pattern) => pattern.test(args.path))) {
        return undefined;
      }

      const importer =
        args.importer !== "" ? args.importer : path.join(args.resolveDir, "_");

      return Option.match(resolver.resolve(args.path, importer), {
        onNone: () => ({
          path: args.path,
          external: true,
          warnings: [
            {
              text: `Confect could not resolve workspace dependency "${args.path}" (imported from ${importer}) to bundle it; leaving it external.`,
            },
          ],
        }),
        onSome: (resolved) =>
          resolver
            .realPath(resolved)
            .then((real) =>
              pipe(real, String.split(path.sep), Array.contains("node_modules"))
                ? { path: args.path, external: true }
                : { path: real },
            ),
      });
    });
  },
});

const FILE_SCOPE = {
  __filename: "__confect_filename",
  __dirname: "__confect_dirname",
  "import.meta.url": "__confect_import_meta_url",
} as const;

const USES_FILE_SCOPE = /__filename|__dirname|import\.meta\.url/;

const FileScopeJson = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String, Schema.String]),
);

const APPENDS_FILE_SCOPE = /\.(?:[cm]?tsx?|mjs)$/;

const withFileScope = (file: string, contents: string, values: string) =>
  APPENDS_FILE_SCOPE.test(file)
    ? `${contents}\nimport { filename as ${FILE_SCOPE.__filename}, dirname as ${FILE_SCOPE.__dirname}, url as ${FILE_SCOPE["import.meta.url"]} } from "data:text/javascript,${encodeURIComponent(`export const [filename, dirname, url] = ${values};`)}";\n`
    : `const [${FILE_SCOPE.__filename}, ${FILE_SCOPE.__dirname}, ${FILE_SCOPE["import.meta.url"]}] = ${values};${contents}`;

/**
 * With the build's `define` of {@link FILE_SCOPE}, keeps `__filename`,
 * `__dirname` and `import.meta.url` pointing at a module's source file rather
 * than the temporary chunk it is bundled into. A TypeScript or `.mjs` module
 * that mentions one of them gets their values from an `import` appended after
 * its last line: imports are hoisted, so the values exist from the first line,
 * and nothing precedes the module's own text, so build errors keep their
 * positions. Any other JavaScript module may be a script that an `import` would
 * turn into an ES module, so it gets the values from a prelude on line 1.
 */
const fileScopePlugin = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
): esbuild.Plugin => ({
  name: "confect:file-scope",
  setup(build) {
    build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, (args) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const contents = yield* fs.readFileString(args.path);
          if (!USES_FILE_SCOPE.test(contents)) {
            return { contents, loader: "default" as const };
          }
          const values = yield* Schema.encodeEffect(FileScopeJson)([
            args.path,
            path.dirname(args.path),
            pathToFileURL(args.path).href,
          ]);
          return {
            contents: withFileScope(args.path, contents, values),
            loader: "default" as const,
          };
        }),
      ),
    );
  },
});

interface Artifact {
  readonly source: string;
  readonly output: string;
}

interface BatchCompilation {
  readonly entries: Array.NonEmptyReadonlyArray<readonly [string, Artifact]>;
  readonly metafile: esbuild.Metafile;
  readonly cwd: string;
}

class Batch extends Context.Service<
  Batch,
  {
    readonly entryPoints: ReadonlyArray<string>;
    readonly compilation: Effect.Effect<
      ReadonlyArray<BatchCompilation>,
      BundlerError,
      Path.Path | FileSystem.FileSystem
    >;
  }
>()("@confect/cli/Bundler/Batch") {}

interface ExternalImport {
  readonly path: string;
  readonly original: string;
}

const batchResolutionPlugin = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  skipPatterns: ReadonlyArray<RegExp>,
  conditions: Array<string>,
  externalImports: Ref.Ref<
    HashMap.HashMap<string, ReadonlyArray<ExternalImport>>
  >,
): esbuild.Plugin => {
  const external = (args: esbuild.OnResolveArgs, resolved: string) => {
    const importer = path.resolve(args.importer);
    externalImports.pipe(
      Ref.update(
        HashMap.modifyAt(importer, (imports) =>
          imports.pipe(
            Option.getOrElse(() => []),
            Array.append({ path: resolved, original: args.path }),
            Option.some,
          ),
        ),
      ),
      Effect.runSync,
    );
    return { path: resolved, external: true };
  };
  return {
    name: "confect:batch-resolution",
    setup(build) {
      const resolver = makeBuildResolver(build, path, fs);
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") {
          return undefined;
        }
        if (isBuiltin(args.path)) {
          return { path: args.path, external: true };
        }
        if (Array.some(skipPatterns, (pattern) => pattern.test(args.path))) {
          return undefined;
        }
        if (/[\\/]node_modules[\\/]/.test(args.path)) {
          return external(
            args,
            pathToFileURL(path.resolve(args.resolveDir, args.path)).href,
          );
        }
        if (
          String.startsWith(".")(args.path) ||
          String.startsWith("data:")(args.path) ||
          path.isAbsolute(args.path)
        ) {
          return undefined;
        }

        const resolved = resolver.resolve(args.path, args.importer);
        if (Option.isNone(resolved)) {
          const esm = resolver.resolveExternalEsm(
            args.path,
            args.importer,
            conditions,
          );
          if (Option.isSome(esm)) {
            return external(args, pathToFileURL(esm.value).href);
          }
          const text = `Could not resolve "${args.path}"`;
          return args.kind === "import-statement"
            ? { errors: [{ text }] }
            : {
                ...external(args, args.path),
                warnings: [
                  { text: `${text}; leaving it for Node to resolve.` },
                ],
              };
        }
        return resolver.realPath(resolved.value).then((real) => {
          if (!/[\\/]node_modules[\\/]/.test(real)) {
            return { path: real };
          }
          if (args.kind === "require-call" || args.kind === "require-resolve") {
            return external(
              args,
              Option.getOrElse(
                resolveCjs(args.path, args.importer),
                () => args.path,
              ),
            );
          }
          return external(
            args,
            Option.match(
              resolver.resolveExternalEsm(args.path, args.importer, conditions),
              {
                onNone: () => args.path,
                onSome: (resolvedPath) => pathToFileURL(resolvedPath).href,
              },
            ),
          );
        });
      });
    },
  };
};

const configPath = (
  selected: Option.Option<TypeScriptConfig.TypeScriptConfig>,
) =>
  selected.pipe(
    Option.map((value) => value.path),
    Option.getOrUndefined,
  );

interface NodeOptionsScan {
  readonly args: ReadonlyArray<string>;
  readonly arg: Option.Option<string>;
  readonly quoted: boolean;
  readonly escaped: boolean;
}

const extendArg = (scan: NodeOptionsScan, char: string): NodeOptionsScan => ({
  ...scan,
  arg: Option.some(Option.getOrElse(scan.arg, () => "") + char),
  escaped: false,
});

const endArg = (scan: NodeOptionsScan): ReadonlyArray<string> =>
  Option.match(scan.arg, {
    onNone: () => scan.args,
    onSome: (arg) => Array.append(scan.args, arg),
  });

/**
 * Splits `NODE_OPTIONS` into arguments the way Node does, mirroring
 * `ParseNodeOptionsEnvVar` in Node's `src/node_options.cc`: spaces separate
 * arguments outside double quotes, quotes group, and a backslash inside quotes
 * escapes the next character.
 */
const nodeOptionsArgs = (value: string): ReadonlyArray<string> => {
  const last = Array.reduce(
    String.split("")(value),
    { args: [], arg: Option.none(), quoted: false, escaped: false },
    (scan: NodeOptionsScan, char): NodeOptionsScan =>
      scan.escaped
        ? extendArg(scan, char)
        : char === "\\" && scan.quoted
          ? { ...scan, escaped: true }
          : char === " " && !scan.quoted
            ? { ...scan, args: endArg(scan), arg: Option.none() }
            : char === '"'
              ? { ...scan, quoted: !scan.quoted }
              : extendArg(scan, char),
  );
  return endArg(last.escaped ? extendArg(last, "") : last);
};

/**
 * The export conditions Node applies to `import` in this process: its defaults
 * plus `--conditions`, `--no-addons` and `--addons` from `NODE_OPTIONS` and the
 * command line, in Node's order. The shared build resolves external packages
 * with these, as Node would when it imports them.
 *
 * @internal
 */
export const runtimeConditions = Effect.fnUntraced(function* () {
  const nodeOptions = yield* Config.String("NODE_OPTIONS").pipe(
    Config.withDefault(""),
  );
  const { tokens } = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...nodeOptionsArgs(nodeOptions), ...process.execArgv],
        options: {
          conditions: { type: "string", short: "C", multiple: true },
          addons: { type: "boolean" },
          "no-addons": { type: "boolean" },
        },
        strict: false,
        allowPositionals: true,
        tokens: true,
      }),
    catch: (cause) => BundlerError.make({ cause }),
  });
  const options = Array.filter(tokens, (token) => token.kind === "option");
  const addons = Array.reduce(options, true, (enabled, token) =>
    token.name === "addons"
      ? true
      : token.name === "no-addons"
        ? false
        : enabled,
  );
  return [
    "node",
    "import",
    ...(process.features.require_module ? ["module-sync"] : []),
    ...(addons ? ["node-addons"] : []),
    ...Array.flatMap(options, (token) =>
      token.name === "conditions" && token.value !== undefined
        ? [token.value]
        : [],
    ),
  ];
});

const compileBatch = Effect.fn("Bundler.compileBatch")(function* (
  entries: Array.NonEmptyReadonlyArray<string>,
  config: Option.Option<TypeScriptConfig.TypeScriptConfig>,
  plugins: ReadonlyArray<esbuild.Plugin>,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const conditions = yield* runtimeConditions();
  const first = Array.headNonEmpty(entries);

  const cwd = yield* fs.realPath(path.dirname(first));
  const directory = yield* fs
    .makeTempDirectoryScoped({ prefix: "confect-batch-" })
    .pipe(Effect.flatMap((temporary) => fs.realPath(temporary)));
  const artifacts = yield* Effect.forEach(
    entries,
    (entry, index) =>
      Effect.map(
        fs.realPath(entry),
        (source) =>
          [
            entry,
            { source, output: path.join(directory, `${index}.mjs`) },
          ] as const,
      ),
    { concurrency: 1 },
  );
  const externalImports = yield* Ref.make(
    HashMap.empty<string, ReadonlyArray<ExternalImport>>(),
  );
  const discoveredSelfReferences = yield* Effect.forEach(
    Array.dedupe(Array.map(entries, path.dirname)),
    PackageSelfReference.discover,
    { concurrency: 1 },
  );
  const selfReferences = Array.map(
    Array.getSomes(discoveredSelfReferences),
    PackageSelfReference.pattern,
  );
  const result = yield* Effect.tryPromise({
    try: () =>
      esbuild.build({
        entryPoints: Array.map(entries, (entry, index) => ({
          in: entry,
          out: `${index}`,
        })),
        absWorkingDir: cwd,
        outdir: directory,
        outExtension: { ".js": ".mjs" },
        chunkNames: "chunk-[hash]",
        format: "esm",
        platform: "node",
        sourcemap: "inline",
        bundle: true,
        splitting: true,
        metafile: true,
        write: false,
        logLevel: "silent",
        define: FILE_SCOPE,
        ...TypeScriptConfig.buildOptions(config),
        plugins: [
          ...plugins,
          batchResolutionPlugin(
            path,
            fs,
            [...TypeScriptConfig.aliasPatterns(config), ...selfReferences],
            conditions,
            externalImports,
          ),
          fileScopePlugin(path, fs),
        ],
      }),
    catch: (cause) => BundlerError.make({ cause }),
  });
  yield* logCoalescedBuildWarnings(result.warnings);
  yield* Effect.forEach(
    result.outputFiles,
    (output) => fs.writeFile(output.path, output.contents),
    { concurrency: 1 },
  );
  const capturedExternalImports = yield* Ref.get(externalImports);
  const canonicalPaths = yield* canonicalInputPaths(
    path,
    fs,
    result.metafile,
    cwd,
  );
  const inputs = Record.fromEntries(
    Array.map(Record.toEntries(result.metafile.inputs), ([input, metadata]) => {
      const originals = capturedExternalImports.pipe(
        HashMap.get(path.resolve(cwd, input)),
        Option.getOrElse(() => []),
      );
      return [
        input,
        {
          ...metadata,
          imports: Array.flatMap(metadata.imports, (imported) => {
            const matching =
              imported.external === true
                ? Array.filter(
                    originals,
                    (original) => original.path === imported.path,
                  )
                : [];
            return matching.length === 0
              ? [imported]
              : Array.map(matching, (original) =>
                  Object.assign({}, imported, {
                    original: original.original,
                  }),
                );
          }),
        },
      ];
    }),
  );
  return {
    entries: artifacts,
    metafile: absolutizeMetafile(
      path,
      { ...result.metafile, inputs },
      cwd,
      canonicalPaths,
    ),
    cwd,
  } satisfies BatchCompilation;
});

/**
 * Compiles a batch's entries with one shared build per tsconfig, so each entry
 * is compiled under the tsconfig a single-entry build would use.
 */
const compileBatches = Effect.fnUntraced(function* (
  entryPoints: ReadonlyArray<string>,
) {
  const path = yield* Path.Path;
  const entries = Array.dedupe(
    Array.map(entryPoints, (entry) => path.resolve(entry)),
  );
  const discovered = yield* Effect.forEach(
    Array.dedupe(Array.map(entries, path.dirname)),
    (directory) =>
      Effect.map(
        TypeScriptConfig.discover(directory),
        (config) => [directory, config] as const,
      ),
    { concurrency: 1 },
  );
  const configs = Record.fromEntries(discovered);
  const configured = Array.map(
    entries,
    (entry) =>
      [
        entry,
        Option.flatten(Record.get(configs, path.dirname(entry))),
      ] as const,
  );
  return yield* Effect.forEach(
    Record.values(
      Array.groupBy(configured, ([, config]) => configPath(config) ?? ""),
    ),
    (group) =>
      compileBatch(
        Array.map(group, ([entry]) => entry),
        Array.headNonEmpty(group)[1],
        [],
      ),
    { concurrency: 1 },
  );
});

/**
 * Lazily shares one compilation across ordinary bundle calls in this effect.
 * Entries under different tsconfigs get one shared build per tsconfig. When a
 * compilation fails, every bundle call for one of the batch's entries fails
 * with that compilation's error. Imports still run at each caller, and
 * temporary chunks live until the effect finishes. The disposable evaluator,
 * not this scope, owns Node's import cache.
 */
export const withBatch = <A, E, R>(
  entryPoints: ReadonlyArray<string>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.scopedWith((scope) =>
    Effect.gen(function* () {
      const current = yield* Effect.serviceOption(Batch);
      if (
        Option.isSome(current) &&
        Array.every(entryPoints, (entry) =>
          current.value.entryPoints.includes(entry),
        )
      ) {
        return yield* effect;
      }
      const compilation = yield* Effect.cached(
        compileBatches(entryPoints).pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.mapError((error) =>
            BundlerError.is(error)
              ? error
              : BundlerError.make({ cause: error }),
          ),
        ),
      );
      return yield* Effect.provideService(effect, Batch, {
        entryPoints,
        compilation,
      });
    }),
  );

interface MetafileTraversal {
  readonly pending: Chunk.Chunk<string>;
  readonly visited: HashSet.HashSet<string>;
}

const reachableMetafileEntries = <
  Metadata extends {
    readonly imports: ReadonlyArray<{
      readonly path: string;
      readonly external?: boolean;
    }>;
  },
>(
  entries: Readonly<Record<string, Metadata>>,
  root: string,
  resolveImport: (path: string) => string,
): Record<string, Metadata> =>
  Record.fromEntries(
    pipe(
      Iterable.unfold<
        MetafileTraversal,
        Option.Option<readonly [string, Metadata]>
      >(
        { pending: Chunk.of(root), visited: HashSet.empty() },
        ({ pending, visited }) => {
          if (!Chunk.isNonEmpty(pending)) {
            return Option.none();
          }
          const key = Chunk.headNonEmpty(pending);
          const remaining = Chunk.tailNonEmpty(pending);
          const metadata = entries[key];
          if (HashSet.has(visited, key) || metadata === undefined) {
            return Option.some([
              Option.none(),
              { pending: remaining, visited },
            ]);
          }
          return Option.some([
            Option.some([key, metadata] as const),
            {
              pending: Array.reduce(
                metadata.imports,
                remaining,
                (queue, imported) =>
                  imported.external === true
                    ? queue
                    : Chunk.append(queue, resolveImport(imported.path)),
              ),
              visited: HashSet.add(visited, key),
            },
          ]);
        },
      ),
      Iterable.getSomes,
    ),
  );

const entryMetafile = (
  path: Path.Path,
  compilation: BatchCompilation,
  source: string,
  output: string,
): esbuild.Metafile => ({
  inputs: reachableMetafileEntries(
    compilation.metafile.inputs,
    source,
    identity,
  ),
  outputs: reachableMetafileEntries(
    compilation.metafile.outputs,
    output,
    (key) => path.resolve(compilation.cwd, key),
  ),
});

/**
 * Bundle a TypeScript entry point with esbuild and import the result. An entry
 * of the enclosing {@link withBatch} reuses the batch's shared build; any other
 * entry, or one given `options.plugins`, gets a build of its own. Either way
 * third-party `node_modules` packages stay external, while first-party
 * workspace deps and tsconfig `paths` aliases are bundled.
 *
 * The returned pair carries both the imported module and the esbuild metafile
 * so callers can inspect the import graph (see {@link directlyImports}).
 *
 * `options.plugins` are registered ahead of every other plugin, so a
 * caller-supplied plugin can claim resolutions (e.g. `convex.config` imports)
 * before the workspace and externalization heuristics see them.
 */
export const bundle = Effect.fn("Bundler.bundle")(
  (
    entryPoint: string,
    options?: { readonly plugins?: ReadonlyArray<esbuild.Plugin> },
  ) => bundleWith(entryPoint, "import", options),
);

export const check = Effect.fn("Bundler.check")((entryPoint: string) =>
  bundleWith(entryPoint, "check").pipe(Effect.asVoid),
);

const bundleWith = Effect.fnUntraced(function* (
  entryPoint: string,
  mode: "import" | "check",
  options?: { readonly plugins?: ReadonlyArray<esbuild.Plugin> },
): Effect.fn.Return<Bundled, BundlerError, Path.Path | FileSystem.FileSystem> {
  const path = yield* Path.Path;

  const batch = yield* Effect.serviceOption(Batch);
  if (
    Option.isSome(batch) &&
    (options?.plugins?.length ?? 0) === 0 &&
    Array.some(
      batch.value.entryPoints,
      (entry) => path.resolve(entry) === path.resolve(entryPoint),
    )
  ) {
    const compilations = yield* batch.value.compilation;
    const found = Array.findFirst(compilations, (compilation) =>
      Option.map(
        Array.findFirst(
          compilation.entries,
          ([entry]) => entry === path.resolve(entryPoint),
        ),
        ([, artifact]) => [compilation, artifact] as const,
      ),
    );
    if (Option.isSome(found)) {
      return yield* load(...found.value, mode);
    }
  }

  return yield* buildEntry(entryPoint, mode, options);
});

const buildEntry = Effect.fnUntraced(
  function* (
    entryPoint: string,
    mode: "import" | "check",
    options?: { readonly plugins?: ReadonlyArray<esbuild.Plugin> },
  ) {
    const path = yield* Path.Path;
    const entry = path.resolve(entryPoint);
    const config = yield* TypeScriptConfig.discover(path.dirname(entry));
    const compilation = yield* compileBatch(
      [entry],
      config,
      options?.plugins ?? [],
    );
    return yield* load(
      compilation,
      Array.headNonEmpty(compilation.entries)[1],
      mode,
    );
  },
  Effect.scoped,
  Effect.mapError((error) =>
    BundlerError.is(error) ? error : BundlerError.make({ cause: error }),
  ),
);

const load = Effect.fnUntraced(function* (
  compilation: BatchCompilation,
  artifact: Artifact,
  mode: "import" | "check",
) {
  const path = yield* Path.Path;
  const module: unknown =
    mode === "check"
      ? undefined
      : yield* Effect.tryPromise({
          try: () => import(pathToFileURL(artifact.output).href),
          catch: (cause) => BundlerError.make({ cause }),
        });
  return {
    module,
    metafile: entryMetafile(
      path,
      compilation,
      artifact.source,
      artifact.output,
    ),
  };
});

const findMetafileInputKey = Effect.fnUntraced(function* (
  metafile: esbuild.Metafile,
  absolutePath: string,
) {
  const path = yield* Path.Path;
  const resolved = path.resolve(absolutePath);
  if (metafile.inputs[resolved] !== undefined) {
    return Option.some(resolved);
  }
  const fs = yield* FileSystem.FileSystem;
  const real = yield* fs
    .realPath(resolved)
    .pipe(Effect.orElseSucceed(() => resolved));
  return Array.findFirst(
    Record.keys(metafile.inputs),
    (key) => path.resolve(key) === real,
  );
});

/**
 * Returns `true` when the module bundled from `sourceAbsolutePath` keeps a
 * direct import of `targetAbsolutePath` (according to the bundle's esbuild
 * metafile). Returns `false` if either path is missing from the metafile.
 * esbuild drops a TypeScript import that no value refers to, so such an import
 * does not count.
 */
export const directlyImports = Effect.fnUntraced(function* (
  bundled: Bundled,
  sourceAbsolutePath: string,
  targetAbsolutePath: string,
) {
  const path = yield* Path.Path;
  const sourceKey = yield* findMetafileInputKey(
    bundled.metafile,
    sourceAbsolutePath,
  );
  const targetKey = yield* findMetafileInputKey(
    bundled.metafile,
    targetAbsolutePath,
  );

  return pipe(
    Option.all([sourceKey, targetKey]),
    Option.flatMap(([sourceKey_, targetKey_]) =>
      Option.fromNullishOr(bundled.metafile.inputs[sourceKey_]).pipe(
        Option.map((sourceInput) => {
          const targetResolved = path.resolve(targetKey_);
          return Array.some(
            sourceInput.imports,
            (importedFile) =>
              path.resolve(importedFile.path) === targetResolved,
          );
        }),
      ),
    ),
    Option.getOrElse(() => false),
  );
});

/**
 * Returns the absolute paths of every module in the bundle that declares a
 * direct import of `packageName` (the package itself or one of its subpaths)
 * and satisfies `where`. Use `where` to restrict the search to the modules you
 * care about—the bundle's inputs include every transitive dependency.
 *
 * Matching is on the specifier as written rather than the resolved path,
 * because {@link bundleWorkspacePlugin} bundles first-party workspace
 * dependencies (so `@confect/server` resolves to a path inside the monorepo)
 * while a published install externalizes them (so it stays a bare specifier).
 * esbuild erases `import type` before it produces the metafile, so type-only
 * imports are not reported.
 */
export const importersOfPackage = (
  bundled: Bundled,
  packageName: string,
  where: (absolutePath: string) => boolean,
): ReadonlyArray<string> => {
  const subpathPrefix = `${packageName}/`;

  return Array.map(
    Array.filter(
      Record.toEntries(bundled.metafile.inputs),
      ([absolutePath, input]) =>
        where(absolutePath) &&
        Array.some(
          input.imports,
          (imported) =>
            imported.original === packageName ||
            (imported.original !== undefined &&
              String.startsWith(subpathPrefix)(imported.original)),
        ),
    ),
    ([absolutePath]) => absolutePath,
  );
};
