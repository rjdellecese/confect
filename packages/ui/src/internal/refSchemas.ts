import * as ConvexValue from "@confect/core/ConvexValue";
import * as Ref from "@confect/core/Ref";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Effect from "effect/Effect";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";

const convert = <A, B>(
  f: (value: A) => Result.Result<B, { readonly message: string }>,
) =>
  SchemaGetter.transformEffect((value: A, options) =>
    Effect.fromResult(f(value)).pipe(
      Effect.mapError(
        (error) =>
          new SchemaIssue.InvalidValue(
            { message: error.message },
            value,
            options,
          ),
      ),
    ),
  );

export const queryArgs = <Args>(
  schema: Schema.Codec<Args, unknown>,
): Schema.Codec<Args, Schema.Json> =>
  schema.pipe(
    Schema.encodeTo(Schema.Json, {
      decode: convert(ConvexValue.fromJson),
      encode: convert((value: unknown) =>
        ConvexValue.toJson(value as ConvexValue.ConvexValue),
      ),
    }),
  );

/**
 * Every failure a call through the WebSocket client can produce for a ref.
 *
 * @internal
 */
export type Failure<Ref_ extends Ref.AnyConfect> =
  | Ref.Error<Ref_>
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

/**
 * Builds the error schema Effect UI stores, logs, and hydrates for a ref: its
 * declared error, its middleware errors, and the failures the client adds.
 *
 * @internal
 */
export const failure = <Ref_ extends Ref.AnyConfect>(
  ref: Ref_,
): Schema.Codec<Failure<Ref_>, unknown> =>
  Schema.Union([
    ...Ref.errorSchemas(ref),
    WebSocketClient.WebSocketClientError,
    CodecError.ArgsEncodingError,
    CodecError.ReturnsDecodingError,
  ]);
