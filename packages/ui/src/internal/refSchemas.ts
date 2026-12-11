import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import type * as Ref from "@confect/core/Ref";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Schema from "effect/Schema";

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
    ...("error" in ref && ref.error !== undefined ? [ref.error] : []),
    ...MiddlewareSpec.errorSchemas(ref.middlewareSpecs),
    WebSocketClient.WebSocketClientError,
    CodecError.ArgsEncodingError,
    CodecError.ReturnsDecodingError,
  ]);
