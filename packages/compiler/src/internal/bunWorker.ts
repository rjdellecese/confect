import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { findTsconfig, readTsconfig } from "get-tsconfig";
import { evaluate } from "./inspect";
import type * as Source from "../Source";
import { candidates, installed, nativePath } from "./resolution";

const readConfig = Option.liftThrowable(readTsconfig);
const configFiles = (path: string) => {
  const config = Option.getOrUndefined(readConfig(path));
  return [nativePath(path), ...Array.map(config?.sources ?? [], nativePath)];
};

const absolute = (path: string) => /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(path);
const failedPaths = (error: unknown) => {
  if (
    Predicate.hasProperty(error, "referrer") &&
    typeof error.referrer === "string" &&
    Predicate.hasProperty(error, "specifier") &&
    typeof error.specifier === "string"
  ) {
    const importer = error.referrer;
    if (!absolute(importer) || installed(importer)) {
      return [];
    }
    const path = findTsconfig(importer);
    const config =
      path === undefined ? undefined : Option.getOrUndefined(readConfig(path));
    return [
      importer,
      ...Array.map(
        candidates(error.specifier, pathToFileURL(importer).href, config).paths,
        nativePath,
      ),
    ];
  }
  if (
    Predicate.hasProperty(error, "sourceURL") &&
    typeof error.sourceURL === "string"
  ) {
    return [
      String.startsWith("file:")(error.sourceURL)
        ? fileURLToPath(error.sourceURL)
        : error.sourceURL,
    ];
  }
  if (
    Predicate.hasProperty(error, "position") &&
    Predicate.hasProperty(error.position, "file") &&
    typeof error.position.file === "string"
  ) {
    return [error.position.file];
  }
  return [];
};

await Effect.runPromise(
  Effect.gen(function* () {
    const modules = createRequire(import.meta.url);
    const initial = HashSet.fromIterable(
      Record.keys<string, unknown>(modules.cache),
    );
    const observations = (
      requested: Array.NonEmptyReadonlyArray<Source.Inspectable["file"]>,
      failure?: Cause.UnknownError,
    ) =>
      Effect.sync(() => {
        const loaded = Array.filter(
          Record.keys<string, unknown>(modules.cache),
          (path) => !HashSet.has(initial, path),
        );
        const files = Array.map(
          Array.filter(
            [...loaded, ...failedPaths(failure?.cause)],
            (path) => absolute(path) && !installed(path),
          ),
          (path) => nativePath(String.replace(/\?.*$/u, "")(path)),
        );
        const configs = Array.dedupe(
          Array.filter(
            Array.map([...requested, ...files], (file) => findTsconfig(file)),
            Predicate.isNotUndefined,
          ),
        );
        return [...files, ...Array.flatMap(configs, configFiles)];
      });
    const response = yield* evaluate(workerData, observations);
    yield* Effect.sync(() => parentPort?.postMessage(response, []));
  }),
);
