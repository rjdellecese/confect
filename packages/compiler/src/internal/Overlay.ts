import * as NodeBuffer from "node:buffer";
import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as Amaro from "amaro";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as RegExp from "effect/RegExp";
import * as Schema from "effect/Schema";
import * as Source from "../Source.ts";

/**
 * Module sources indexed by their original absolute file paths.
 *
 * @internal
 */
export const Overlay = Schema.Record(Source.FileSystemPath, Source.SourceText);

/**
 * @internal
 */
export type Overlay = typeof Overlay.Type;

/**
 * @internal
 */
export const transformTypeScript = (
  source: string,
  absoluteFilePath: string,
  {
    verbatimModuleSyntax,
    sourceMap,
  }: {
    readonly verbatimModuleSyntax: boolean;
    readonly sourceMap: boolean;
  },
) => {
  const { code, map } = Amaro.transformSync(source, {
    mode: "transform",
    filename: NodeUrl.pathToFileURL(absoluteFilePath).href,
    sourceMap,
    transform: {
      verbatimModuleSyntax,
      importNotUsedAsValues: "remove",
      nativeClassProperties: true,
      noEmptyExport: true,
    },
  });
  return map === undefined
    ? code
    : `${code}\n//# sourceMappingURL=data:application/json;base64,${NodeBuffer.Buffer.from(map).toString("base64")}`;
};

const sourceMapPayload = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(3),
    sources: Schema.Array(Schema.String).pipe(Schema.mutable),
    names: Schema.Array(Schema.String).pipe(Schema.mutable),
    mappings: Schema.String,
  }),
);

/**
 * Bun's plugin loader reports positions in the supplied JavaScript rather than
 * applying its inline source map.
 *
 * @internal
 */
export const originalPosition = (
  overlay: Overlay,
  absoluteFilePath: string,
  position: { readonly line: number; readonly column: number },
) => {
  const source = contents(overlay, absoluteFilePath);
  if (source === undefined || !/\.m?ts$/u.test(absoluteFilePath)) {
    return position;
  }
  const encoded =
    /\/\/# sourceMappingURL=data:application\/json;base64,([\w+/=]+)$/u.exec(
      source,
    )?.[1];
  if (encoded === undefined) {
    return position;
  }
  const payload = Schema.decodeOption(sourceMapPayload)(
    NodeBuffer.Buffer.from(encoded, "base64").toString(),
  );
  return Match.valueTags(payload, {
    None: () => position,
    Some: ({ value }) => {
      const map = new NodeModule.SourceMap({
        ...value,
        file: absoluteFilePath,
        sourceRoot: "",
        sourcesContent: [],
      });
      const entry = map.findEntry(position.line - 1, position.column - 1);
      return Match.value(entry).pipe(
        Match.when(
          { originalLine: Match.any },
          ({ originalLine, originalColumn }) => ({
            line: originalLine + 1,
            column: originalColumn + 1,
          }),
        ),
        Match.orElse(() => position),
      );
    },
  });
};

/**
 * @internal
 */
export const WorkerData = Schema.Struct({
  overlay: Overlay,
  requireWrapperPathByComponentPath: Schema.Record(
    Source.FileSystemPath,
    Source.FileSystemPath,
  ),
  request: Schema.Unknown,
});

/**
 * Bun skips runtime resolve plugins on extensionless imports. Use a private
 * specifier only inside the worker; both loaders retain the file's own URL.
 *
 * @internal
 */
export const specifier = (absoluteFilePath: string) =>
  Source.ModuleSpecifier.make(
    `confect-overlay-${encodeURIComponent(NodeUrl.pathToFileURL(absoluteFilePath).href)}.ts`,
  );

/**
 * @internal
 */
export const resolve = (overlay: Overlay, moduleSpecifier: string) => {
  const match = /^confect-overlay-(.+)\.ts$/u.exec(moduleSpecifier);
  if (match === null) {
    return undefined;
  }
  const absoluteFilePath = Source.FileSystemPath.make(
    NodeUrl.fileURLToPath(decodeURIComponent(match[1])),
  );
  return Record.has(overlay, absoluteFilePath) ? absoluteFilePath : undefined;
};

/**
 * @internal
 */
export const contents = (overlay: Overlay, absoluteFilePath: string) =>
  Option.getOrUndefined(
    Record.get(overlay, Source.FileSystemPath.make(absoluteFilePath)),
  );

/**
 * @internal
 */
export const fileFilter = (
  overlay: Readonly<Record<Source.FileSystemPath, unknown>>,
  exact = false,
) =>
  new globalThis.RegExp(
    `^(?:${Array.join(Array.map(Record.keys(overlay), RegExp.escape), "|")})${exact ? "" : String.raw`(?:\?.*)?`}$`,
  );
