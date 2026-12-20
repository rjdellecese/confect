import { isBuiltin, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as Table from "@confect/core/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { findTsconfig, readTsconfig, resolvePathAlias } from "get-tsconfig";
import type { Declaration, Report } from "../Evaluation";
import type { Origin } from "../Project";

const sources = workerData as ReadonlyArray<Origin<"spec" | "table">>;
const dependencies = new Set(Array.map(sources, ({ file }) => file));
const cache = new Map<string, unknown>();
const installed = (file: string) => /[/\\]node_modules[/\\]/u.test(file);
const nativePath = (file: string) => fileURLToPath(pathToFileURL(file));

const candidates = (base: string) => {
  const extensions = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"];
  return [
    base,
    ...(String.endsWith(".js")(base)
      ? [String.replace(/\.js$/u, ".ts")(base)]
      : []),
    ...Array.map(extensions, (extension) => base + extension),
    ...Array.map(extensions, (extension) =>
      fileURLToPath(new URL(`index${extension}`, pathToFileURL(`${base}/`))),
    ),
  ];
};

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
    const configPath = findTsconfig(importer, { cache });
    if (configPath !== undefined) {
      dependencies.add(nativePath(configPath));
    }
    const config =
      configPath === undefined
        ? undefined
        : readTsconfig(configPath, { cache });
    for (const file of config?.sources ?? []) {
      dependencies.add(nativePath(file));
    }
    const targets = /^\.\.?\//u.test(specifier)
      ? [fileURLToPath(new URL(specifier, parent))]
      : config !== undefined
        ? resolvePathAlias(config, specifier)
        : [];
    const paths = Array.flatMap(targets, candidates);
    for (const file of paths) {
      try {
        return next(
          Array.contains(context.conditions, "require")
            ? file
            : pathToFileURL(file).href,
          context,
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
      }
    }
    for (const file of paths) {
      dependencies.add(nativePath(file));
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (String.startsWith("file:")(url)) {
      const file = fileURLToPath(url);
      if (!installed(file)) {
        dependencies.add(file);
        if (/\.[mc]?ts$/u.test(file)) {
          const format = String.endsWith(".cts")(file)
            ? "commonjs-typescript"
            : "module-typescript";
          return next(url, { ...context, format });
        }
      }
    }
    return next(url, context);
  },
});

const declaration = (
  source: Origin<"spec" | "table">,
  value: unknown,
): Declaration | undefined => {
  if (source.role === "table") {
    return Table.isUnnamedTable(value)
      ? { role: "table", path: source.path }
      : undefined;
  }
  if (!GroupSpec.isGroupSpec(value)) {
    return undefined;
  }
  return {
    role: "spec",
    path: source.path,
    runtime: value.runtime,
    reuseContext: value.experimental_reuseContext,
    middleware: Array.map(value.middlewareSpecs, ({ key }) => key),
    functions: Array.map(Record.values(value.functions), (fn) => ({
      name: fn.name,
      visibility: fn.functionVisibility,
      kind: fn.runtimeAndFunctionType.functionType,
      provenance: fn.functionProvenance._tag,
      middleware: Array.map(fn.middlewareSpecs, ({ key }) => key),
    })),
  };
};

const location = (error: unknown, fallback: string) => {
  if (
    Predicate.hasProperty(error, "stack") &&
    typeof error.stack === "string"
  ) {
    for (const match of String.matchAll(
      error.stack,
      /(?:\bat |\()((?:file:\/\/|\/|[a-zA-Z]:\\).+?):(\d+):(\d+)\)?$/gmu,
    )) {
      const path = String.startsWith("file:")(match[1])
        ? fileURLToPath(match[1])
        : match[1];
      if (dependencies.has(path)) {
        return { path, line: Number(match[2]), column: Number(match[3]) };
      }
    }
  }
  return { path: fallback };
};

const load = Effect.fn("Evaluation.load")(function* (
  source: Origin<"spec" | "table">,
) {
  const module: unknown = yield* Effect.tryPromise({
    try: () => import(pathToFileURL(source.file).href),
    catch: (error) => ({
      code: "Evaluation",
      ...location(error, source.file),
      detail: globalThis.String(error),
    }),
  });
  const item = declaration(
    source,
    Predicate.hasProperty(module, source.exportName)
      ? module[source.exportName]
      : undefined,
  );
  if (item === undefined) {
    return yield* Effect.fail({
      code: "InvalidExport",
      path: source.file,
      detail: `Expected a default export created with ${source.role === "spec" ? "GroupSpec.make or GroupSpec.makeNode" : "Table.make (unnamed)"}`,
    });
  }
  return item;
});

const response = await Effect.runPromise(
  Effect.forEach(sources, load, { concurrency: 1 }).pipe(
    Effect.match({
      onFailure: (error) => ({
        ...error,
        dependencies: [...dependencies].sort(),
      }),
      onSuccess: (declarations) =>
        ({
          declarations,
          dependencies: [...dependencies].sort(),
        }) satisfies Report,
    }),
  ),
);
parentPort?.postMessage(response, []);
