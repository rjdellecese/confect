import * as Url from "node:url";
import * as Array from "effect/Array";
import * as String from "effect/String";

export const isAbsolute = (modulePath: string) =>
  /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(modulePath);
export const isInstalled = (modulePath: string) =>
  /[/\\]node_modules[/\\]/u.test(modulePath);
export const normalize = (modulePath: string) =>
  Url.fileURLToPath(Url.pathToFileURL(modulePath));

const extensions = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"] as const;
const alternatives = (modulePath: string) => [
  modulePath,
  ...(/\.[mc]?js$/u.test(modulePath)
    ? [String.replace(/js$/u, "ts")(modulePath)]
    : []),
  ...Array.map(extensions, (extension) => modulePath + extension),
  ...Array.map(extensions, (extension) =>
    Url.fileURLToPath(
      new URL(`index${extension}`, Url.pathToFileURL(`${modulePath}/`)),
    ),
  ),
];

export const candidates = (
  moduleSpecifier: string,
  parentUrl: string,
  resolveAliasFilePaths: () => ReadonlyArray<string>,
  resolutionMode: "import" | "require" = "import",
) => {
  if (!/^\.\.?\//u.test(moduleSpecifier)) {
    return {
      candidateFilePaths: Array.flatMap(resolveAliasFilePaths(), alternatives),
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
    candidateFilePaths: alternatives(Url.fileURLToPath(moduleUrl)),
    urlSuffix: /[?#].*$/u.exec(moduleUrl.href)?.[0] ?? "",
  };
};
