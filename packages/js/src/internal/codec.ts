import * as Ref from "@confect/core/Ref";
import type { DefaultFunctionArgs } from "convex/server";
import * as Effect from "effect/Effect";
import * as CodecError from "../CodecError";

/**
 * Encodes a ref's arguments, failing with the function's name when the args
 * schema rejects them.
 *
 * @internal
 */
export const encodeArgs = <Ref_ extends Ref.Any>(
  ref: Ref_,
  args: Ref.Args<Ref_>,
): Effect.Effect<DefaultFunctionArgs, CodecError.ArgsEncodingError> =>
  Ref.encodeArgs(ref, args).pipe(
    Effect.mapError((cause) =>
      CodecError.ArgsEncodingError.make({
        functionName: Ref.getConvexFunctionName(ref),
        cause,
      }),
    ),
  );

/**
 * Decodes a ref's result, failing with the function's name when the returns
 * schema rejects it.
 *
 * @internal
 */
export const decodeReturns = <Ref_ extends Ref.Any>(
  ref: Ref_,
  encodedReturns: unknown,
): Effect.Effect<Ref.Returns<Ref_>, CodecError.ReturnsDecodingError> =>
  Ref.decodeReturns(ref, encodedReturns).pipe(
    Effect.mapError((cause) =>
      CodecError.ReturnsDecodingError.make({
        functionName: Ref.getConvexFunctionName(ref),
        cause,
      }),
    ),
  );

/**
 * Encodes the arguments, invokes `call`, and decodes the result. A rejection
 * that decodes as the ref's declared error fails with it; any other rejection
 * goes through `mapUnknownError`.
 *
 * @internal
 */
export const run = <Ref_ extends Ref.Any, E>(
  ref: Ref_,
  args: Ref.Args<Ref_>,
  call: (
    functionReference: Ref.FunctionReference<Ref_>,
    encodedArgs: DefaultFunctionArgs,
    // oxlint-disable-next-line quality/no-unknown-returns -- Transport responses stay unknown until decoded with the ref that made the request.
  ) => PromiseLike<unknown>,
  mapUnknownError: (error: unknown) => E,
): Effect.Effect<
  Ref.Returns<Ref_>,
  | Ref.Error<Ref_>
  | E
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError
> =>
  encodeArgs(ref, args).pipe(
    Effect.flatMap((encodedArgs) =>
      Effect.tryPromise({
        try: () =>
          Promise.resolve(call(Ref.getFunctionReference(ref), encodedArgs)),
        catch: Ref.decodeErrorOrElse(ref, mapUnknownError),
      }),
    ),
    Effect.flatMap((encodedReturns) => decodeReturns(ref, encodedReturns)),
  );
