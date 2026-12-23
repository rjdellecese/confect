import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as DefinitionGraph from "./DefinitionGraph";
import * as DeploymentOptions from "./DeploymentOptions";

const SourceMap = Schema.Struct({
  version: Schema.Literal(3),
  sources: Schema.Array(Schema.NonEmptyString),
  mappings: Schema.String,
  names: Schema.Array(Schema.String),
});
const Encoded = Schema.fromJsonString(SourceMap);

const portableSourceName = (modulePath: string, index: number) =>
  Match.type<string>().pipe(
    Match.when("isolate:async_hooks", () => "virtual/isolate/async_hooks"),
    Match.when(
      `${DefinitionGraph.environmentSpecifier}:${DefinitionGraph.environmentSpecifier}`,
      () => "virtual/definition-environment",
    ),
    Match.orElse((source) => {
      const root = String.repeat("../", String.split(modulePath, "/").length);
      const relative = String.slice(source, root.length);
      return String.startsWith(source, root) &&
        Schema.is(DeploymentOptions.RelativeFilePath)(relative)
        ? relative
        : `virtual/upstream/${index}`;
    }),
  );

/**
 * @internal
 */
export const portable = (modulePath: string, sourceMap: string) =>
  Option.flatMap(
    Schema.decodeOption(Encoded, { onExcessProperty: "error" })(sourceMap),
    (map) =>
      Schema.encodeOption(Encoded)({
        ...map,
        sources: Array.map(map.sources, (source, index) =>
          portableSourceName(modulePath, index)(source),
        ),
      }),
  );

const digits = Record.fromEntries(
  Array.map(
    String.split(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
      "",
    ),
    (digit, index) => [digit, index % 32] as const,
  ),
);
const delta = (field: string, index = 0, value = 0): number => {
  if (index === field.length) {
    if (value === 1) {
      return -2_147_483_648;
    }
    return value % 2 === 0 ? value / 2 : -(value - 1) / 2;
  }
  const digit = digits[field[index]];
  return delta(field, index + 1, value + digit * 32 ** index);
};

interface Position {
  readonly generatedColumn: number;
  readonly source: number;
  readonly line: number;
  readonly column: number;
  readonly name: number;
}

const validMappings = ({ mappings, sources, names }: typeof SourceMap.Type) => {
  const segment = (
    previous: Position | undefined,
    encoded: string,
  ): Position | undefined => {
    if (previous === undefined || encoded.length > 35) {
      return undefined;
    }
    const fields = Option.getOrUndefined(
      String.match(encoded, /[g-z0-9+/]{0,5}[A-Za-f]|[g-z0-9+/]{6}[A-D]/gu),
    );
    if (
      fields === undefined ||
      (fields.length !== 1 && fields.length !== 4 && fields.length !== 5) ||
      Array.join(fields, "") !== encoded
    ) {
      return undefined;
    }
    const generatedColumn = previous.generatedColumn + delta(fields[0]);
    if (generatedColumn < 0) {
      return undefined;
    }
    if (fields.length === 1) {
      return { ...previous, generatedColumn };
    }
    const source = previous.source + delta(fields[1]);
    const line = previous.line + delta(fields[2]);
    const column = previous.column + delta(fields[3]);
    const name =
      fields.length === 5 ? previous.name + delta(fields[4]) : previous.name;
    return source >= 0 &&
      source < sources.length &&
      line >= 0 &&
      column >= 0 &&
      (fields.length === 4 || (name >= 0 && name < names.length))
      ? { generatedColumn, source, line, column, name }
      : undefined;
  };
  const initial: Position = {
    generatedColumn: 0,
    source: 0,
    line: 0,
    column: 0,
    name: 0,
  };
  return (
    Array.reduce(
      String.split(mappings, ";"),
      initial,
      (previous: Position | undefined, line): Position | undefined => {
        if (previous === undefined) {
          return undefined;
        }
        const start = { ...previous, generatedColumn: 0 };
        return line === ""
          ? start
          : Array.reduce(String.split(line, ","), start, segment);
      },
    ) !== undefined
  );
};

/**
 * @internal
 */
export const isValid = (sourceMap: string) =>
  Option.exists(
    Schema.decodeOption(Encoded, { onExcessProperty: "error" })(sourceMap),
    (map) =>
      Array.every(map.sources, Schema.is(DeploymentOptions.RelativeFilePath)) &&
      validMappings(map) &&
      Option.contains(Schema.encodeOption(Encoded)(map), sourceMap),
  );
