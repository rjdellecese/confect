import * as NodeModule from "node:module";
import * as NodeBuffer from "node:buffer";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Amaro from "amaro";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as WorkerEvaluation from "./Evaluation";
import * as ModulePath from "./ModulePath.ts";
import * as Overlay from "./Overlay.ts";

const transform = (source: string, filename: string) => {
  const { code, map } = Amaro.transformSync(source, {
    mode: "transform",
    filename,
    sourceMap: true,
  });
  return map === undefined
    ? code
    : `${code}\n//# sourceMappingURL=data:application/json;base64,${NodeBuffer.Buffer.from(map).toString("base64")}`;
};

const registerHooks = (
  overlay: Overlay.Overlay,
  observeDependencies: (
    dependencyObservations: ReadonlyArray<WorkerEvaluation.Observation>,
  ) => void,
) =>
  NodeModule.registerHooks({
    resolve(moduleSpecifier, resolutionContext, nextResolve) {
      const overlayFilePath = Overlay.resolve(overlay, moduleSpecifier);
      if (overlayFilePath !== undefined) {
        return {
          url: NodeUrl.pathToFileURL(overlayFilePath).href,
          shortCircuit: true,
        };
      }
      const parentUrl = resolutionContext.parentURL;
      if (
        parentUrl === undefined ||
        !String.startsWith("file:")(parentUrl) ||
        NodeModule.isBuiltin(moduleSpecifier) ||
        String.startsWith("file:")(moduleSpecifier)
      ) {
        return nextResolve(moduleSpecifier, resolutionContext);
      }
      const importerFilePath = NodeUrl.fileURLToPath(parentUrl);
      if (
        ModulePath.isInstalled(importerFilePath) &&
        Overlay.contents(overlay, importerFilePath) === undefined
      ) {
        return nextResolve(moduleSpecifier, resolutionContext);
      }
      if (
        !ModulePath.isRelative(moduleSpecifier) ||
        Array.contains(resolutionContext.conditions, "require")
      ) {
        return nextResolve(moduleSpecifier, resolutionContext);
      }
      const { candidateFilePaths, urlSuffix } = ModulePath.candidates(
        moduleSpecifier,
        parentUrl,
      );
      const resolvedModule = Array.findFirst(
        candidateFilePaths,
        (moduleFilePath) => {
          try {
            return Option.some(
              nextResolve(
                NodeUrl.pathToFileURL(moduleFilePath).href + urlSuffix,
                resolutionContext,
              ),
            );
          } catch (error) {
            if (
              !Predicate.hasProperty(error, "code") ||
              (error.code !== "ERR_MODULE_NOT_FOUND" &&
                error.code !== "MODULE_NOT_FOUND" &&
                error.code !== "ERR_UNSUPPORTED_DIR_IMPORT")
            ) {
              throw error;
            }
            return Option.none();
          }
        },
      );
      if (Option.isSome(resolvedModule)) {
        return resolvedModule.value;
      }
      observeDependencies(Array.map(candidateFilePaths, ModulePath.normalize));
      try {
        return nextResolve(moduleSpecifier, resolutionContext);
      } catch (error) {
        observeDependencies([{ cause: error, importerFilePath }]);
        throw error;
      }
    },
    load(moduleUrl, loadContext, nextLoad) {
      if (String.startsWith("file:")(moduleUrl)) {
        const moduleFilePath = NodeUrl.fileURLToPath(moduleUrl);
        const installed = ModulePath.isInstalled(moduleFilePath);
        if (!installed) {
          observeDependencies([moduleFilePath]);
        }
        const source = Overlay.contents(overlay, moduleFilePath);
        if (source !== undefined) {
          const javascript = /\.m?ts$/u.test(moduleFilePath)
            ? transform(source, moduleUrl)
            : source;
          return {
            shortCircuit: true,
            source: javascript,
            format: "module",
          };
        }
        if (!installed && /\.m?ts$/u.test(moduleFilePath)) {
          return nextLoad(moduleUrl, {
            ...loadContext,
            format: "module-typescript",
          });
        }
      }
      return nextLoad(moduleUrl, loadContext);
    },
  });

await Effect.runPromise(
  Effect.gen(function* () {
    const { request, overlay } = yield* Schema.decodeUnknownEffect(
      Overlay.WorkerData,
    )(NodeWorkerThreads.workerData);
    const dependencyObservations =
      yield* Queue.unbounded<WorkerEvaluation.Observation>();
    const workerResponse = yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        registerHooks(overlay, (newObservations) => {
          Queue.offerAllUnsafe(dependencyObservations, newObservations);
        }),
      ),
      () =>
        Effect.gen(function* () {
          const Evaluation = yield* Effect.promise(
            () => import("./Evaluation"),
          );
          return yield* Evaluation.run(
            request,
            Effect.as(Queue.clear(dependencyObservations), () =>
              Queue.clear(dependencyObservations),
            ),
          );
        }),
      (moduleHooks) => Effect.sync(() => moduleHooks.deregister()),
    );
    yield* Effect.sync(() =>
      NodeWorkerThreads.parentPort?.postMessage(workerResponse, []),
    );
  }),
);
