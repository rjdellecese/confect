import type * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Filter from "effect/Filter";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";
import * as DefinitionGraph from "./DefinitionGraph";
import * as VirtualModules from "./VirtualModules";

const EntryPointErrorTypeId = "~@confect/bundle/Bundle/EntryPointError";

/**
 * The output for a requested entry is missing or came from another source.
 *
 * @category Errors
 */
export class EntryPointError extends Schema.TaggedError<EntryPointError>()(
  "EntryPointError",
  {
    path: Schema.String,
    expectedSource: Schema.String,
    actualSource: Schema.UndefinedOr(Schema.String),
  },
) {
  readonly [EntryPointErrorTypeId] = EntryPointErrorTypeId;
  static is(value: unknown): value is EntryPointError {
    return Predicate.hasProperty(value, EntryPointErrorTypeId);
  }
  override get message() {
    return `${this.path}: Expected entry ${this.expectedSource}, got ${this.actualSource ?? "no entry"}`;
  }
}

const EntryExportsErrorTypeId = "~@confect/bundle/Bundle/EntryExportsError";

/**
 * An entry's JavaScript exports differ from its checked contract.
 *
 * @category Errors
 */
export class EntryExportsError extends Schema.TaggedError<EntryExportsError>()(
  "EntryExportsError",
  {
    path: Schema.String,
    missing: Schema.Array(Schema.String),
    unexpected: Schema.Array(Schema.String),
  },
) {
  readonly [EntryExportsErrorTypeId] = EntryExportsErrorTypeId;
  static is(value: unknown): value is EntryExportsError {
    return Predicate.hasProperty(value, EntryExportsErrorTypeId);
  }
  override get message() {
    return `${this.path}: Exports do not match the checked entry point`;
  }
}

const UnexpectedChunkErrorTypeId =
  "~@confect/bundle/Bundle/UnexpectedChunkError";

/**
 * A standalone entry produced a chunk or a chunk fell outside its runtime's
 * directory.
 *
 * @category Errors
 */
export class UnexpectedChunkError extends Schema.TaggedError<UnexpectedChunkError>()(
  "UnexpectedChunkError",
  {
    path: Schema.String,
    entryPoints: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [UnexpectedChunkErrorTypeId] = UnexpectedChunkErrorTypeId;
  static is(value: unknown): value is UnexpectedChunkError {
    return Predicate.hasProperty(value, UnexpectedChunkErrorTypeId);
  }
  override get message() {
    return `${this.path}: Unexpected chunk for ${Array.join(this.entryPoints, ", ")}`;
  }
}

type RenderedEntry = Exclude<
  ConvexModules.RenderedModule,
  { role: "registration" | "convexSchema" | "config" }
>;
type Runtime = RenderedEntry["runtime"];

/**
 * @internal
 */
export type Entry = {
  readonly absoluteFilePath: string;
  readonly exportNames: ReadonlyArray<string> | undefined;
  readonly allowAdditionalExports?: true;
} & (
  | EntryIdentity
  | { readonly role: "definition"; readonly runtime: "Convex" }
);

type StandaloneEntry = Extract<
  Entry,
  { role: "schema" | "auth" | "definition" }
>;
type IsolateEntry = Exclude<
  Extract<Entry, { runtime: "Convex" }>,
  StandaloneEntry
>;
type NodeEntry = Extract<Entry, { runtime: "Node" }>;
/**
 * @internal
 */
export type EntryBatch = Data.TaggedEnum<{
  Standalone: { readonly entries: readonly [StandaloneEntry] };
  Isolate: { readonly entries: Array.NonEmptyReadonlyArray<IsolateEntry> };
  Node: { readonly entries: Array.NonEmptyReadonlyArray<NodeEntry> };
}>;
const EntryBatch = Data.taggedEnum<EntryBatch>();

/**
 * @internal
 */
export const definition = (absoluteFilePath: string) =>
  EntryBatch.Standalone({
    entries: [
      {
        role: "definition",
        runtime: "Convex",
        absoluteFilePath,
        exportNames: ["default"],
        allowAdditionalExports: true,
      },
    ],
  });

/**
 * @internal
 */
export const renderedEntries = ({
  modules,
}: ConvexModules.ConvexModules): ReadonlyArray<Entry> =>
  Array.filter(
    modules,
    (module): module is RenderedEntry =>
      module.role !== "registration" &&
      module.role !== "convexSchema" &&
      module.role !== "config",
  );

/**
 * @internal
 */
export const group = (
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<EntryBatch> => {
  const [standalone, sharedEntries] = Array.partition(
    entries,
    Filter.fromPredicate(
      (entry): entry is StandaloneEntry =>
        entry.role === "schema" ||
        entry.role === "auth" ||
        entry.role === "definition",
    ),
  );
  const [node, isolate] = Array.partition(
    sharedEntries,
    Filter.fromPredicate(
      (entry): entry is NodeEntry => entry.runtime === "Node",
    ),
  );
  return [
    ...Array.map(standalone, (entry) =>
      EntryBatch.Standalone({ entries: [entry] }),
    ),
    ...(Array.isReadonlyArrayNonEmpty(isolate)
      ? [EntryBatch.Isolate({ entries: isolate })]
      : []),
    ...(Array.isReadonlyArrayNonEmpty(node)
      ? [EntryBatch.Node({ entries: node })]
      : []),
  ];
};

type RenderedIdentity<Module> = Module extends RenderedEntry
  ? Pick<Module, "role" | "runtime">
  : never;
type EntryIdentity = RenderedIdentity<RenderedEntry>;

/**
 * @internal
 */
export type ModuleIdentity =
  | EntryIdentity
  | { readonly role: "definition"; readonly runtime: "Convex" }
  | { readonly role: "chunk"; readonly runtime: Runtime };

const moduleIdentity = (
  entry: Entry | undefined,
  chunkRuntime: Runtime,
): ModuleIdentity =>
  Match.value(entry).pipe(
    Match.when(undefined, () => ({
      role: "chunk" as const,
      runtime: chunkRuntime,
    })),
    Match.discriminatorsExhaustive("runtime")({
      Convex: ({ role, runtime }) => ({ role, runtime }),
      Node: ({ role, runtime }) => ({ role, runtime }),
    }),
  );

/**
 * @internal
 */
export const options = (
  batch: EntryBatch,
  virtualModules: VirtualModules.VirtualModules,
) => {
  const entries: Array.NonEmptyReadonlyArray<Entry> = batch.entries;
  const { outputDirectories, runtimeImports } = virtualModules.convexApp;
  return {
    absWorkingDir: outputDirectories.packageRoot,
    entryPoints: Array.map(entries, (entry) => entry.absoluteFilePath),
    ...(entries[0].role === "definition"
      ? {
          entryNames: "convex.config",
          inject: [DefinitionGraph.environmentSpecifier],
        }
      : null),
    outdir: virtualModules.convexApp.path.join(
      outputDirectories.packageRoot,
      "out",
    ),
    outbase: virtualModules.physicalFunctionsDirectory,
    bundle: true,
    write: false,
    ...Match.value(batch).pipe(
      Match.tag("Standalone", "Isolate", () => ({
        platform: runtimeImports.platforms.Convex,
        chunkNames: "_deps/[hash]",
        plugins: [
          ...(entries[0].role === "definition"
            ? []
            : [VirtualModules.serverOnlyPlugin]),
          VirtualModules.isolatePlugin(virtualModules.convexApp),
          ...virtualModules.plugins("Convex"),
        ],
      })),
      Match.tag("Node", () => ({
        platform: runtimeImports.platforms.Node,
        chunkNames: "_deps/node/[hash]",
        plugins: [
          VirtualModules.serverOnlyPlugin,
          ...virtualModules.plugins("Node"),
        ],
      })),
      Match.exhaustive,
    ),
    conditions: [...runtimeImports.packageConditions],
    target: "esnext",
    format: "esm",
    jsx: "automatic",
    tsconfigRaw: { compilerOptions: runtimeImports.emitOptions },
    splitting: batch._tag !== "Standalone",
    sourcemap: true,
    sourcesContent: false,
    treeShaking: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    minifyWhitespace: true,
    keepNames: true,
    define: { "process.env.NODE_ENV": `"${runtimeImports.nodeEnv}"` },
    metafile: true,
    logLevel: "silent",
  } satisfies Esbuild.BuildOptions;
};

/**
 * @internal
 */
export const outputIdentities = (
  batch: EntryBatch,
  {
    convexApp,
    physicalPath,
    functionsDirectory,
  }: VirtualModules.VirtualModules,
  outputs: Esbuild.Metafile["outputs"],
) =>
  Result.gen(function* () {
    const { path, outputDirectories } = convexApp;
    const { packageRoot } = outputDirectories;
    const entriesByPath = Record.fromIterableBy<Entry, string>(
      batch.entries,
      (entry) => {
        if (entry.role === "definition") {
          return "convex.config.js";
        }
        const relativePath = path.relative(
          functionsDirectory,
          entry.absoluteFilePath,
        );
        return String.replace(
          Array.join(String.split(relativePath, path.sep), "/"),
          /\.[cm]?[jt]sx?$/u,
          ".js",
        );
      },
    );
    for (const [modulePath, entry] of Record.toEntries(entriesByPath)) {
      const metadata = outputs[modulePath];
      const expectedSource = physicalPath(entry.absoluteFilePath);
      const actualSource =
        metadata?.entryPoint === undefined
          ? undefined
          : path.resolve(packageRoot, metadata.entryPoint);
      if (actualSource !== expectedSource) {
        return yield* Result.fail(
          EntryPointError.make({
            path: modulePath,
            expectedSource,
            actualSource,
          }),
        );
      }
      if (entry.exportNames === undefined) {
        continue;
      }
      const missing = Array.difference(entry.exportNames, metadata.exports);
      const unexpected =
        entry.allowAdditionalExports === true
          ? []
          : Array.difference(metadata.exports, entry.exportNames);
      if (missing.length > 0 || unexpected.length > 0) {
        return yield* Result.fail(
          EntryExportsError.make({
            path: modulePath,
            missing,
            unexpected,
          }),
        );
      }
    }
    const runtime = batch.entries[0].runtime;
    for (const modulePath of Record.keys(outputs)) {
      if (
        !Record.has(entriesByPath, modulePath) &&
        (batch._tag === "Standalone" ||
          !String.startsWith(
            modulePath,
            runtime === "Node" ? "_deps/node/" : "_deps/",
          ))
      ) {
        return yield* Result.fail(
          UnexpectedChunkError.make({
            path: modulePath,
            entryPoints: Array.map(
              batch.entries,
              (entry) => entry.absoluteFilePath,
            ),
          }),
        );
      }
    }
    return Record.map(outputs, (_, modulePath) =>
      moduleIdentity(entriesByPath[modulePath], runtime),
    );
  });
