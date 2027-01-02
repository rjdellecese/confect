import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import { FunctionSpec, Ref } from "@confect/core";
import type * as CodecError from "@confect/js/CodecError";
import * as HttpClient from "@confect/js/HttpClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { refs } from "./ClientRefs";
import type { NotFound } from "./ClientRefs";

const { clients } = refs.public;

const checkFunctionCalls = (client: HttpClient.HttpClient) => {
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
      options?: { skipQueue: boolean },
    ]
  >();
  expectTypeOf(client.mutation<typeof clients.insert>).parameters.toEqualTypeOf<
    [
      ref: typeof clients.insert,
      args: { readonly text: string },
      options?: { skipQueue: boolean },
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
      | HttpClient.HttpClientError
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
      | HttpClient.HttpClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
  expectTypeOf(
    client.mutation(clients.deleteOrFail, { id: "abc" }, { skipQueue: true }),
  ).toEqualTypeOf<
    Effect.Effect<
      null,
      | NotFound
      | HttpClient.HttpClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
  expectTypeOf(client.action(clients.runOrFail, { id: "abc" })).toEqualTypeOf<
    Effect.Effect<
      null,
      | NotFound
      | HttpClient.HttpClientError
      | CodecError.ArgsEncodingError
      | CodecError.ReturnsDecodingError
    >
  >();
};
export default Test.root("HttpClient")(function* () {
  yield* Test.fn("preserves generic arguments, results, and error channels")(
    () => {
      expectTypeOf(checkFunctionCalls).toBeFunction();
    },
  );

  yield* Test.test(
    "bypasses only the opted-in mutation without changing codecs or laziness",
  )(function* () {
    const requests = yield* Queue.unbounded<{
      readonly body: BodyInit | null | undefined;
      readonly response: Deferred.Deferred<Response>;
    }>();
    const context = yield* Effect.context<never>();
    const runPromise = Effect.runPromiseWith(context);
    const fetch: typeof globalThis.fetch = Object.assign(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        Effect.gen(function* () {
          const response = yield* Deferred.make<Response>();
          yield* Queue.offer(requests, { body: init?.body, response });
          return yield* Deferred.await(response);
        }).pipe(runPromise),
      { preconnect: () => {} },
    );
    const ref = Ref.make(
      "numbers",
      FunctionSpec.publicMutation({
        name: "echo",
        args: () => ({ value: Schema.FiniteFromString }),
        returns: () => Schema.FiniteFromString,
      }),
    );
    const services = yield* Layer.build(
      HttpClient.layer("https://example-123.convex.cloud", { fetch }),
    );
    const client = Context.get(services, HttpClient.HttpClient);
    const bodySchema = Schema.fromJsonString(Schema.Unknown);
    const args = { value: 3 };
    const options = { skipQueue: true };
    const bypass = client.mutation(ref, args, options);
    const before = yield* Queue.size(requests);
    Assert.strictEquals(before, 0);

    const first = yield* client
      .mutation(ref, { value: 1 })
      .pipe(Effect.forkScoped);
    const firstRequest = yield* Queue.take(requests);
    const queued = yield* client
      .mutation(ref, { value: 2 }, { skipQueue: false })
      .pipe(Effect.forkScoped);
    yield* Effect.yieldNow;
    const immediate = yield* bypass.pipe(Effect.forkScoped);
    const immediateRequest = yield* Queue.take(requests);
    const firstBody = yield* Schema.decodeUnknownEffect(bodySchema)(
      firstRequest.body,
    );
    Assert.equals(firstBody, {
      path: "numbers:echo",
      format: "convex_encoded_json",
      args: [{ value: "1" }],
    });
    const immediateBody = yield* Schema.decodeUnknownEffect(bodySchema)(
      immediateRequest.body,
    );
    Assert.equals(immediateBody, {
      path: "numbers:echo",
      format: "convex_encoded_json",
      args: [{ value: "3" }],
    });
    yield* Deferred.succeed(
      immediateRequest.response,
      Response.json({ status: "success", value: "3" }),
    );
    const immediateResult = yield* Fiber.join(immediate);
    Assert.strictEquals(immediateResult, 3);
    const pending = yield* Queue.size(requests);
    Assert.strictEquals(pending, 0);

    yield* Deferred.succeed(
      firstRequest.response,
      Response.json({ status: "success", value: "1" }),
    );
    const firstResult = yield* Fiber.join(first);
    Assert.strictEquals(firstResult, 1);
    const queuedRequest = yield* Queue.take(requests);
    const queuedBody = yield* Schema.decodeUnknownEffect(bodySchema)(
      queuedRequest.body,
    );
    Assert.equals(queuedBody, {
      path: "numbers:echo",
      format: "convex_encoded_json",
      args: [{ value: "2" }],
    });
    yield* Deferred.succeed(
      queuedRequest.response,
      Response.json({ status: "success", value: "2" }),
    );
    const queuedResult = yield* Fiber.join(queued);
    Assert.strictEquals(queuedResult, 2);
    Assert.equals(args, { value: 3 });
    Assert.equals(options, { skipQueue: true });
  });

  yield* Test.test(
    "retains the HTTP error wire format without accepting structural substitutes",
  )(function* () {
    class OtherError extends Schema.TaggedError<OtherError>()(
      "HttpClientError",
      { cause: Schema.Unknown },
    ) {}
    expectTypeOf<OtherError>().not.toExtend<HttpClient.HttpClientError>();

    const wire = {
      _tag: "HttpClientError",
      cause: "connection closed",
    } as const;
    const error = HttpClient.HttpClientError.make({ cause: wire.cause });
    const encoded = yield* Schema.encodeEffect(HttpClient.HttpClientError)(
      error,
    );
    const decoded = yield* Schema.decodeEffect(HttpClient.HttpClientError)(
      wire,
    );
    Assert.equals(encoded, wire);
    Assert.instanceOf(decoded, HttpClient.HttpClientError);
  });

  yield* Test.test(
    "recognizes HttpClientError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof HttpClient>("HttpClient");
    yield* RuntimeMarker.verify({
      original: HttpClient.HttpClientError,
      copy: copy.HttpClientError,
      typeId: "~@confect/js/HttpClient/HttpClientError",
      fields: { cause: "connection closed" },
      wire: { _tag: "HttpClientError", cause: "connection closed" },
    });
  });
});
