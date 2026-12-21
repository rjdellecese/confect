import * as NodeModule from "node:module";
import * as NodeBuffer from "node:buffer";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Amaro from "amaro";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Evaluation from "./Evaluation.ts";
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
  requireWrapperPathByComponentPath: typeof Overlay.WorkerData.Type.requireWrapperPathByComponentPath,
  observeDependency: (moduleFilePath: string) => void,
) => {
  const hasRequireWrappers = !Record.isEmptyRecord(
    requireWrapperPathByComponentPath,
  );
  return NodeModule.registerHooks({
    resolve(moduleSpecifier, resolutionContext, nextResolve) {
      const overlayFilePath = Overlay.resolve(overlay, moduleSpecifier);
      if (overlayFilePath !== undefined) {
        return {
          url: NodeUrl.pathToFileURL(overlayFilePath).href,
          shortCircuit: true,
        };
      }
      const resolved = nextResolve(moduleSpecifier, resolutionContext);
      if (
        hasRequireWrappers &&
        Array.contains(resolutionContext.conditions, "require") &&
        String.startsWith(resolved.url, "file:")
      ) {
        const wrapperPath =
          requireWrapperPathByComponentPath[
            NodeUrl.fileURLToPath(resolved.url)
          ];
        if (wrapperPath !== undefined) {
          const url = NodeUrl.pathToFileURL(wrapperPath).href;
          if (url !== resolutionContext.parentURL) {
            return { url, shortCircuit: true };
          }
        }
      }
      return resolved;
    },
    load(moduleUrl, loadContext, nextLoad) {
      if (String.startsWith("file:")(moduleUrl)) {
        const moduleFilePath = NodeUrl.fileURLToPath(moduleUrl);
        const installed = ModulePath.isInstalled(moduleFilePath);
        if (!installed) {
          observeDependency(moduleFilePath);
        }
        const source = Overlay.contents(overlay, moduleFilePath);
        if (source !== undefined) {
          const javascript = /\.m?ts$/u.test(moduleFilePath)
            ? transform(source, moduleUrl)
            : source;
          return {
            shortCircuit: true,
            source: javascript,
            format: String.endsWith(moduleFilePath, ".cjs")
              ? "commonjs"
              : "module",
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
};

await Effect.runPromise(
  Effect.gen(function* () {
    const { request, overlay, requireWrapperPathByComponentPath } =
      yield* Schema.decodeUnknownEffect(Overlay.WorkerData)(
        NodeWorkerThreads.workerData,
      );
    const dependencyPaths = yield* Queue.unbounded<string>();
    const workerResponse = yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        registerHooks(
          overlay,
          requireWrapperPathByComponentPath,
          (filePath) => {
            Queue.offerUnsafe(dependencyPaths, filePath);
          },
        ),
      ),
      () =>
        Evaluation.run(
          request,
          Effect.as(Queue.clear(dependencyPaths), () =>
            Queue.clear(dependencyPaths),
          ),
        ),
      (moduleHooks) => Effect.sync(() => moduleHooks.deregister()),
    );
    yield* Effect.sync(() =>
      NodeWorkerThreads.parentPort?.postMessage(workerResponse, []),
    );
  }),
);
