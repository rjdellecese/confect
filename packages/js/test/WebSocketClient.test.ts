import { expectTypeOf } from "expect-type";
import { Test } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import type * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { refs } from "./ClientRefs";
import type { NotFound } from "./ClientRefs";

const { clients } = refs.public;

class TokenProvider extends Context.Service<
  TokenProvider,
  {
    readonly fetch: (
      forceRefresh: boolean,
    ) => Effect.Effect<string | null | undefined>;
  }
>()("@confect/js/test/WebSocketClient.test/TokenProvider") {}

class AuthObserver extends Context.Service<
  AuthObserver,
  {
    readonly notify: (authenticated: boolean) => Effect.Effect<void>;
  }
>()("@confect/js/test/WebSocketClient.test/AuthObserver") {}

const checkFunctionCalls = (client: WebSocketClient.WebSocketClient) => {
  expectTypeOf(client.query<typeof clients.list>).parameters.toEqualTypeOf<
    [ref: typeof clients.list, args?: Record<never, never>]
  >();
  expectTypeOf(client.query<typeof clients.get>).parameters.toEqualTypeOf<
    [ref: typeof clients.get, args: { readonly id: string }]
  >();
  expectTypeOf(
    client.mutation<typeof clients.cleanup>,
  ).parameters.toEqualTypeOf<
    [
      ref: typeof clients.cleanup,
      args?: Record<never, never>,
      options?: WebSocketClient.MutationOptions<typeof clients.cleanup>,
    ]
  >();
  expectTypeOf(client.mutation<typeof clients.insert>).parameters.toEqualTypeOf<
    [
      ref: typeof clients.insert,
      args: { readonly text: string },
      options?: WebSocketClient.MutationOptions<typeof clients.insert>,
    ]
  >();
  expectTypeOf(client.action<typeof clients.send>).parameters.toEqualTypeOf<
    [ref: typeof clients.send, args: { readonly to: string }]
  >();
  expectTypeOf(
    client.action<typeof clients.getNumber>,
  ).parameters.toEqualTypeOf<
    [ref: typeof clients.getNumber, args?: Record<never, never>]
  >();
  expectTypeOf(client.query(clients.getOrFail, { id: "abc" })).toEqualTypeOf<
    Effect.Effect<
      { readonly text: string },
      | NotFound
      | WebSocketClient.WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
  expectTypeOf(
    client.mutation(clients.deleteOrFail, { id: "abc" }),
  ).toEqualTypeOf<
    Effect.Effect<
      null,
      | NotFound
      | WebSocketClient.WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
  expectTypeOf(client.action(clients.runOrFail, { id: "abc" })).toEqualTypeOf<
    Effect.Effect<
      null,
      | NotFound
      | WebSocketClient.WebSocketClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
};

const checkAuthCallbacks = (client: WebSocketClient.WebSocketClient) => {
  expectTypeOf(
    client.setAuth(
      () => Effect.flatMap(TokenProvider, (tokens) => tokens.fetch(false)),
      (authenticated) =>
        Effect.flatMap(AuthObserver, (observer) =>
          observer.notify(authenticated),
        ),
    ),
  ).toEqualTypeOf<Effect.Effect<void, never, TokenProvider | AuthObserver>>();
  expectTypeOf(
    client.setAuth(() =>
      Effect.flatMap(TokenProvider, (tokens) => tokens.fetch(false)),
    ),
  ).toEqualTypeOf<Effect.Effect<void, never, TokenProvider>>();
  expectTypeOf(
    client.setAuth(() => Effect.succeed(null), undefined),
  ).toEqualTypeOf<Effect.Effect<void>>();
  expectTypeOf(
    client.setAuth(
      () => Effect.succeed(null),
      (authenticated) =>
        Effect.flatMap(AuthObserver, (observer) =>
          observer.notify(authenticated),
        ),
    ),
  ).toEqualTypeOf<Effect.Effect<void, never, AuthObserver>>();
  expectTypeOf(
    client.setAuth(
      // @ts-expect-error Token callbacks must handle typed failures.
      // oxlint-disable-next-line effecttsgo/missing-effect-error -- The rule repeats the type error that @ts-expect-error asserts.
      () => Effect.fail("token failure"),
    ),
  ).toBeObject();
  expectTypeOf(
    client.setAuth(
      () => Effect.succeed(null),
      // @ts-expect-error Observer callbacks must handle typed failures.
      // oxlint-disable-next-line effecttsgo/missing-effect-error -- The rule repeats the type error that @ts-expect-error asserts.
      () => Effect.fail("observer failure"),
    ),
  ).toBeObject();
};
export default Test.root("WebSocketClient")(function* () {
  yield* Test.fn("preserves generic arguments, results, and error channels")(
    () => {
      expectTypeOf(checkFunctionCalls).toBeFunction();
    },
  );

  yield* Test.fn(
    "infers auth callback dependencies and requires handled errors",
  )(() => {
    expectTypeOf(checkAuthCallbacks).toBeFunction();
  });

  yield* Test.fn(
    "distinguishes WebSocketClientError from an independently declared error with the same shape",
  )(() => {
    class OtherError extends Schema.TaggedError<OtherError>()(
      "WebSocketClientError",
      { cause: Schema.Defect() },
    ) {}
    const fields = { cause: new Error("connection closed") };
    expectTypeOf(WebSocketClient.WebSocketClientError).toBeConstructibleWith(
      fields,
    );
    expectTypeOf(
      WebSocketClient.WebSocketClientError.make(fields),
    ).toEqualTypeOf<WebSocketClient.WebSocketClientError>();
    expectTypeOf<OtherError>().not.toExtend<WebSocketClient.WebSocketClientError>();
  });

  yield* Test.test(
    "recognizes WebSocketClientError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof WebSocketClient>("WebSocketClient");
    yield* RuntimeMarker.verify({
      original: WebSocketClient.WebSocketClientError,
      copy: copy.WebSocketClientError,
      typeId: "~@confect/js/WebSocketClient/WebSocketClientError",
      fields: { cause: new Error("connection closed") },
      wire: {
        _tag: "WebSocketClientError",
        cause: { name: "Error", message: "connection closed" },
      },
    });
  });
});
