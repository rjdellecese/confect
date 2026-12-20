import { fileURLToPath, pathToFileURL } from "node:url";
import * as Array from "effect/Array";
import * as String from "effect/String";
import { resolvePathAlias } from "get-tsconfig";

export const installed = (file: string) => /[/\\]node_modules[/\\]/u.test(file);
export const nativePath = (file: string) => fileURLToPath(pathToFileURL(file));

const extensions = [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"] as const;
const alternatives = (base: string) => [
  base,
  ...(/\.[mc]?js$/u.test(base) ? [String.replace(/js$/u, "ts")(base)] : []),
  ...Array.map(extensions, (extension) => base + extension),
  ...Array.map(extensions, (extension) =>
    fileURLToPath(new URL(`index${extension}`, pathToFileURL(`${base}/`))),
  ),
];

export const candidates = (
  specifier: string,
  parent: string,
  config: Parameters<typeof resolvePathAlias>[0] | undefined,
) => {
  const targets = /^\.\.?\//u.test(specifier)
    ? [fileURLToPath(new URL(specifier, parent))]
    : config !== undefined
      ? resolvePathAlias(config, specifier)
      : [];
  return Array.flatMap(targets, alternatives);
};
