import type * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Filter from "effect/Filter";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";
import * as VirtualModules from "./VirtualModules";

const InvalidOutputErrorTypeId = "~@confect/bundle/Bundle/InvalidOutputError";

/**
 * An entry point, its exports, a chunk or its source map didn't match the
 * requested build. No partial bundle is returned.
 *
 * @category Errors
 */
export class InvalidOutputError extends Schema.TaggedError<InvalidOutputError>()(
  "InvalidOutputError",
  {
    path: Schema.String,
    reason: Schema.String,
  },
) {
  readonly [InvalidOutputErrorTypeId] = InvalidOutputErrorTypeId;
  static is(value: unknown): value is InvalidOutputError {
    return Predicate.hasProperty(value, InvalidOutputErrorTypeId);
  }
  override get message() {
    return `${this.path}: ${this.reason}`;
  }
}

type Entry = Exclude<
  ConvexModules.RenderedModule,
  { role: "registration" | "convexSchema" }
>;
type Runtime = Entry["runtime"];

type StandaloneEntry = Extract<Entry, { role: "schema" | "auth" }>;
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

/**
 * @internal
 */
export const group = ({
  modules,
}: ConvexModules.ConvexModules): ReadonlyArray<EntryBatch> => {
  const entries = Array.filter(
    modules,
    (module): module is Entry =>
      module.role !== "registration" && module.role !== "convexSchema",
  );
  const [standalone, functions] = Array.partition(
    entries,
    Filter.fromPredicate(
      (entry): entry is StandaloneEntry =>
        entry.role === "schema" || entry.role === "auth",
    ),
  );
  const [node, isolate] = Array.partition(
    functions,
    Filter.fromPredicate(
      (entry): entry is NodeEntry => entry.runtime === "Node",
    ),
  );
  return [
    ...Array.map(standalone, (entry): EntryBatch => ({
      _tag: "Standalone",
      entries: [entry],
    })),
    ...(Array.isReadonlyArrayNonEmpty(isolate)
      ? [{ _tag: "Isolate", entries: isolate } as const]
      : []),
    ...(Array.isReadonlyArrayNonEmpty(node)
      ? [{ _tag: "Node", entries: node } as const]
      : []),
  ];
};

const moduleIdentity = (entry: Entry | undefined, chunkRuntime: Runtime) =>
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
    outdir: virtualModules.convexApp.path.join(
      outputDirectories.packageRoot,
      "out",
    ),
    outbase: outputDirectories.physicalFunctionsDirectory,
    bundle: true,
    write: false,
    ...Match.value(batch).pipe(
      Match.tag("Standalone", "Isolate", () => ({
        platform: "browser" as const,
        chunkNames: "_deps/[hash]",
        plugins: [VirtualModules.isolateAsyncHooks, virtualModules.plugin],
      })),
      Match.tag("Node", () => ({
        platform: "node" as const,
        chunkNames: "_deps/node/[hash]",
        plugins: [virtualModules.plugin],
      })),
      Match.exhaustive,
    ),
    conditions: ["convex", "module"],
    target: "esnext",
    format: "esm",
    jsx: "automatic",
    tsconfigRaw: {
      compilerOptions: {
        verbatimModuleSyntax: runtimeImports.verbatimModuleSyntax,
      },
    },
    splitting:
      batch._tag !== "Standalone" || batch.entries[0].role === "schema",
    sourcemap: true,
    sourcesContent: false,
    treeShaking: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    keepNames: true,
    define: { "process.env.NODE_ENV": '"production"' },
    metafile: true,
    logLevel: "silent",
  } satisfies Esbuild.BuildOptions;
};

/**
 * @internal
 */
export const outputIdentities = (
  batch: EntryBatch,
  { convexApp, physicalPath }: VirtualModules.VirtualModules,
  outputs: Esbuild.Metafile["outputs"],
) =>
  Result.gen(function* () {
    const { path, outputDirectories } = convexApp;
    const { packageRoot, functionsDirectory } = outputDirectories;
    const entriesByPath = Record.fromIterableBy<Entry, string>(
      batch.entries,
      (entry) => {
        const relativePath = path.relative(
          functionsDirectory,
          entry.absoluteFilePath,
        );
        return String.replace(
          Array.join(String.split(relativePath, path.sep), "/"),
          /\.ts$/u,
          ".js",
        );
      },
    );
    for (const [modulePath, entry] of Record.toEntries(entriesByPath)) {
      const metadata = outputs[modulePath];
      if (
        metadata?.entryPoint === undefined ||
        path.resolve(packageRoot, metadata.entryPoint) !==
          physicalPath(entry.absoluteFilePath)
      ) {
        return yield* Result.fail(
          InvalidOutputError.make({
            path: modulePath,
            reason: "Missing or mismatched entry point",
          }),
        );
      }
      if (
        Array.difference(entry.exportNames, metadata.exports).length > 0 ||
        Array.difference(metadata.exports, entry.exportNames).length > 0
      ) {
        return yield* Result.fail(
          InvalidOutputError.make({
            path: modulePath,
            reason: "Exports do not match the checked entry point",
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
          InvalidOutputError.make({
            path: modulePath,
            reason: "Unexpected chunk",
          }),
        );
      }
    }
    return Record.map(outputs, (_, modulePath) =>
      moduleIdentity(entriesByPath[modulePath], runtime),
    );
  });
