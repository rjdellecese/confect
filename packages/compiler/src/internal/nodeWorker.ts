import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Parser from "@babel/parser";
import * as Amaro from "amaro";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as String from "effect/String";
import * as TypeScriptConfiguration from "get-tsconfig";
import type * as WorkerEvaluation from "./Evaluation";
import * as ModulePath from "./ModulePath.ts";
import * as Overlay from "./Overlay.ts";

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
      const typeScriptConfigurationPath =
        TypeScriptConfiguration.findTsconfig(importerFilePath);
      if (typeScriptConfigurationPath !== undefined) {
        observeDependencies([
          ModulePath.normalize(typeScriptConfigurationPath),
        ]);
      }
      const typeScriptConfiguration =
        typeScriptConfigurationPath === undefined
          ? undefined
          : TypeScriptConfiguration.readTsconfig(typeScriptConfigurationPath);
      observeDependencies(
        Array.map(typeScriptConfiguration?.sources ?? [], ModulePath.normalize),
      );
      const resolutionMode = Array.contains(
        resolutionContext.conditions,
        "require",
      )
        ? "require"
        : "import";
      const { candidateFilePaths, urlSuffix } = ModulePath.candidates(
        moduleSpecifier,
        parentUrl,
        () =>
          typeScriptConfiguration === undefined
            ? []
            : TypeScriptConfiguration.resolvePathAlias(
                typeScriptConfiguration,
                moduleSpecifier,
              ),
        resolutionMode,
      );
      const resolvedModule = Array.findFirst(
        candidateFilePaths,
        (moduleFilePath) => {
          try {
            return Option.some(
              nextResolve(
                resolutionMode === "require"
                  ? moduleFilePath
                  : NodeUrl.pathToFileURL(moduleFilePath).href + urlSuffix,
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
        const source = Overlay.contents(overlay, moduleFilePath);
        if (source !== undefined) {
          const javascript = /\.[mc]?ts$/u.test(moduleFilePath)
            ? Amaro.transformSync(source, {
                mode: "transform",
                filename: moduleFilePath,
              }).code
            : source;
          const commonJs =
            /\.c[jt]s$/u.test(moduleFilePath) ||
            ((loadContext.format === "commonjs" ||
              loadContext.format === "commonjs-typescript") &&
              Parser.parse(javascript, { sourceType: "unambiguous" }).program
                .sourceType === "script");
          return {
            shortCircuit: true,
            source: javascript,
            format: commonJs ? "commonjs" : "module",
          };
        }
        if (!ModulePath.isInstalled(moduleFilePath)) {
          observeDependencies([moduleFilePath]);
          if (/\.[mc]?ts$/u.test(moduleFilePath)) {
            const moduleFormat =
              loadContext.format === "commonjs-typescript" ||
              String.endsWith(".cts")(moduleFilePath)
                ? "commonjs-typescript"
                : "module-typescript";
            return nextLoad(moduleUrl, {
              ...loadContext,
              format: moduleFormat,
            });
          }
        }
      }
      return nextLoad(moduleUrl, loadContext);
    },
  });

await Effect.runPromise(
  Effect.gen(function* () {
    const { request, overlay } = yield* Overlay.fromWorkerData(
      NodeWorkerThreads.workerData,
    );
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
