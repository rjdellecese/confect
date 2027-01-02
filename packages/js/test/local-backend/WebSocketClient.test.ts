import * as Array from "effect/Array";
import { FunctionSpec, Ref } from "@confect/core";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { expectTypeOf } from "expect-type";
import { Assert, Test, TestServices, Spy } from "effect/testing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as LocalBackend from "confect-local-backend/LocalBackend";

class MissingValue extends Schema.TaggedError<MissingValue>()("MissingValue", {
  caseId: Schema.String,
}) {}

const echoDefinition = {
  args: () => ({
    value: Schema.FiniteFromString,
    failure: Schema.optional(Schema.Literals(["typed", "unknown"])),
  }),
  returns: () => Schema.FiniteFromString,
  error: () => MissingValue,
};
const query = Ref.make(
  "clients",
  FunctionSpec.publicQuery({
    ...echoDefinition,
    name: "echoQuery",
  }),
);
const mutation = Ref.make(
  "clients",
  FunctionSpec.publicMutation({
    ...echoDefinition,
    name: "echoMutation",
  }),
);
const action = Ref.make(
  "clients",
  FunctionSpec.publicAction({
    ...echoDefinition,
    name: "echoAction",
  }),
);
const read = Ref.make(
  "clients",
  FunctionSpec.publicQuery({
    name: "read",
    args: () => ({ caseId: Schema.String }),
    returns: () => Schema.FiniteFromString,
    error: () => MissingValue,
  }),
);
const write = Ref.make(
  "clients",
  FunctionSpec.publicMutation({
    name: "write",
    args: () => ({
      caseId: Schema.String,
      value: Schema.NullOr(Schema.String),
    }),
    returns: () => Schema.Null,
  }),
);

const clientLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { client } = yield* LocalBackend.LocalBackend;
    return WebSocketClient.layer(client.url, { logger: false });
  }),
);

const operations = [
  {
    name: "query",
    run: (
      client: WebSocketClient.WebSocketClient,
      failure?: "typed" | "unknown",
    ) =>
      client.query(query, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
  {
    name: "mutation",
    run: (
      client: WebSocketClient.WebSocketClient,
      failure?: "typed" | "unknown",
    ) =>
      client.mutation(mutation, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
  {
    name: "action",
    run: (
      client: WebSocketClient.WebSocketClient,
      failure?: "typed" | "unknown",
    ) =>
      client.action(action, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
];

class TokenProvider extends Context.Service<
  TokenProvider,
  {
    readonly fetch: (refresh: boolean) => Effect.Effect<null | undefined>;
  }
>()("@confect/js/test/local-backend/WebSocketClient.test/TokenProvider") {}

class AuthObserver extends Context.Service<
  AuthObserver,
  {
    readonly notify: (authenticated: boolean) => Effect.Effect<void>;
  }
>()("@confect/js/test/local-backend/WebSocketClient.test/AuthObserver") {}

const returns = () => Schema.FiniteFromString;

export default Test.root({
  label: "WebSocketClient",
  layer: TestServices.live,
})(function* () {
  yield* Test.suite({
    label: "WebSocketClient against Convex",
    shared: LocalBackend.layer,
    layer: clientLayer,
  })(function* () {
    for (const operation of operations) {
      yield* Test.test(
        `${operation.name} encodes arguments, decodes results, and traces each execution`,
      )(function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const tracer = yield* Tracer.Tracer;
        const span = Spy.make(tracer.span.bind(tracer));
        const request = operation.run(client);
        Assert.equals(Spy.args(span), []);
        const results = yield* Effect.all([request, request], {
          concurrency: 1,
        }).pipe(
          Effect.withSpan("caller"),
          Effect.withTracer(Tracer.make({ span })),
        );
        Assert.equals(results, [42, 42]);
        Assert.equals(
          Array.map(Spy.args(span), ([options]) => options.name),
          [
            "caller",
            `WebSocketClient.${operation.name}`,
            `WebSocketClient.${operation.name}`,
          ],
        );
      });
    }

    for (const operation of operations) {
      yield* Test.test(
        `${operation.name} distinguishes declared errors from unknown backend errors`,
      )(function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const typed = yield* Effect.flip(operation.run(client, "typed"));
        Assert.equals(typed, MissingValue.make({ caseId: "echo" }));
        const unknown = yield* Effect.flip(operation.run(client, "unknown"));
        Assert.instanceOf(unknown, WebSocketClient.WebSocketClientError);
      });
    }

    yield* Test.test("supports omitted arguments for all request types")(
      function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const noArgsQueryRef = Ref.make(
          "clients",
          FunctionSpec.publicQuery({ name: "echoQuery", returns }),
        );
        const noArgsMutationRef = Ref.make(
          "clients",
          FunctionSpec.publicMutation({
            name: "echoMutation",
            returns,
          }),
        );
        const noArgsActionRef = Ref.make(
          "clients",
          FunctionSpec.publicAction({ name: "echoAction", returns }),
        );
        type NoArgsRef =
          | typeof noArgsQueryRef
          | typeof noArgsMutationRef
          | typeof noArgsActionRef;
        expectTypeOf<Ref.Error<NoArgsRef>>().toEqualTypeOf<never>();
        expectTypeOf<Ref.Returns<NoArgsRef>>().toEqualTypeOf<number>();
        const results = yield* Effect.all(
          [
            client.query(noArgsQueryRef),
            client.mutation(noArgsMutationRef),
            client.action(noArgsActionRef),
          ],
          { concurrency: 1 },
        );
        Assert.equals(results, [0, 0, 0]);
      },
    );

    yield* Test.test("reports argument and return codec failures")(
      function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const invalidArgs = Ref.make(
          "clients",
          FunctionSpec.publicQuery({
            name: "echoQuery",
            args: () => ({ value: Schema.String.check(Schema.isNonEmpty()) }),
            returns: () => Schema.String,
          }),
        );
        const encoding = yield* Effect.flip(
          client.query(invalidArgs, { value: "" }),
        );
        Assert.ok(CodecError.ArgsEncodingError.is(encoding));
        Assert.strictEquals(encoding.functionName, "clients:echoQuery");
        Assert.instanceOf(encoding.cause, Schema.SchemaError);
        Assert.match(
          encoding.message,
          /^Could not encode the arguments of clients:echoQuery:\n\n\S/,
        );
        const invalidReturns = Ref.make(
          "clients",
          FunctionSpec.publicQuery({
            name: "echoQuery",
            args: () => ({ value: Schema.String }),
            returns: () => Schema.FiniteFromString,
          }),
        );
        const decoding = yield* Effect.flip(
          client.query(invalidReturns, { value: "not a number" }),
        );
        Assert.ok(CodecError.ReturnsDecodingError.is(decoding));
        Assert.strictEquals(decoding.functionName, "clients:echoQuery");
        Assert.instanceOf(decoding.cause, Schema.SchemaError);
        Assert.match(
          decoding.message,
          /^Could not decode the result of clients:echoQuery:\n\n\S/,
        );
      },
    );

    yield* Test.test(
      "keeps a subscription alive across backend and decoding errors",
    )(function* () {
      const client = yield* WebSocketClient.WebSocketClient;
      const caseId = "websocket-recovery";
      yield* client.mutation(write, { caseId, value: null });
      const updates =
        yield* Queue.unbounded<
          Result.Result<
            number,
            | MissingValue
            | WebSocketClient.WebSocketClientError
            | CodecError.ArgsEncodingError
            | CodecError.ReturnsDecodingError
          >
        >();
      const subscription = yield* client
        .reactiveQueryResult(read, { caseId })
        .pipe(
          Stream.take(4),
          Stream.runForEach((result) => Queue.offer(updates, result)),
          Effect.forkChild,
        );
      const missing = yield* Queue.take(updates);
      const missingIsFailure = Result.isFailure(missing);
      Assert.ok(missingIsFailure);
      Assert.equals(missing.failure, MissingValue.make({ caseId }));

      yield* client.mutation(write, { caseId, value: "42" });
      const firstUpdate = yield* Queue.take(updates);
      Assert.equals(firstUpdate, Result.succeed(42));
      yield* client.mutation(write, { caseId, value: "not a number" });
      const malformed = yield* Queue.take(updates);
      const malformedIsFailure = Result.isFailure(malformed);
      Assert.ok(malformedIsFailure);
      Assert.isTrue(CodecError.ReturnsDecodingError.is(malformed.failure));
      yield* client.mutation(write, { caseId, value: "43" });
      const recovered = yield* Queue.take(updates);
      Assert.equals(recovered, Result.succeed(43));
      yield* Fiber.join(subscription);
      yield* client.mutation(write, { caseId, value: null });
    });

    yield* Test.test(
      "resolves a mutation before subscribers see the result that includes it",
    )(function* () {
      const client = yield* WebSocketClient.WebSocketClient;
      const caseId = "websocket-mutation-order";
      yield* client.mutation(write, { caseId, value: "1" });
      let resolved = false;
      const updates = yield* Queue.unbounded<{
        readonly value: number;
        readonly resolved: boolean;
      }>();
      const subscription = yield* client.reactiveQuery(read, { caseId }).pipe(
        Stream.take(2),
        Stream.runForEach((value) => Queue.offer(updates, { value, resolved })),
        Effect.forkChild,
      );
      const before = yield* Queue.take(updates);
      Assert.equals(before, { value: 1, resolved: false });

      yield* client.mutation(write, { caseId, value: "2" });
      resolved = true;

      const written = yield* Queue.take(updates);
      Assert.equals(written, { value: 2, resolved: true });
      yield* Fiber.join(subscription);
      yield* client.mutation(write, { caseId, value: null });
    });

    yield* Test.test("fails reactiveQuery on a declared backend error")(
      function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const caseId = "websocket-missing";
        yield* client.mutation(write, { caseId, value: null });
        const result = yield* client
          .reactiveQuery(read, { caseId })
          .pipe(Stream.runCollect, Effect.flip);
        Assert.equals(result, MissingValue.make({ caseId }));
      },
    );

    yield* Test.test("wraps undeclared subscription errors")(function* () {
      const client = yield* WebSocketClient.WebSocketClient;
      const result = yield* client
        .reactiveQuery(query, { value: 42, failure: "unknown" })
        .pipe(Stream.runCollect, Effect.flip);
      Assert.instanceOf(result, WebSocketClient.WebSocketClientError);
    });

    yield* Test.test("captures auth callback services for each registration")(
      function* () {
        const client = yield* WebSocketClient.WebSocketClient;
        const calls = yield* Queue.unbounded<{
          registration: number;
          refresh: boolean;
        }>();
        const changes = yield* Queue.unbounded<boolean>();
        const register = client.setAuth(
          ({ forceRefreshToken }) =>
            Effect.flatMap(TokenProvider, (tokens) =>
              tokens.fetch(forceRefreshToken),
            ),
          (authenticated) =>
            Effect.flatMap(AuthObserver, (observer) =>
              observer.notify(authenticated),
            ),
        );
        const initialCalls = yield* Queue.size(calls);
        Assert.strictEquals(initialCalls, 0);
        for (const registration of [1, 2]) {
          yield* register.pipe(
            Effect.provideService(TokenProvider, {
              fetch: (refresh) =>
                Queue.offer(calls, { registration, refresh }).pipe(
                  Effect.as(registration === 1 ? null : undefined),
                ),
            }),
            Effect.provideService(AuthObserver, {
              notify: (authenticated) =>
                Queue.offer(changes, authenticated).pipe(Effect.asVoid),
            }),
          );
          const initialToken = yield* Queue.take(calls);
          Assert.equals(initialToken, {
            registration,
            refresh: false,
          });
          const refreshedToken = yield* Queue.take(calls);
          Assert.equals(refreshedToken, {
            registration,
            refresh: true,
          });
          const authenticated = yield* Queue.take(changes);
          Assert.isFalse(authenticated);
          const echo = yield* client.query(query, { value: 42 });
          Assert.strictEquals(echo, 42);
        }
      },
    );

    yield* Test.test("closes the real WebSocket when the layer's scope ends")(
      function* () {
        const { client: backend } = yield* LocalBackend.LocalBackend;
        const sockets: Array<WebSocket> = [];
        class ObservedWebSocket extends WebSocket {
          constructor(url: string | URL, protocols?: string | Array<string>) {
            super(url, protocols);
            sockets.push(this);
          }
        }
        yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            WebSocketClient.layer(backend.url, {
              webSocketConstructor: ObservedWebSocket,
              logger: false,
            }),
          );
          const client = Context.get(services, WebSocketClient.WebSocketClient);
          const echo = yield* client.query(query, { value: 42 });
          Assert.strictEquals(echo, 42);
          Assert.greaterThan(sockets.length, 0);
          Assert.strictEquals(sockets.at(-1)?.readyState, WebSocket.OPEN);
        }).pipe(Effect.scoped);
        Assert.isTrue(
          Array.every(
            sockets,
            (socket) => socket.readyState === WebSocket.CLOSED,
          ),
        );
      },
    );
  });
});
