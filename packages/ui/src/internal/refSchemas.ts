import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import type * as Ref from "@confect/core/Ref";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";

/**
 * Every failure a call through the WebSocket client can produce for a ref.
 *
 * @internal
 */
export type Failure<Ref_ extends Ref.AnyConfect> =
  | Ref.Error<Ref_>
  | WebSocketClient.WebSocketClientError
  | Schema.SchemaError;

const SchemaErrorJson = Schema.TaggedStruct("SchemaError", {
  message: Schema.String,
});

const SerializableSchemaError = Schema.instanceOf(Schema.SchemaError, {
  toCodecJson: () =>
    Schema.link<Schema.SchemaError>()(SchemaErrorJson, {
      decode: SchemaGetter.transform(
        ({ message }) =>
          new Schema.SchemaError(new SchemaIssue.InvalidValue({ message })),
      ),
      encode: SchemaGetter.transform((error) =>
        SchemaErrorJson.make({ message: error.message }),
      ),
    }),
});

/**
 * Builds the error schema Effect UI stores, logs, and hydrates for a ref: its
 * declared error, its middleware errors, and the two failures the client adds.
 *
 * @internal
 */
export const failure = <Ref_ extends Ref.AnyConfect>(
  ref: Ref_,
): Schema.Codec<Failure<Ref_>, unknown> =>
  Schema.Union([
    ...("error" in ref && ref.error !== undefined ? [ref.error] : []),
    ...MiddlewareSpec.errorSchemas(ref.middlewareSpecs),
    WebSocketClient.WebSocketClientError,
    SerializableSchemaError,
  ]);
