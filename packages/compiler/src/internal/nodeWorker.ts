import { isBuiltin, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as String from "effect/String";
import { findTsconfig, readTsconfig } from "get-tsconfig";
import type { Observation } from "./inspect";
import { installed, nativePath, candidates } from "./resolution.ts";

const register = (observe: (events: ReadonlyArray<Observation>) => void) =>
  registerHooks({
    resolve(specifier, context, next) {
      const parent = context.parentURL;
      if (
        parent === undefined ||
        !String.startsWith("file:")(parent) ||
        isBuiltin(specifier) ||
        String.startsWith("file:")(specifier)
      ) {
        return next(specifier, context);
      }
      const importer = fileURLToPath(parent);
      if (installed(importer)) {
        return next(specifier, context);
      }
      const configPath = findTsconfig(importer);
      if (configPath !== undefined) {
        observe([nativePath(configPath)]);
      }
      const config =
        configPath === undefined ? undefined : readTsconfig(configPath);
      observe(Array.map(config?.sources ?? [], nativePath));
      const mode = Array.contains(context.conditions, "require")
        ? "require"
        : "import";
      const { paths, suffix } = candidates(specifier, parent, config, mode);
      const resolved = Array.findFirst(paths, (file) => {
        try {
          return Option.some(
            next(
              mode === "require" ? file : pathToFileURL(file).href + suffix,
              context,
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
      });
      if (Option.isSome(resolved)) {
        return resolved.value;
      }
      observe(Array.map(paths, nativePath));
      try {
        return next(specifier, context);
      } catch (error) {
        observe([{ cause: error, importer }]);
        throw error;
      }
    },
    load(url, context, next) {
      if (String.startsWith("file:")(url)) {
        const file = fileURLToPath(url);
        if (!installed(file)) {
          observe([file]);
          if (/\.[mc]?ts$/u.test(file)) {
            const format =
              context.format === "commonjs-typescript" ||
              String.endsWith(".cts")(file)
                ? "commonjs-typescript"
                : "module-typescript";
            return next(url, { ...context, format });
          }
        }
      }
      return next(url, context);
    },
  });

await Effect.runPromise(
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<Observation>();
    const response = yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        register((observations) => {
          Queue.offerAllUnsafe(events, observations);
        }),
      ),
      () =>
        Effect.gen(function* () {
          const { evaluate } = yield* Effect.promise(() => import("./inspect"));
          yield* Queue.clear(events);
          return yield* evaluate(workerData, () => Queue.clear(events));
        }),
      (hooks) => Effect.sync(() => hooks.deregister()),
    );
    yield* Effect.sync(() => parentPort?.postMessage(response, []));
  }),
);
