import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Source from "../Source";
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
          readonly loader: "js";
        },
      ) => void;
    }) => void;
  }) => void;
};

const withoutQuery = String.replace(/\?.*$/u, "");

const failedImportPaths = Match.type<unknown>().pipe(
  Match.when(
    (
      cause: unknown,
    ): cause is { readonly referrer: string; readonly specifier: string } =>
      Predicate.hasProperty(cause, "referrer") &&
      typeof cause.referrer === "string" &&
      Predicate.hasProperty(cause, "specifier") &&
      typeof cause.specifier === "string",
    ({ referrer, specifier }) => {
      if (
        !ModulePath.isAbsolute(referrer) ||
        ModulePath.isInstalled(referrer)
      ) {
        return [];
      }
      return [
        referrer,
        ...ModulePath.candidates(
          specifier,
          NodeUrl.pathToFileURL(referrer).href,
        ).candidateFilePaths,
      ];
    },
  ),
  Match.when(
    (cause: unknown): cause is { readonly sourceURL: string } =>
      Predicate.hasProperty(cause, "sourceURL") &&
      typeof cause.sourceURL === "string",
    ({ sourceURL }) => [
      String.startsWith("file:")(sourceURL)
        ? NodeUrl.fileURLToPath(sourceURL)
        : sourceURL,
    ],
  ),
  Match.when(
    (
      cause: unknown,
    ): cause is { readonly position: { readonly file: string } } =>
      Predicate.hasProperty(cause, "position") &&
      Predicate.hasProperty(cause.position, "file") &&
      typeof cause.position.file === "string",
    ({ position }) => [position.file],
  ),
  Match.orElse(() => []),
);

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
                  contents:
                    overlay[
                      requireWrapperPathByComponentPath[
                        Source.FileSystemPath.make(path)
                      ]
                    ],
                  loader: "js",
                }),
              );
            }
            build.onLoad(
              { filter: Overlay.fileFilter(overlay) },
              ({ path }) => ({
                contents:
                  overlay[Source.FileSystemPath.make(withoutQuery(path))],
                loader: "js",
              }),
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
    const workerResponse = yield* Evaluation.run(
      request,
      startObserving,
      overlay,
    );
    yield* Effect.sync(() =>
      NodeWorkerThreads.parentPort?.postMessage(workerResponse, []),
    );
  }),
);
