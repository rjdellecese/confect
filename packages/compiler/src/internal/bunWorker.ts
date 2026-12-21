import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Evaluation from "./Evaluation";
import * as ModulePath from "./ModulePath";
import * as Overlay from "./Overlay";

declare const Bun: {
  readonly plugin: (plugin: {
    readonly name: string;
    readonly setup: (build: {
      readonly onResolve: (
        options: { readonly filter: RegExp },
        resolve: (args: {
          readonly path: string;
        }) => { readonly path: string; readonly namespace: "file" } | undefined,
      ) => void;
      readonly onLoad: (
        options: { readonly filter: RegExp },
        load: (args: { readonly path: string }) => {
          readonly contents: string;
          readonly loader: "ts" | "js";
        },
      ) => void;
    }) => void;
  }) => void;
};

const withoutQuery = String.replace(/\?.*$/u, "");

const failedImportPaths = (importCause: unknown) => {
  if (
    Predicate.hasProperty(importCause, "referrer") &&
    typeof importCause.referrer === "string" &&
    Predicate.hasProperty(importCause, "specifier") &&
    typeof importCause.specifier === "string"
  ) {
    const importerFilePath = importCause.referrer;
    const moduleSpecifier = importCause.specifier;
    if (
      !ModulePath.isAbsolute(importerFilePath) ||
      ModulePath.isInstalled(importerFilePath)
    ) {
      return [];
    }
    return [
      importerFilePath,
      ...ModulePath.candidates(
        moduleSpecifier,
        NodeUrl.pathToFileURL(importerFilePath).href,
      ).candidateFilePaths,
    ];
  }
  if (
    Predicate.hasProperty(importCause, "sourceURL") &&
    typeof importCause.sourceURL === "string"
  ) {
    return [
      String.startsWith("file:")(importCause.sourceURL)
        ? NodeUrl.fileURLToPath(importCause.sourceURL)
        : importCause.sourceURL,
    ];
  }
  if (
    Predicate.hasProperty(importCause, "position") &&
    Predicate.hasProperty(importCause.position, "file") &&
    typeof importCause.position.file === "string"
  ) {
    return [importCause.position.file];
  }
  return [];
};

await Effect.runPromise(
  Effect.gen(function* () {
    const { request, overlay, requireWrapperPathByComponentPath } =
      yield* Schema.decodeUnknownEffect(Overlay.WorkerData)(
        NodeWorkerThreads.workerData,
      );
    if (!Record.isEmptyRecord(overlay)) {
      yield* Effect.sync(() =>
        Bun.plugin({
          name: "confect-overlay",
          setup(build) {
            build.onResolve({ filter: /^confect-overlay-/u }, ({ path }) => {
              const absoluteFilePath = Overlay.resolve(overlay, path);
              return absoluteFilePath === undefined
                ? undefined
                : { path: absoluteFilePath, namespace: "file" };
            });
            if (!Record.isEmptyRecord(requireWrapperPathByComponentPath)) {
              build.onLoad(
                {
                  filter: Overlay.fileFilter(
                    requireWrapperPathByComponentPath,
                    true,
                  ),
                },
                ({ path }) => ({
                  contents: overlay[requireWrapperPathByComponentPath[path]],
                  loader: "js",
                }),
              );
            }
            build.onLoad(
              { filter: Overlay.fileFilter(overlay) },
              ({ path }) => {
                const filePath = withoutQuery(path);
                return {
                  contents: overlay[filePath],
                  loader: /\.[mc]?js$/u.test(filePath) ? "js" : "ts",
                };
              },
            );
          },
        }),
      );
    }
    const startObserving = Effect.sync(() => {
      const requireModule = NodeModule.createRequire(import.meta.url);
      const initialModulePaths = HashSet.fromIterable(
        Record.keys<string, unknown>(requireModule.cache),
      );
      const observeDependencies = (importFailure?: Cause.UnknownError) =>
        Effect.sync(() => {
          const loadedModulePaths = Array.filter(
            Record.keys<string, unknown>(requireModule.cache),
            (modulePath) => !HashSet.has(initialModulePaths, modulePath),
          );
          const dependencyFilePaths = Array.map(
            Array.filter(
              [
                ...loadedModulePaths,
                ...failedImportPaths(importFailure?.cause),
              ],
              (modulePath) =>
                ModulePath.isAbsolute(modulePath) &&
                !ModulePath.isInstalled(modulePath),
            ),
            (modulePath) => ModulePath.normalize(withoutQuery(modulePath)),
          );
          return dependencyFilePaths;
        });
      return observeDependencies;
    });
    const workerResponse = yield* Evaluation.run(request, startObserving);
    yield* Effect.sync(() =>
      NodeWorkerThreads.parentPort?.postMessage(workerResponse, []),
    );
  }),
);
