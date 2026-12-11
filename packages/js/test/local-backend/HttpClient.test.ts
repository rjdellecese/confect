import * as Array from "effect/Array";
import { FunctionSpec, Ref } from "@confect/core";
import * as CodecError from "@confect/js/CodecError";
import * as HttpClient from "@confect/js/HttpClient";
import { assert, expect, expectTypeOf, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import { vi } from "vitest";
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

layer(LocalBackend.layer, {
  excludeTestServices: true,
  timeout: "120 seconds",
})("HttpClient against Convex", (backendIt) => {
  backendIt.layer(clientLayer, { buildPerTest: true })((it) => {
    it.effect.each(operations)(
      "$name encodes arguments, decodes results, and traces each execution",
      (operation) =>
        Effect.gen(function* () {
          const client = yield* HttpClient.HttpClient;
          const tracer = yield* Tracer.Tracer;
          const span = vi.fn<typeof tracer.span>(tracer.span.bind(tracer));
          const request = operation.run(client);
          expect(span).not.toHaveBeenCalled();
          const results = yield* Effect.all([request, request], {
            concurrency: 1,
          }).pipe(
            Effect.withSpan("caller"),
            Effect.withTracer(Tracer.make({ span })),
          );
          expect(results).toEqual([42, 42]);
          expect(
            Array.map(span.mock.calls, ([options]) => options.name),
          ).toEqual([
            "caller",
            `HttpClient.${operation.name}`,
            `HttpClient.${operation.name}`,
          ]);
          const [parent, ...children] = Array.flatMap(
            span.mock.results,
            (result) => (result.type === "return" ? [result.value] : []),
          );
          for (const child of children) {
            expect(Option.getOrThrow(child.parent)).toBe(parent);
            assert(child.status._tag === "Ended");
            expect(Exit.isSuccess(child.status.exit)).toBe(true);
          }
          expect(children[0]).not.toBe(children[1]);
        }),
    );

    it.effect.each(operations)(
      "$name distinguishes declared errors from unknown backend errors",
      (operation) =>
        Effect.gen(function* () {
          const client = yield* HttpClient.HttpClient;
          const tracer = yield* Tracer.Tracer;
          const span = vi.fn<typeof tracer.span>(tracer.span.bind(tracer));
          const typed = yield* operation
            .run(client, "typed")
            .pipe(Effect.flip, Effect.withTracer(Tracer.make({ span })));
          expect(
            Array.map(span.mock.calls, ([options]) => options.name),
          ).toEqual([`HttpClient.${operation.name}`]);
          const child = span.mock.results[0]?.value;
          assert(child !== undefined);
          assert(child.status._tag === "Ended");
          expect(Exit.isFailure(child.status.exit)).toBe(true);
          expect(typed).toEqual(MissingValue.make({ caseId: "echo" }));
          const unknown = yield* Effect.flip(operation.run(client, "unknown"));
          expect(unknown).toBeInstanceOf(HttpClient.HttpClientError);
        }),
    );

    it.effect("supports omitted arguments for all request types", () =>
      Effect.gen(function* () {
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
        expect(results).toEqual([0, 0, 0]);
      }),
    );

    it.effect(
      "keeps HTTP mutation codecs and errors when bypassing the queue",
      () =>
        Effect.gen(function* () {
          const client = yield* HttpClient.HttpClient;
          const options = { skipQueue: true };
          const bypassed = yield* client.mutation(
            mutation,
            { value: 42 },
            options,
          );
          expect(bypassed).toBe(42);
          const noArgs = Ref.make(
            "clients",
            FunctionSpec.publicMutation({
              name: "echoMutation",
              returns: () => Schema.FiniteFromString,
            }),
          );
          const implicitArgs = yield* client.mutation(
            noArgs,
            undefined,
            options,
          );
          expect(implicitArgs).toBe(0);
          const emptyArgs = yield* client.mutation(noArgs, {}, options);
          expect(emptyArgs).toBe(0);
          const typed = yield* Effect.flip(
            client.mutation(mutation, { value: 42, failure: "typed" }, options),
          );
          expect(typed).toEqual(MissingValue.make({ caseId: "echo" }));
          const unknown = yield* Effect.flip(
            client.mutation(
              mutation,
              { value: 42, failure: "unknown" },
              options,
            ),
          );
          expect(unknown).toBeInstanceOf(HttpClient.HttpClientError);
        }),
    );

    it.effect("reports argument and return codec failures", () =>
      Effect.gen(function* () {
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
        assert(CodecError.ArgsEncodingError.is(encoding));
        expect(encoding.functionName).toBe("clients:echoQuery");
        expect(encoding.cause).toBeInstanceOf(Schema.SchemaError);
        expect(encoding.message).toMatch(
          /^Could not encode the arguments of clients:echoQuery:\n\n {2}/,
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
        assert(CodecError.ReturnsDecodingError.is(decoding));
        expect(decoding.functionName).toBe("clients:echoQuery");
        expect(decoding.cause).toBeInstanceOf(Schema.SchemaError);
        expect(decoding.message).toMatch(
          /^Could not decode the result of clients:echoQuery:\n\n {2}/,
        );
      }),
    );

    it.effect("defers backend mutations until the effect executes", () =>
      Effect.gen(function* () {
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
        expect(before).toBe("before");
        yield* request;
        const after = yield* client.query(refs.public.clients.read, {
          caseId,
        });
        expect(after).toBe("after");
        yield* client.mutation(refs.public.clients.write, {
          caseId,
          value: null,
        });
      }),
    );

    it.effect(
      "exposes the URL and applies auth changes only when executed",
      () =>
        Effect.gen(function* () {
          const client = yield* HttpClient.HttpClient;
          const { client: backend } = yield* LocalBackend.LocalBackend;
          expect(client.url).toBe(backend.url);
          const setAuth = client.setAuth("invalid-token");
          const beforeAuth = yield* client.query(query, { value: 42 });
          expect(beforeAuth).toBe(42);

          yield* setAuth;
          const clearAuth = client.clearAuth;
          const rejected = yield* Effect.flip(
            client.query(query, { value: 42 }),
          );
          expect(rejected).toBeInstanceOf(HttpClient.HttpClientError);

          yield* clearAuth;
          const afterClear = yield* client.query(query, { value: 42 });
          expect(afterClear).toBe(42);
        }),
    );
  });
});
