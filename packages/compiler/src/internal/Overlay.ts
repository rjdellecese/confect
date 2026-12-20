import * as Array from "effect/Array";
import * as NodeUrl from "node:url";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as RegExp from "effect/RegExp";
import * as Schema from "effect/Schema";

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

const empty: Overlay = {};

/**
 * @internal
 */
export const fromWorkerData = (workerData: unknown) =>
  Array.isArray(workerData)
    ? Effect.succeed({ request: workerData, overlay: empty })
    : Schema.decodeUnknownEffect(
        Schema.Struct({ overlay: Overlay, request: Schema.Unknown }),
      )(workerData);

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
export const resolve = (overlay: Overlay, moduleSpecifier: string) => {
  const match = /^confect-overlay-(.+)\.ts$/u.exec(moduleSpecifier);
  if (match === null) {
    return undefined;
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
    `^(?:${Array.join(Array.map(Record.keys(overlay), RegExp.escape), "|")})$`,
  );
