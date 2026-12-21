import * as Array from "effect/Array";
import * as NodeUrl from "node:url";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as RegExp from "effect/RegExp";
import * as Schema from "effect/Schema";
import * as String from "effect/String";

/**
 * TypeScript sources indexed by their original absolute file paths.
 *
 * @internal
 */
export const Overlay = Schema.Record(Schema.String, Schema.String);

/**
 * @internal
 */
export type Overlay = typeof Overlay.Type;

/**
 * @internal
 */
export const WorkerData = Schema.Struct({
  overlay: Overlay,
  request: Schema.Unknown,
});

/**
 * Bun skips runtime resolve plugins on extensionless imports. Use a private
 * specifier only inside the worker; both loaders retain the file's own URL.
 *
 * @internal
 */
export const specifier = (absoluteFilePath: string) =>
  `confect-overlay-${encodeURIComponent(NodeUrl.pathToFileURL(absoluteFilePath).href)}.ts`;

/**
 * @internal
 */
export const requiredComponentPath = (
  importerFilePath: string,
  moduleSpecifier: string,
) => `${importerFilePath}.component-${encodeURIComponent(moduleSpecifier)}.cjs`;

/**
 * @internal
 */
export const hasRequiredComponents = (overlay: Overlay) =>
  Array.some(Record.keys(overlay), String.endsWith(".cjs"));

/**
 * @internal
 */
export const resolve = (
  overlay: Overlay,
  moduleSpecifier: string,
  importerFilePath?: string,
) => {
  const match = /^confect-overlay-(.+)\.ts$/u.exec(moduleSpecifier);
  if (match === null) {
    if (importerFilePath === undefined) {
      return undefined;
    }
    const wrapper = requiredComponentPath(importerFilePath, moduleSpecifier);
    return Record.has(overlay, wrapper) ? wrapper : undefined;
  }
  const absoluteFilePath = NodeUrl.fileURLToPath(decodeURIComponent(match[1]));
  return Record.has(overlay, absoluteFilePath) ? absoluteFilePath : undefined;
};

/**
 * @internal
 */
export const contents = (overlay: Overlay, absoluteFilePath: string) =>
  Option.getOrUndefined(Record.get(overlay, absoluteFilePath));

/**
 * @internal
 */
export const fileFilter = (overlay: Overlay) =>
  new globalThis.RegExp(
    `^(?:${Array.join(Array.map(Record.keys(overlay), RegExp.escape), "|")})(?:\\?.*)?$`,
  );
