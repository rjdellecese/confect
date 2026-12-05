import { createRequire, isBuiltin } from "node:module";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import * as BundleRequire from "bundle-require";
import { resolveModulePath } from "exsolve";
import { constUndefined, identity, pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Chunk from "effect/Chunk";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Iterable from "effect/Iterable";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Record from "effect/Record";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";
import * as esbuild from "esbuild";
import { BatchEntryError, BundlerError } from "./BuildError";
import { logCoalescedBuildWarnings } from "./log";
import * as PackageSelfReference from "./PackageSelfReference";
import * as TypeScriptConfig from "./TypeScriptConfig";

export interface Bundled {
  readonly module: unknown;
  readonly metafile: esbuild.Metafile;
}

/**
 * `bundle-require` sets `absWorkingDir: cwd` on the underlying esbuild build,
 * so the metafile's input keys (and each input's `imports[].path`) are stored
 * relative to that cwd. Callers reach for the metafile with absolute paths
 * (e.g. {@link directlyImports}), so we normalize every key/import path to
 * absolute up front. That way the lookup logic stays oblivious to whatever cwd
 * was used during bundling.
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

const resolveEsm = Option.liftThrowable((specifier: string, importer: string) =>
  resolveModulePath(specifier, {
    from: importer,
    conditions: ["node", "import"],
  }),
);

const resolveCjs = Option.liftThrowable((specifier: string, importer: string) =>
  createRequire(importer).resolve(specifier),
);

const resolveExternalEsm = Option.liftThrowable(
  (specifier: string, importer: string, conditions: Array<string>) =>
    resolveModulePath(specifier, { from: importer, conditions }),
);

export const resolveModule = (
  specifier: string,
  importer: string,
): Option.Option<string> =>
  Option.orElse(resolveEsm(specifier, importer), () =>
    resolveCjs(specifier, importer),
  );

/**
 * Bundles first-party workspace dependencies that `bundle-require` would
 * otherwise externalize and hand to Node's native ESM resolver. Resolves each
 * bare specifier and, following symlinks, bundles it when its real path lives
 * outside `node_modules`—mirroring Vite's "linked dependencies are not
 * externalized" heuristic. Registered ahead of `externalPlugin`, so deferring
 * (returning `undefined`) leaves third-party externalization untouched.
 * `skipPatterns` leave tsconfig `paths` aliases and package self-references to
 * esbuild's native resolution.
 *
 * @internal
 */
export const bundleWorkspacePlugin = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  skipPatterns: ReadonlyArray<string | RegExp>,
): esbuild.Plugin => ({
  name: "confect:bundle-workspace",
  setup(build) {
    const patterns = [...skipPatterns];
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.namespace !== "file" && args.namespace !== "") {
        return undefined;
      }
      if (isBuiltin(args.path) || path.isAbsolute(args.path)) {
        return undefined;
      }
      if (BundleRequire.match(args.path, patterns)) {
        return undefined;
      }

      const importer =
        args.importer !== "" ? args.importer : path.join(args.resolveDir, "_");

      return Option.match(resolveModule(args.path, importer), {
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
          Effect.runPromise(
            fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved)),
          ).then((real) =>
            pipe(real, String.split(path.sep), Array.contains("node_modules"))
              ? undefined
              : { path: real },
          ),
      });
    });
  },
});

interface CapturedBuildResult {
  readonly metafile: esbuild.Metafile | undefined;
  readonly warnings: ReadonlyArray<esbuild.Message>;
}

const captureBuildResultPlugin = (
  ref: Ref.Ref<CapturedBuildResult>,
): esbuild.Plugin => ({
  name: "confect:capture-build-result",
  setup(build) {
    build.onEnd((result) => {
      Effect.runSync(
        Ref.set(ref, {
          metafile: result.metafile,
          warnings: result.warnings,
        }),
      );
    });
  },
});

interface BatchCompilation {
  readonly entries: HashMap.HashMap<
    string,
    { readonly source: string; readonly output: string }
  >;
  readonly metafile: esbuild.Metafile;
  readonly inputPaths: ReadonlyMap<string, string>;
  readonly warnings: ReadonlyArray<esbuild.Message>;
  readonly cwd: string;
}

const BatchIncompatibleTypeId = "~@confect/cli/Bundler/BatchIncompatible";

class BatchIncompatible extends Schema.TaggedError<BatchIncompatible>()(
  "BatchIncompatible",
  {
    reason: Schema.Literals([
      "RuntimeConditions",
      "UnsupportedEntries",
      "MixedTsconfigs",
      "UnattributedWarnings",
    ]),
    message: Schema.String,
  },
) {
  /**
   * Marks this value as an incompatible batch error for runtime guards.
   */
  readonly [BatchIncompatibleTypeId] = BatchIncompatibleTypeId;

  /**
   * Returns `true` when the value is a `BatchIncompatible`.
   */
  static is(u: unknown): u is BatchIncompatible {
    return Predicate.hasProperty(u, BatchIncompatibleTypeId);
  }
}

class Batch extends Context.Service<
  Batch,
  {
    readonly entryPoints: ReadonlyArray<string>;
    readonly compilation: Effect.Effect<
      Option.Option<BatchCompilation>,
      never,
      Path.Path | FileSystem.FileSystem
    >;
  }
>()("@confect/cli/Bundler/Batch") {}

const BatchBuildFailedTypeId = "~@confect/cli/Bundler/BatchBuildFailed";

/**
 * A shared build that esbuild rejected. `entries` are the entry points to build
 * individually before falling back, as chosen by `entriesToBuildFirst`.
 */
class BatchBuildFailed extends Schema.TaggedError<BatchBuildFailed>()(
  "BatchBuildFailed",
  {
    error: BundlerError,
    entries: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as a failed batch build error for runtime guards.
   */
  readonly [BatchBuildFailedTypeId] = BatchBuildFailedTypeId;

  /**
   * Returns `true` when the value is a `BatchBuildFailed`.
   */
  static is(u: unknown): u is BatchBuildFailed {
    return Predicate.hasProperty(u, BatchBuildFailedTypeId);
  }
}

interface ExternalImport {
  readonly path: string;
  readonly original: string;
}

/**
 * An import a shared build leaves to esbuild or resolves to a first-party file.
 * `target` is the path the specifier names, before esbuild completes it with an
 * extension or an index file; for a specifier that matches a tsconfig `paths`
 * alias it is the specifier itself.
 */
interface FirstPartyImport {
  readonly importer: string;
  readonly target: string;
  readonly alias: boolean;
}

const batchResolutionPlugin = (
  path: Path.Path,
  fs: FileSystem.FileSystem,
  skipPatterns: ReadonlyArray<string | RegExp>,
  conditions: Array<string>,
  externalImports: Ref.Ref<
    HashMap.HashMap<string, ReadonlyArray<ExternalImport>>
  >,
  firstPartyImports: Ref.Ref<Chunk.Chunk<FirstPartyImport>>,
): esbuild.Plugin => {
  const firstParty = (
    args: esbuild.OnResolveArgs,
    target: string,
    alias: boolean,
  ) =>
    Effect.runSync(
      Ref.update(
        firstPartyImports,
        Chunk.append({ importer: path.resolve(args.importer), target, alias }),
      ),
    );
  const external = (args: esbuild.OnResolveArgs, resolved: string) => {
    const importer = path.resolve(args.importer);
    Effect.runSync(
      Ref.update(
        externalImports,
        HashMap.modifyAt(importer, (imports) =>
          Option.some(
            Array.append(
              Option.getOrElse(imports, () => []),
              { path: resolved, original: args.path },
            ),
          ),
        ),
      ),
    );
    return { path: resolved, external: true };
  };
  return {
    name: "confect:batch-resolution",
    setup(build) {
      const patterns = [...skipPatterns];
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") {
          return undefined;
        }
        if (isBuiltin(args.path)) {
          return { path: args.path, external: true };
        }
        if (BundleRequire.match(args.path, patterns)) {
          firstParty(args, args.path, true);
          return undefined;
        }
        if (/[\\/]node_modules[\\/]/.test(args.path)) {
          return external(
            args,
            pathToFileURL(path.resolve(args.resolveDir, args.path)).href,
          );
        }
        if (String.startsWith(".")(args.path) || path.isAbsolute(args.path)) {
          firstParty(args, path.resolve(args.resolveDir, args.path), false);
          return undefined;
        }

        const resolved = resolveModule(args.path, args.importer);
        if (Option.isNone(resolved)) {
          return {
            errors: [
              {
                text: `Could not resolve "${args.path}" from ${args.importer}`,
              },
            ],
          };
        }
        return Effect.runPromise(
          fs
            .realPath(resolved.value)
            .pipe(Effect.orElseSucceed(() => resolved.value)),
        ).then((real) => {
          if (!/[\\/]node_modules[\\/]/.test(real)) {
            firstParty(args, real, false);
            return { path: real };
          }
          if (args.kind === "require-call" || args.kind === "require-resolve") {
            return external(
              args,
              createRequire(args.importer).resolve(args.path),
            );
          }
          return external(
            args,
            Option.match(
              resolveExternalEsm(args.path, args.importer, conditions),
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
) => Option.getOrUndefined(Option.map(selected, (value) => value.path));

const compileBatch = Effect.fn("Bundler.compileBatch")(function* (
  entryPoints: ReadonlyArray<string>,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const nodeOptions = yield* Config.String("NODE_OPTIONS").pipe(
    Config.withDefault(""),
  );
  if (/--conditions|-C|--(?:no-)?addons/.test(nodeOptions)) {
    return yield* BatchIncompatible.make({
      reason: "RuntimeConditions",
      message:
        "NODE_OPTIONS changes Node export conditions; individual builds preserve native resolution.",
    });
  }
  const runtimeOptions = yield* Effect.try({
    try: () =>
      parseArgs({
        args: process.execArgv,
        options: {
          conditions: { type: "string", short: "C", multiple: true },
          "no-addons": { type: "boolean" },
        },
        strict: false,
        allowPositionals: true,
      }).values,
    catch: (cause) => BundlerError.make({ cause }),
  });
  const conditions = [
    "node",
    "import",
    ...(process.features.require_module ? ["module-sync"] : []),
    ...(runtimeOptions["no-addons"] === true ||
    (typeof runtimeOptions["no-addons"] === "string" &&
      runtimeOptions["no-addons"] !== "")
      ? []
      : ["node-addons"]),
    ...Array.filter(
      runtimeOptions.conditions ?? [],
      (condition) => typeof condition === "string",
    ),
  ];
  const entries = Array.dedupe(
    Array.map(entryPoints, (entry) => path.resolve(entry)),
  );
  if (
    !Array.isReadonlyArrayNonEmpty(entries) ||
    !Array.every(
      entries,
      (entry) =>
        BundleRequire.JS_EXT_RE.test(entry) &&
        !/[\\/]node_modules[\\/]/.test(entry),
    )
  ) {
    return yield* BatchIncompatible.make({
      reason: "UnsupportedEntries",
      message:
        "Shared builds require JavaScript or TypeScript entries outside node_modules.",
    });
  }
  const first = Array.headNonEmpty(entries);
  const configs = yield* Effect.forEach(
    Array.dedupe(Array.map(entries, path.dirname)),
    TypeScriptConfig.discover,
    { concurrency: 1 },
  );
  const config = Array.headNonEmpty(configs);

  if (
    !Array.every(configs, (other) => configPath(other) === configPath(config))
  ) {
    return yield* BatchIncompatible.make({
      reason: "MixedTsconfigs",
      message: `Entries use different tsconfigs: ${Array.join(Array.dedupe(Array.map(configs, (item) => configPath(item) ?? "(no tsconfig)")), ", ")}`,
    });
  }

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
  const firstPartyImports = yield* Ref.make(Chunk.empty<FirstPartyImport>());
  const discoveredSelfReferences = yield* Effect.forEach(
    Array.dedupe(Array.map(entries, path.dirname)),
    PackageSelfReference.discover,
    { concurrency: 1 },
  );
  const selfReferences = Array.getSomes(discoveredSelfReferences);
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
        ...TypeScriptConfig.buildOptions(config),
        plugins: [
          batchResolutionPlugin(
            path,
            fs,
            [...TypeScriptConfig.aliasPatterns(config), ...selfReferences],
            conditions,
            externalImports,
            firstPartyImports,
          ),
          BundleRequire.injectFileScopePlugin(),
        ],
      }),
    catch: (cause) => BundlerError.make({ cause }),
  }).pipe(
    Effect.catch((error) =>
      Effect.flatMap(Ref.get(firstPartyImports), (imports) =>
        Effect.fail(
          BatchBuildFailed.make({
            error,
            entries: entriesToBuildFirst(path, {
              cwd,
              entries: Array.map(
                artifacts,
                ([entry, { source }]) => [entry, source] as const,
              ),
              aliases: Option.match(config, {
                onNone: () => [],
                onSome: ({ aliases }) => aliases,
              }),
              imports,
              error,
            }),
          }),
        ),
      ),
    ),
  );
  const inputPaths = HashSet.fromIterable(
    Array.map(Record.keys(result.metafile.inputs), (input) =>
      path.resolve(cwd, input),
    ),
  );
  const unattributedWarnings = Array.filter(
    result.warnings,
    (warning) =>
      warning.location === null ||
      !HashSet.has(inputPaths, path.resolve(cwd, warning.location.file)),
  );
  if (unattributedWarnings.length > 0) {
    return yield* BatchIncompatible.make({
      reason: "UnattributedWarnings",
      message: `Cannot attribute build warnings to entries: ${Array.join(
        Array.map(unattributedWarnings, (warning) => warning.text),
        "; ",
      )}`,
    });
  }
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
      const originals = Option.getOrElse(
        HashMap.get(capturedExternalImports, path.resolve(cwd, input)),
        () => [],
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
    entries: HashMap.fromIterable(artifacts),
    metafile: absolutizeMetafile(
      path,
      { ...result.metafile, inputs },
      cwd,
      canonicalPaths,
    ),
    inputPaths: canonicalPaths,
    warnings: result.warnings,
    cwd,
  } satisfies BatchCompilation;
});

const SharedBuildFailure = Schema.Struct({
  errors: Schema.Array(
    Schema.Struct({
      location: Schema.NullOr(Schema.Struct({ file: Schema.String })),
    }),
  ),
});

const moduleStem = (file: string) =>
  pipe(
    file,
    String.replace(/\.(?:[cm]?[jt]sx?|json)$/, ""),
    String.replace(/[\\/]index$/, ""),
  );

/**
 * The part of `specifier` a tsconfig `paths` key's wildcard stands for.
 */
const aliasedModule = (
  aliases: ReadonlyArray<string>,
  specifier: string,
): Option.Option<string> =>
  Array.findFirst(aliases, (alias) => {
    const [prefix, suffix, ...rest] = String.split(alias, "*");
    return suffix !== undefined &&
      rest.length === 0 &&
      specifier.length > prefix.length + suffix.length &&
      String.startsWith(prefix)(specifier) &&
      String.endsWith(suffix)(specifier)
      ? Option.some(
          moduleStem(
            String.slice(
              prefix.length,
              specifier.length - suffix.length,
            )(specifier),
          ),
        )
      : Option.none();
  });

interface ImporterTraversal {
  readonly pending: Chunk.Chunk<string>;
  readonly visited: HashSet.HashSet<string>;
}

/**
 * The entries to build individually after a failed shared build, in the order
 * given: for each file esbuild located an error in, that file when it is an
 * entry, and otherwise the first entry that imports it, directly or through
 * other files. An error located nowhere selects no entry.
 *
 * One entry per file is enough: an error esbuild raises in a file fails every
 * build that includes the file, so an entry that builds cleanly shows the error
 * belongs to the shared build alone, and the caller falls back.
 *
 * Esbuild reports neither a failed file's importers nor a metafile, so the
 * imports recorded while resolving stand in for the graph. A relative import
 * matches a file by path without extension and an aliased one by the path its
 * wildcard names, so the entry selected may not reach the file; its own build
 * then succeeds and the caller falls back as well.
 */
const entriesToBuildFirst = (
  path: Path.Path,
  options: {
    readonly cwd: string;
    readonly entries: ReadonlyArray<readonly [entry: string, source: string]>;
    readonly aliases: ReadonlyArray<string>;
    readonly imports: Chunk.Chunk<FirstPartyImport>;
    readonly error: BundlerError;
  },
): ReadonlyArray<string> => {
  const files = pipe(
    Schema.decodeUnknownOption(SharedBuildFailure)(options.error.cause),
    Option.match({
      onNone: () => [],
      onSome: ({ errors }) =>
        Array.dedupe(
          Array.flatMap(errors, ({ location }) =>
            location === null ? [] : [path.resolve(options.cwd, location.file)],
          ),
        ),
    }),
  );
  const recorded = Chunk.toReadonlyArray(options.imports);
  const importersByStem = Array.groupBy(
    Array.filter(recorded, ({ alias }) => !alias),
    ({ target }) => moduleStem(target),
  );
  const importersByAliasedModule = Record.toEntries(
    Array.groupBy(
      Array.flatMap(recorded, ({ alias, importer, target }) =>
        alias
          ? Option.toArray(
              Option.map(
                aliasedModule(options.aliases, target),
                (module) => ({ importer, module }) as const,
              ),
            )
          : [],
      ),
      ({ module }) => module,
    ),
  );
  const importersOf = (file: string): ReadonlyArray<string> => {
    const stem = moduleStem(file);
    const posixStem = Array.join(String.split(stem, path.sep), "/");
    return Array.map(
      [
        ...(importersByStem[stem] ?? []),
        ...Array.flatMap(importersByAliasedModule, ([module, importers]) =>
          String.endsWith(`/${module}`)(posixStem) ? importers : [],
        ),
      ],
      ({ importer }) => importer,
    );
  };
  const reaching = (file: string): HashSet.HashSet<string> =>
    HashSet.fromIterable(
      pipe(
        Iterable.unfold<ImporterTraversal, Option.Option<string>>(
          { pending: Chunk.of(file), visited: HashSet.empty() },
          ({ pending, visited }) => {
            if (!Chunk.isNonEmpty(pending)) {
              return Option.none();
            }
            const current = Chunk.headNonEmpty(pending);
            const remaining = Chunk.tailNonEmpty(pending);
            return Option.some(
              HashSet.has(visited, current)
                ? [Option.none(), { pending: remaining, visited }]
                : [
                    Option.some(current),
                    {
                      pending: Chunk.appendAll(
                        remaining,
                        Chunk.fromIterable(importersOf(current)),
                      ),
                      visited: HashSet.add(visited, current),
                    },
                  ],
            );
          },
        ),
        Iterable.getSomes,
      ),
    );
  const selected = HashSet.fromIterable(
    Array.flatMap(files, (file) =>
      Option.toArray(
        Option.orElse(
          Array.findFirst(options.entries, ([, source]) => source === file),
          () => {
            const reached = reaching(file);
            return Array.findFirst(options.entries, ([, source]) =>
              HashSet.has(reached, source),
            );
          },
        ),
      ),
    ),
  );
  return Array.flatMap(options.entries, (entry) =>
    HashSet.has(selected, entry) ? [entry[0]] : [],
  );
};

/**
 * Lazily shares one compilation across ordinary bundle calls in this effect.
 * When the compilation fails and reports errors in entries, or in files that
 * entries import, those entries are built individually first, and the first one
 * that fails ends the effect with a `BatchEntryError` carrying that entry's own
 * error. Different tsconfigs, and failed compilations that lead to no failing
 * entry, fall back to individual builds. Runtime conditions supplied through
 * NODE_OPTIONS also use individual builds. Imports still run at each caller,
 * and temporary chunks live until the effect finishes. The disposable
 * evaluator, not this scope, owns Node's import cache.
 */
export const withBatch = <A, E, R>(
  entryPoints: ReadonlyArray<string>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BatchEntryError, R> =>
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
      const failedEntry = yield* Deferred.make<never, BatchEntryError>();
      const compilation = yield* Effect.cached(
        compileBatch(entryPoints).pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.asSome,
          Effect.catchTag("BatchIncompatible", (error) =>
            Effect.logDebug(
              "Shared build skipped; falling back to individual builds.",
              {
                entryPoints,
                reason: error.reason,
                detail: error.message,
              },
            ).pipe(Effect.as(Option.none<BatchCompilation>())),
          ),
          Effect.catch((error) =>
            Effect.gen(function* () {
              yield* Effect.logDebug(
                "Shared build failed; falling back to individual builds.",
                {
                  entryPoints,
                  reason: "CompileFailure",
                },
                Cause.fail(BatchBuildFailed.is(error) ? error.error : error),
              );
              yield* Effect.forEach(
                BatchBuildFailed.is(error) ? error.entries : [],
                (entry) =>
                  buildEntry(entry, "check").pipe(
                    Effect.catch((error_) =>
                      Effect.andThen(
                        Deferred.fail(
                          failedEntry,
                          BatchEntryError.make({ entry, error: error_ }),
                        ),
                        Effect.never,
                      ),
                    ),
                  ),
                { concurrency: 1, discard: true },
              );
              return Option.none<BatchCompilation>();
            }),
          ),
        ),
      );
      return yield* Effect.raceFirst(
        Effect.provideService(effect, Batch, {
          entryPoints,
          compilation,
        }),
        Deferred.await(failedEntry),
      );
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
 * Bundle a TypeScript entry point with esbuild via
 * {@link BundleRequire.bundleRequire} and import the result. `bundle-require`
 * writes a temp `.mjs` next to the source, `import()`s it, and deletes it—so
 * third-party `node_modules` externals resolve through the user's normal
 * `node_modules` walk, while first-party workspace deps are bundled by
 * {@link bundleWorkspacePlugin} and tsconfig `paths` aliases stay inside the
 * bundle.
 *
 * The returned pair carries both the imported module and the esbuild metafile
 * so callers can inspect the import graph (see {@link directlyImports}); the
 * metafile is captured via a small `onEnd` plugin because `bundle-require`
 * itself only exposes a flat `dependencies: string[]`.
 *
 * `options.plugins` are registered ahead of every other plugin—including
 * `bundle-require`'s own `externalPlugin`—so a caller-supplied plugin can claim
 * resolutions (e.g. `convex.config` imports) before the workspace and
 * externalization heuristics see them.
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
    const compilation = yield* batch.value.compilation;
    if (Option.isSome(compilation)) {
      const entry = HashMap.get(
        compilation.value.entries,
        path.resolve(entryPoint),
      );
      if (Option.isSome(entry)) {
        const metafile = entryMetafile(
          path,
          compilation.value,
          entry.value.source,
          entry.value.output,
        );
        const module: unknown = yield* (
          mode === "check"
            ? Effect.void
            : Effect.tryPromise({
                try: () => import(pathToFileURL(entry.value.output).href),
                catch: (cause) => BundlerError.make({ cause }),
              })
        ).pipe(
          Effect.ensuring(
            logCoalescedBuildWarnings(
              Array.filter(
                compilation.value.warnings,
                (warning) =>
                  warning.location !== null &&
                  metafile.inputs[
                    compilation.value.inputPaths.get(
                      path.resolve(
                        compilation.value.cwd,
                        warning.location.file,
                      ),
                    ) ??
                      path.resolve(compilation.value.cwd, warning.location.file)
                  ] !== undefined,
              ),
            ),
          ),
        );
        return { module, metafile };
      }
    }
  }

  return yield* buildEntry(entryPoint, mode, options);
});

const buildEntry = Effect.fnUntraced(function* (
  entryPoint: string,
  mode: "import" | "check",
  options?: { readonly plugins?: ReadonlyArray<esbuild.Plugin> },
): Effect.fn.Return<Bundled, BundlerError, Path.Path | FileSystem.FileSystem> {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const buildResultRef = yield* Ref.make<CapturedBuildResult>({
    metafile: undefined,
    warnings: [],
  });

  const cwd = path.dirname(entryPoint);
  const selfReference = yield* PackageSelfReference.discover(cwd);
  const selfReferences = Option.toArray(selfReference);
  const config = yield* TypeScriptConfig.discover(cwd);
  const skipPatterns = [
    ...TypeScriptConfig.aliasPatterns(config),
    ...selfReferences,
  ];
  const result = yield* Effect.tryPromise({
    try: () =>
      BundleRequire.bundleRequire<unknown>({
        filepath: entryPoint,
        require:
          mode === "check" ? constUndefined : BundleRequire.dynamicImport,
        cwd,
        format: "esm",
        tsconfig: false,
        notExternal: skipPatterns,
        esbuildOptions: {
          plugins: [
            {
              name: "confect:typescript-config",
              setup(build) {
                delete build.initialOptions.tsconfigRaw;
                Object.assign(
                  build.initialOptions,
                  TypeScriptConfig.buildOptions(config),
                );
              },
            },
            ...(options?.plugins ?? []),
            bundleWorkspacePlugin(path, fs, skipPatterns),
            captureBuildResultPlugin(buildResultRef),
          ],
          logLevel: "silent",
        },
      }),
    catch: (cause) => BundlerError.make({ cause }),
  }).pipe(
    Effect.ensuring(
      Effect.andThen(Ref.get(buildResultRef), (captured) =>
        logCoalescedBuildWarnings(captured.warnings),
      ),
    ),
  );

  const { metafile } = yield* Ref.get(buildResultRef);
  if (metafile === undefined) {
    return yield* Effect.die(new Error("esbuild metafile missing"));
  }

  const inputPaths = yield* canonicalInputPaths(path, fs, metafile, cwd);
  return {
    module: result.mod,
    metafile: absolutizeMetafile(path, metafile, cwd, inputPaths),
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
 * Returns `true` when the module bundled from `sourceAbsolutePath` declares a
 * direct import of `targetAbsolutePath` (according to the bundle's esbuild
 * metafile). Returns `false` if either path is missing from the metafile.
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
