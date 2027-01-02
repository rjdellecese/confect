import * as Source from "@confect/compiler/Source";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SemVer from "effect/SemVer";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";

const nodeBuiltins = HashSet.fromIterable(
  String.split(
    `_http_agent _http_client _http_common _http_incoming _http_outgoing _http_server
    _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_wrap
    _stream_writable _tls_common _tls_wrap assert assert/strict async_hooks buffer
    child_process cluster console constants crypto dgram diagnostics_channel dns
    dns/promises domain events fs fs/promises http http2 https inspector
    inspector/promises module net os path path/posix path/win32 perf_hooks process
    punycode querystring readline readline/promises repl stream stream/consumers
    stream/promises stream/web string_decoder sys timers timers/promises tls trace_events
    tty url util util/types v8 vm wasi worker_threads zlib`,
    /\s+/u,
  ),
);

/**
 * Recognizes the Node 22, 24 and 26 built-ins independently of the reader host.
 *
 * @internal
 */
export const isBuiltin = (specifier: string) =>
  /^(?:node:ffi|node:sea|node:sqlite|node:test|node:test\/reporters)$/u.test(
    specifier,
  ) || HashSet.has(nodeBuiltins, String.replace(specifier, /^node:/u, ""));

/**
 * @internal
 */
export const Name = Schema.String.check(
  Schema.isPattern(
    /^(?:@[a-zA-Z0-9._~-]+\/(?!\.{1,2}$)|(?![._]))[a-zA-Z0-9._~-]+$/u,
  ),
  Schema.makeFilter(
    (name) =>
      name !== "convex" && name !== "node_modules" && name.length <= 214,
  ),
).pipe(Schema.brand("@confect/bundle/PackageName"));

/**
 * @internal
 */
export const Version = Schema.String.check(
  Schema.makeFilter((version) => Result.isSuccess(SemVer.parse(version))),
).pipe(Schema.brand("@confect/bundle/PackageVersion"));

const ExternalManifestErrorTypeId =
  "~@confect/bundle/Bundle/ExternalManifestError";

/**
 * Direct bundling couldn't read the app's package declarations or determine an
 * installed package's exact version and peer or optional dependencies.
 *
 * @category Errors
 */
export class ExternalManifestError extends Schema.TaggedError<ExternalManifestError>()(
  "ExternalManifestError",
  { packageName: Schema.NullOr(Name) },
) {
  readonly [ExternalManifestErrorTypeId] = ExternalManifestErrorTypeId;
  static is(value: unknown): value is ExternalManifestError {
    return Predicate.hasProperty(value, ExternalManifestErrorTypeId);
  }
  override get message() {
    return this.packageName === null
      ? "Check dependency declarations in the app's package.json."
      : `Check the installed version and dependencies of ${this.packageName}.`;
  }
}

/**
 * @internal
 */
export const Pin = Schema.Struct({
  name: Name,
  version: Version,
  imported: Schema.Boolean,
  dependencies: Schema.Array(Name),
});

/**
 * @internal
 */
export const packageName = (specifier: string) => {
  const segments = String.split(specifier, "/");
  const name = String.startsWith(specifier, "@")
    ? Array.join(Array.take(segments, 2), "/")
    : segments[0];
  return Schema.is(Name)(name) ? name : undefined;
};

const Dependencies = Schema.optionalKey(
  Schema.Record(Schema.String, Schema.String),
);
const App = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Dependencies,
    devDependencies: Dependencies,
    peerDependencies: Dependencies,
    optionalDependencies: Dependencies,
  }),
);
const Installed = Schema.fromJsonString(
  Schema.Struct({
    version: Version,
    peerDependencies: Dependencies,
    optionalDependencies: Dependencies,
  }),
);

const eligibleNames = (app: typeof App.Type, allowed: ReadonlyArray<string>) =>
  Array.dedupe(
    Array.flatMap(
      [
        app.dependencies,
        app.devDependencies,
        app.peerDependencies,
        app.optionalDependencies,
      ],
      (section) =>
        Array.flatMap(Record.toEntries(section ?? {}), ([name, declaration]) =>
          (Array.contains(allowed, "*") || Array.contains(allowed, name)) &&
          Schema.is(Name)(name) &&
          !/^(?:(?:file|workspace|link|portal):|(?:git\+file|https?|git|git\+ssh|git\+https?):\/\/)/u.test(
            declaration,
          )
            ? [name]
            : [],
        ),
    ),
  );

/**
 * @internal
 */
export interface Candidates {
  readonly directories: Readonly<
    Record<typeof Name.Type, Source.FileSystemPath>
  >;
  readonly plugins: ReadonlyArray<Esbuild.Plugin>;
  readonly referenced: Effect.Effect<ReadonlyArray<typeof Name.Type>>;
}

/**
 * @internal
 */
export const fromProject = Effect.fn("ExternalPackage.fromProject")(function* (
  packageRoot: string,
  allowed: ReadonlyArray<string>,
  observeDependency: (absoluteFilePath: string) => void,
): Effect.fn.Return<
  Candidates,
  ExternalManifestError,
  FileSystem.FileSystem | Path.Path
> {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const empty: Candidates = {
    directories: {},
    plugins: [],
    referenced: Effect.succeed([]),
  };
  if (allowed.length === 0) {
    return empty;
  }
  const invalid = () => ExternalManifestError.make({ packageName: null });
  const app = yield* fileSystem
    .readFileString(path.join(packageRoot, "package.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(App)), Effect.mapError(invalid));
  const directory = (location: string, name: typeof Name.Type) =>
    fileSystem.realPath(path.join(location, "node_modules", name)).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.mapError(() => ExternalManifestError.make({ packageName: name })),
    );
  const installed = yield* Effect.forEach(
    eligibleNames(app, allowed),
    (name) => {
      observeDependency(
        path.join(packageRoot, "node_modules", name, "package.json"),
      );
      return Effect.map(directory(packageRoot, name), (resolved) =>
        resolved === undefined
          ? []
          : [[name, Source.FileSystemPath.make(resolved)] as const],
      );
    },
    { concurrency: 1 },
  );
  const directories = Record.fromEntries(Array.flatten(installed));
  if (Record.size(directories) === 0) {
    return empty;
  }
  const references = yield* Queue.unbounded<typeof Name.Type>();
  const context = yield* Effect.context<never>();
  const runPluginEffect = Effect.runPromiseWith(context);
  const resolve = (
    location: string,
    name: typeof Name.Type,
  ): Effect.Effect<string | undefined, ExternalManifestError> =>
    Effect.gen(function* () {
      const resolved = yield* directory(location, name);
      const parent = path.dirname(location);
      return resolved !== undefined || parent === location
        ? resolved
        : yield* resolve(parent, name);
    });
  const plugin: Esbuild.Plugin = {
    name: "confect-external-packages",
    setup(build) {
      build.onResolve(
        { filter: /.*/, namespace: "file" },
        ({ path: specifier, resolveDir, kind }) => {
          if (kind === "entry-point") {
            return undefined;
          }
          const name = packageName(specifier);
          if (name === undefined || !Record.has(directories, name)) {
            return undefined;
          }
          return resolve(resolveDir, name).pipe(
            Effect.flatMap((resolved) =>
              resolved === directories[name]
                ? Queue.offer(references, name).pipe(
                    Effect.as({ path: specifier, external: true }),
                  )
                : Effect.undefined,
            ),
            Effect.catch((error) =>
              Effect.succeed({ errors: [{ text: error.message }] }),
            ),
            runPluginEffect,
          );
        },
      );
    },
  };
  for (const directoryPath of Record.values(directories)) {
    observeDependency(path.join(directoryPath, "package.json"));
  }
  return {
    directories,
    plugins: [plugin],
    referenced: Queue.clear(references),
  };
});

/**
 * @internal
 */
export const pins = Effect.fn("ExternalPackage.pins")(function* ({
  directories,
  referenced,
}: Candidates) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const namesFromImports = yield* referenced;
  const imported = HashSet.fromIterable(namesFromImports);
  const collect = (
    names: ReadonlyArray<typeof Name.Type>,
    visited: HashSet.HashSet<typeof Name.Type>,
  ): Effect.Effect<ReadonlyArray<typeof Pin.Type>, ExternalManifestError> =>
    Effect.gen(function* () {
      if (names.length === 0) {
        return [];
      }
      const current = yield* Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            const manifest = yield* fileSystem
              .readFileString(path.join(directories[name], "package.json"))
              .pipe(
                Effect.flatMap(Schema.decodeEffect(Installed)),
                Effect.mapError(() =>
                  ExternalManifestError.make({ packageName: name }),
                ),
              );
            const dependencies = Array.sort(
              Array.filter(
                Record.keys({
                  ...manifest.peerDependencies,
                  ...manifest.optionalDependencies,
                }),
                (dependency): dependency is typeof Name.Type =>
                  Schema.is(Name)(dependency) &&
                  Record.has(directories, dependency),
              ),
              String.Order,
            );
            return {
              name,
              version: manifest.version,
              imported: HashSet.has(imported, name),
              dependencies,
            } satisfies typeof Pin.Type;
          }),
        { concurrency: 1 },
      );
      const next = HashSet.difference(
        HashSet.fromIterable(Array.flatMap(current, (pin) => pin.dependencies)),
        visited,
      );
      const nested = yield* collect(
        Array.fromIterable(next),
        HashSet.union(visited, next),
      );
      return [...current, ...nested];
    });
  const closure = yield* collect(Array.fromIterable(imported), imported);
  return Array.sort(
    closure,
    Order.mapInput(String.Order, (pin: typeof Pin.Type) => pin.name),
  );
});
