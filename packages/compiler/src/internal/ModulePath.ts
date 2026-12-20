import * as NodeUrl from "node:url";
import * as Array from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";

/**
 * @internal
 */
export const literal = (moduleSpecifier: string) => {
  const encoded = Result.getOrThrow(
    Schema.encodeResult(Schema.fromJsonString(Schema.String))(moduleSpecifier),
  );
  return String.replaceAll(
    String.replaceAll(encoded, "\u2028", globalThis.String.raw`\u2028`),
    "\u2029",
    globalThis.String.raw`\u2029`,
  );
};

/**
 * Checks source and worker paths across supported platforms.
 *
 * @internal
 */
export const isAbsolute = (modulePath: string) =>
  /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(modulePath);

/**
 * Excludes installed modules from worker observations.
 *
 * @internal
 */
export const isInstalled = (modulePath: string) =>
  /[/\\]node_modules[/\\]/u.test(modulePath);

/**
 * Converts a loader path to the native spelling used by `dependencyPaths`.
 *
 * @internal
 */
export const normalize = (modulePath: string) =>
  NodeUrl.fileURLToPath(NodeUrl.pathToFileURL(modulePath));

const extensions = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"] as const;
const alternatives = (modulePath: string) => [
  modulePath,
  ...(/\.[mc]?js$/u.test(modulePath)
    ? [String.replace(/js$/u, "ts")(modulePath)]
    : []),
  ...Array.map(extensions, (extension) => modulePath + extension),
  ...Array.map(extensions, (extension) =>
    NodeUrl.fileURLToPath(
      new URL(`index${extension}`, NodeUrl.pathToFileURL(`${modulePath}/`)),
    ),
  ),
];

/**
 * Resolves candidate watch paths for both worker adapters.
 *
 * @internal
 */
export const candidates = (
  moduleSpecifier: string,
  parentUrl: string,
  resolveAliasFilePaths: () => ReadonlyArray<string>,
  resolutionMode: "import" | "require" = "import",
) => {
  if (!/^\.\.?\//u.test(moduleSpecifier)) {
    return {
      candidateFilePaths: Array.flatMap(resolveAliasFilePaths(), (filePath) =>
        alternatives(normalize(filePath)),
      ),
      urlSuffix: "",
    };
  }
  const moduleUrl = new URL(
    resolutionMode === "require"
      ? Array.join(
          Array.map(String.split("/")(moduleSpecifier), encodeURIComponent),
          "/",
        )
      : moduleSpecifier,
    parentUrl,
  );
  return {
    candidateFilePaths: alternatives(NodeUrl.fileURLToPath(moduleUrl)),
    urlSuffix: /[?#].*$/u.exec(moduleUrl.href)?.[0] ?? "",
  };
};
