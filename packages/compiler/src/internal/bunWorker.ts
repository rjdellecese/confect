import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Parser from "@babel/parser";
import * as Array from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as TypeScriptConfiguration from "get-tsconfig";
import * as Evaluation from "./Evaluation";
import type * as Source from "../Source";
import * as ModulePath from "./ModulePath";
import * as Overlay from "./Overlay";

declare const Bun: {
  readonly Transpiler: new (options: {
    readonly loader: "ts";
    readonly target: "bun";
  }) => {
    readonly transformSync: (source: string) => string;
  };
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

const readTypeScriptConfiguration = Option.liftThrowable(
  TypeScriptConfiguration.readTsconfig,
);
type Statement = ReturnType<typeof Parser.parse>["program"]["body"][number];
const commonJsNames = (statement: Statement): ReadonlyArray<string> => {
  if (
    statement.type !== "ExpressionStatement" ||
    statement.expression.type !== "AssignmentExpression" ||
    statement.expression.operator !== "="
  ) {
    return [];
  }
  const { left, right } = statement.expression;
  if (left.type !== "MemberExpression") {
    return [];
  }
  const { object, property } = left;
  if (
    (object.type === "Identifier" && object.name === "exports") ||
    (object.type === "MemberExpression" &&
      object.object.type === "Identifier" &&
      object.object.name === "module" &&
      !object.computed &&
      object.property.type === "Identifier" &&
      object.property.name === "exports")
  ) {
    return property.type === "Identifier" && !left.computed
      ? [property.name]
      : property.type === "StringLiteral"
        ? [property.value]
        : [];
  }
  if (
    object.type === "Identifier" &&
    object.name === "module" &&
    !left.computed &&
    property.type === "Identifier" &&
    property.name === "exports" &&
    right.type === "ObjectExpression"
  ) {
    return Array.flatMap(right.properties, (member) =>
      member.type === "ObjectProperty" &&
      !member.computed &&
      member.key.type === "Identifier"
        ? [member.key.name]
        : [],
    );
  }
  return [];
};

const moduleContents = (path: string, source: string) => {
  if (!/\.c[jt]s$/u.test(path)) {
    return source;
  }
  const javascript = String.endsWith(path, ".cts")
    ? new Bun.Transpiler({ loader: "ts", target: "bun" }).transformSync(source)
    : source;
  const { body } = Parser.parse(javascript, { sourceType: "commonjs" }).program;
  const names = Array.difference(
    Array.dedupe(Array.flatMap(body, commonJsNames)),
    ["default", "module.exports"],
  );
  const bindings = Array.map(names, (name, index) => {
    const literal = ModulePath.literal(name);
    return `const binding${index} = value?.[${literal}]; export { binding${index} as ${literal} };`;
  });
  return `import { Module } from "node:module";
const instance = new Module(import.meta.path);
(function (exports, require, module, __filename, __dirname) {
${javascript}
}).call(instance.exports, instance.exports, import.meta.require, instance, import.meta.path, import.meta.dir);
const value = instance.exports;
export { value as default, value as "module.exports" };
${Array.join(bindings, "\n")}`;
};
const configurationFilePaths = (typeScriptConfigurationPath: string) => {
  const typeScriptConfiguration = Option.getOrUndefined(
    readTypeScriptConfiguration(typeScriptConfigurationPath),
  );
  return [
    ModulePath.normalize(typeScriptConfigurationPath),
    ...Array.map(typeScriptConfiguration?.sources ?? [], ModulePath.normalize),
  ];
};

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
    const typeScriptConfigurationPath =
      TypeScriptConfiguration.findTsconfig(importerFilePath);
    const typeScriptConfiguration =
      typeScriptConfigurationPath === undefined
        ? undefined
        : Option.getOrUndefined(
            readTypeScriptConfiguration(typeScriptConfigurationPath),
          );
    return [
      importerFilePath,
      ...Array.map(
        ModulePath.candidates(
          moduleSpecifier,
          NodeUrl.pathToFileURL(importerFilePath).href,
          () =>
            typeScriptConfiguration === undefined
              ? []
              : TypeScriptConfiguration.resolvePathAlias(
                  typeScriptConfiguration,
                  moduleSpecifier,
                ),
        ).candidateFilePaths,
        ModulePath.normalize,
      ),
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
    const { request, overlay } = yield* Overlay.fromWorkerData(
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
            build.onLoad(
              { filter: Overlay.fileFilter(overlay) },
              ({ path }) => ({
                contents: moduleContents(path, overlay[path]),
                loader: /\.[mc]?js$/u.test(path) ? "js" : "ts",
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
      const observeDependencies = (
        requestedFilePaths: Array.NonEmptyReadonlyArray<
          Source.Inspectable["absoluteFilePath"]
        >,
        importFailure?: Cause.UnknownError,
      ) =>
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
            (modulePath) =>
              ModulePath.normalize(String.replace(/\?.*$/u, "")(modulePath)),
          );
          const typeScriptConfigurationPaths = Array.dedupe(
            Array.filter(
              Array.map(
                [...requestedFilePaths, ...dependencyFilePaths],
                (moduleFilePath) =>
                  TypeScriptConfiguration.findTsconfig(moduleFilePath),
              ),
              Predicate.isNotUndefined,
            ),
          );
          return [
            ...dependencyFilePaths,
            ...Array.flatMap(
              typeScriptConfigurationPaths,
              configurationFilePaths,
            ),
          ];
        });
      return observeDependencies;
    });
    const workerResponse = yield* Evaluation.run(request, startObserving);
    yield* Effect.sync(() =>
      NodeWorkerThreads.parentPort?.postMessage(workerResponse, []),
    );
  }),
);
