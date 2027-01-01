import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as CodecError from "@confect/js/CodecError";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as RuntimeMarker from "./RuntimeMarker";

const schemaError = Effect.flip(
  Schema.decodeUnknownEffect(Schema.Struct({ title: Schema.String }))({
    title: 1,
  }),
);

const classes = [
  {
    name: "ArgsEncodingError",
    load: (module: typeof CodecError) => module.ArgsEncodingError,
    summary: "Could not encode the arguments of notes:list",
  },
  {
    name: "ReturnsDecodingError",
    load: (module: typeof CodecError) => module.ReturnsDecodingError,
    summary: "Could not decode the result of notes:list",
  },
] as const;
export default Test.root("CodecError")(function* () {
  for (const { name, load } of classes) {
    yield* Test.test(
      `recognizes ${name} by its runtime marker across module copies`,
    )(function* () {
      const cause = yield* schemaError;
      const copy =
        yield* RuntimeMarker.reimport<typeof CodecError>("CodecError");
      yield* RuntimeMarker.verify({
        original: load(CodecError),
        copy: load(copy),
        typeId: `~@confect/js/CodecError/${name}`,
        fields: { functionName: "notes:list", cause },
        wire: { _tag: name, functionName: "notes:list", cause },
      });
    });
  }

  for (const { name, load, summary } of classes) {
    yield* Test.test(`names the function in the message of ${name}`)(
      function* () {
        const cause = yield* schemaError;
        const error = load(CodecError).make({
          functionName: "notes:list",
          cause,
        });
        Assert.strictEquals(
          error.message,
          `${summary}:\n\nExpected string\n  at ["title"]`,
        );
      },
    );
  }

  for (const { name, load } of classes) {
    yield* Test.test(`keeps the cause's message through JSON for ${name}`)(
      function* () {
        const cause = yield* schemaError;
        const ErrorClass = load(CodecError);
        const json = Schema.toCodecJson(ErrorClass);
        const encoded = yield* Schema.encodeEffect(json)(
          ErrorClass.make({ functionName: "notes:list", cause }),
        );
        assert.deepStrictEqual(encoded, {
          _tag: name,
          functionName: "notes:list",
          cause: { message: cause.message },
        });
        const decoded = yield* Schema.decodeEffect(json)(encoded);
        Assert.ok(ErrorClass.is(decoded));
        Assert.instanceOf(decoded.cause, Schema.SchemaError);
        Assert.strictEquals(decoded.cause.message, cause.message);
      },
    );
  }
});
