import * as RuntimeMarker from "./RuntimeMarker";
import { FunctionSpec, Ref } from "@confect/core";
import { expect, expectTypeOf, it } from "@effect/vitest";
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

it("preserves generic arguments, results, and error channels", () => {
  expectTypeOf(checkFunctionCalls).toBeFunction();
});

it.effect(
  "bypasses only the opted-in mutation without changing codecs or laziness",
  () =>
    Effect.gen(function* () {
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
      expect(before).toBe(0);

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
      expect(firstBody).toEqual({
        path: "numbers:echo",
        format: "convex_encoded_json",
        args: [{ value: "1" }],
      });
      const immediateBody = yield* Schema.decodeUnknownEffect(bodySchema)(
        immediateRequest.body,
      );
      expect(immediateBody).toEqual({
        path: "numbers:echo",
        format: "convex_encoded_json",
        args: [{ value: "3" }],
      });
      yield* Deferred.succeed(
        immediateRequest.response,
        Response.json({ status: "success", value: "3" }),
      );
      const immediateResult = yield* Fiber.join(immediate);
      expect(immediateResult).toBe(3);
      const pending = yield* Queue.size(requests);
      expect(pending).toBe(0);

      yield* Deferred.succeed(
        firstRequest.response,
        Response.json({ status: "success", value: "1" }),
      );
      const firstResult = yield* Fiber.join(first);
      expect(firstResult).toBe(1);
      const queuedRequest = yield* Queue.take(requests);
      const queuedBody = yield* Schema.decodeUnknownEffect(bodySchema)(
        queuedRequest.body,
      );
      expect(queuedBody).toEqual({
        path: "numbers:echo",
        format: "convex_encoded_json",
        args: [{ value: "2" }],
      });
      yield* Deferred.succeed(
        queuedRequest.response,
        Response.json({ status: "success", value: "2" }),
      );
      const queuedResult = yield* Fiber.join(queued);
      expect(queuedResult).toBe(2);
      expect(args).toEqual({ value: 3 });
      expect(options).toEqual({ skipQueue: true });
    }),
);

it.effect(
  "retains the HTTP error wire format without accepting structural substitutes",
  () =>
    Effect.gen(function* () {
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
      expect(encoded).toEqual(wire);
      expect(decoded).toBeInstanceOf(HttpClient.HttpClientError);
    }),
);

it.effect(
  "recognizes HttpClientError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/js/HttpClient"),
      );
      yield* RuntimeMarker.verify({
        original: HttpClient.HttpClientError,
        copy: copy.HttpClientError,
        typeId: "~@confect/js/HttpClient/HttpClientError",
        fields: { cause: "connection closed" },
        wire: { _tag: "HttpClientError", cause: "connection closed" },
      });
    }),
);
