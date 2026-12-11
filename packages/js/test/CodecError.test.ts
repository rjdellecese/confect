import * as CodecError from "@confect/js/CodecError";
import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as RuntimeMarker from "./RuntimeMarker";

const schemaError = Effect.flip(Schema.decodeUnknownEffect(Schema.String)(1));

const classes = [
  {
    name: "ArgsEncodingError",
    load: (module: typeof CodecError) => module.ArgsEncodingError,
    prefix: "Could not encode the arguments of notes:list:\n",
  },
  {
    name: "ReturnsDecodingError",
    load: (module: typeof CodecError) => module.ReturnsDecodingError,
    prefix: "Could not decode the result of notes:list:\n",
  },
] as const;

it.effect.each(classes)(
  "recognizes $name by its runtime marker across module copies",
  ({ name, load }) =>
    Effect.gen(function* () {
      const cause = yield* schemaError;
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/js/CodecError"),
      );
      yield* RuntimeMarker.verify({
        original: load(CodecError),
        copy: load(copy),
        typeId: `~@confect/js/CodecError/${name}`,
        fields: { functionName: "notes:list", cause },
        wire: { _tag: name, functionName: "notes:list", cause },
      });
    }),
);

it.effect.each(classes)(
  "names the function in the message of $name",
  ({ load, prefix }) =>
    Effect.gen(function* () {
      const cause = yield* schemaError;
      const error = load(CodecError).make({
        functionName: "notes:list",
        cause,
      });
      expect(error.message).toBe(`${prefix}${cause.message}`);
    }),
);

it.effect.each(classes)(
  "keeps the cause's message through JSON for $name",
  ({ name, load }) =>
    Effect.gen(function* () {
      const cause = yield* schemaError;
      const ErrorClass = load(CodecError);
      const json = Schema.toCodecJson(ErrorClass);
      const encoded = yield* Schema.encodeEffect(json)(
        ErrorClass.make({ functionName: "notes:list", cause }),
      );
      expect(encoded).toStrictEqual({
        _tag: name,
        functionName: "notes:list",
        cause: { _tag: "SchemaError", message: cause.message },
      });
      const decoded = yield* Schema.decodeEffect(json)(encoded);
      assert(ErrorClass.is(decoded));
      expect(decoded.cause).toBeInstanceOf(Schema.SchemaError);
      expect(decoded.cause.message).toBe(cause.message);
    }),
);
