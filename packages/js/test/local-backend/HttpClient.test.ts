import * as Array from "effect/Array";
import { FunctionSpec, Ref } from "@confect/core";
import * as CodecError from "@confect/js/CodecError";
import * as HttpClient from "@confect/js/HttpClient";
import { expectTypeOf } from "expect-type";
import { Assert, Test, TestServices, Spy } from "effect/testing";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import refs from "confect-local-backend/refs";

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
const clientLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { client } = yield* LocalBackend.LocalBackend;
    return HttpClient.layer(client.url, { logger: false });
  }),
);

const operations = [
  {
    name: "query",
    run: (client: HttpClient.HttpClient, failure?: "typed" | "unknown") =>
      client.query(query, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
  {
    name: "mutation",
    run: (client: HttpClient.HttpClient, failure?: "typed" | "unknown") =>
      client.mutation(mutation, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
  {
    name: "action",
    run: (client: HttpClient.HttpClient, failure?: "typed" | "unknown") =>
      client.action(action, {
        value: 42,
        ...(failure !== undefined && { failure }),
      }),
  },
];

const returns = () => Schema.FiniteFromString;

export default Test.root({ label: "HttpClient", layer: TestServices.live })(
  function* () {
    yield* Test.suite({
      label: "HttpClient against Convex",
      shared: LocalBackend.layer,
      layer: clientLayer,
    })(function* () {
      for (const operation of operations) {
        yield* Test.test(
          `${operation.name} encodes arguments, decodes results, and traces each execution`,
        )(function* () {
          const client = yield* HttpClient.HttpClient;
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
              `HttpClient.${operation.name}`,
              `HttpClient.${operation.name}`,
            ],
          );
          const [parent, ...children] = Array.map(
            Spy.calls(span),
            ({ result }) => Result.getOrThrow(result),
          );
          for (const child of children) {
            Assert.strictEquals(Option.getOrThrow(child.parent), parent);
            Assert.hasTag(child.status, "Ended");
            Assert.isExitSuccess(child.status.exit);
          }
          Assert.notStrictEquals(children[0], children[1]);
        });
      }

      for (const operation of operations) {
        yield* Test.test(
          `${operation.name} distinguishes declared errors from unknown backend errors`,
        )(function* () {
          const client = yield* HttpClient.HttpClient;
          const tracer = yield* Tracer.Tracer;
          const span = Spy.make(tracer.span.bind(tracer));
          const typed = yield* operation
            .run(client, "typed")
            .pipe(Effect.flip, Effect.withTracer(Tracer.make({ span })));
          Assert.equals(
            Array.map(Spy.args(span), ([options]) => options.name),
            [`HttpClient.${operation.name}`],
          );
          const child = Result.getOrThrow(Spy.calls(span)[0].result);
          Assert.defined(child);
          Assert.hasTag(child.status, "Ended");
          Assert.isExitFailure(child.status.exit);
          Assert.equals(typed, MissingValue.make({ caseId: "echo" }));
          const unknown = yield* Effect.flip(operation.run(client, "unknown"));
          Assert.instanceOf(unknown, HttpClient.HttpClientError);
        });
      }

      yield* Test.test("supports omitted arguments for all request types")(
        function* () {
          const client = yield* HttpClient.HttpClient;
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

      yield* Test.test(
        "keeps HTTP mutation codecs and errors when bypassing the queue",
      )(function* () {
        const client = yield* HttpClient.HttpClient;
        const options = { skipQueue: true };
        const bypassed = yield* client.mutation(
          mutation,
          { value: 42 },
          options,
        );
        Assert.strictEquals(bypassed, 42);
        const noArgs = Ref.make(
          "clients",
          FunctionSpec.publicMutation({
            name: "echoMutation",
            returns: () => Schema.FiniteFromString,
          }),
        );
        const implicitArgs = yield* client.mutation(noArgs, undefined, options);
        Assert.strictEquals(implicitArgs, 0);
        const emptyArgs = yield* client.mutation(noArgs, {}, options);
        Assert.strictEquals(emptyArgs, 0);
        const typed = yield* Effect.flip(
          client.mutation(mutation, { value: 42, failure: "typed" }, options),
        );
        Assert.equals(typed, MissingValue.make({ caseId: "echo" }));
        const unknown = yield* Effect.flip(
          client.mutation(mutation, { value: 42, failure: "unknown" }, options),
        );
        Assert.instanceOf(unknown, HttpClient.HttpClientError);
      });

      yield* Test.test("reports argument and return codec failures")(
        function* () {
          const client = yield* HttpClient.HttpClient;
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

      yield* Test.test("defers backend mutations until the effect executes")(
        function* () {
          const client = yield* HttpClient.HttpClient;
          const caseId = "http-laziness";
          yield* client.mutation(refs.public.clients.write, {
            caseId,
            value: "before",
          });
          const request = client.mutation(refs.public.clients.write, {
            caseId,
            value: "after",
          });
          const before = yield* client.query(refs.public.clients.read, {
            caseId,
          });
          Assert.strictEquals(before, "before");
          yield* request;
          const after = yield* client.query(refs.public.clients.read, {
            caseId,
          });
          Assert.strictEquals(after, "after");
          yield* client.mutation(refs.public.clients.write, {
            caseId,
            value: null,
          });
        },
      );

      yield* Test.test(
        "exposes the URL and applies auth changes only when executed",
      )(function* () {
        const client = yield* HttpClient.HttpClient;
        const { client: backend } = yield* LocalBackend.LocalBackend;
        Assert.strictEquals(client.url, backend.url);
        const setAuth = client.setAuth("invalid-token");
        const beforeAuth = yield* client.query(query, { value: 42 });
        Assert.strictEquals(beforeAuth, 42);

        yield* setAuth;
        const clearAuth = client.clearAuth;
        const rejected = yield* Effect.flip(client.query(query, { value: 42 }));
        Assert.instanceOf(rejected, HttpClient.HttpClientError);

        yield* clearAuth;
        const afterClear = yield* client.query(query, { value: 42 });
        Assert.strictEquals(afterClear, 42);
      });
    });
  },
);
