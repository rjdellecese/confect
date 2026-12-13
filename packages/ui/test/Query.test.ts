import { FunctionSpec, Ref } from "@confect/core";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { assert, expect, expectTypeOf, layer, test } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as TestClock from "effect/testing/TestClock";
import * as Component from "effect/ui/Component";
import * as Query_ from "effect/ui/Query";
import * as Locator from "effect/ui/testing/Locator";
import * as Play from "effect/ui/testing/Play";
import * as TestHost from "effect/ui/testing/TestHost";
import * as TestQuery from "effect/ui/testing/TestQuery";
import * as Query from "@confect/ui/Query";
import * as TestClient from "./TestClient";

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  folder: Schema.String,
}) {}

const listRef = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "list",
    args: () => ({ folder: Schema.String }),
    returns: () => Schema.Array(Schema.String),
    error: () => NotFound,
  }),
);

export class ListNotes extends Query.Service<ListNotes>()(
  "notes/list",
  listRef,
) {}

class ListNotesBriefly extends Query.Service<ListNotesBriefly>()(
  "notes/listBriefly",
  listRef,
  { idleTimeToLive: "10 seconds" },
) {}

class CountNotesAfter extends Query.Service<CountNotesAfter>()(
  "notes/countAfter",
  Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "countAfter",
      args: () => ({ revision: Schema.Union([Schema.String, Schema.BigInt]) }),
      returns: () => Schema.Finite,
    }),
  ),
) {}

class FindNote extends Query.Service<FindNote>()(
  "notes/find",
  Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "find",
      args: () => ({
        digest: Schema.instanceOf(ArrayBuffer),
        version: Schema.FiniteFromString,
      }),
      returns: () => Schema.String,
    }),
  ),
) {}

const Folder = Component.define({
  name: "Folder",
  props: Schema.Struct({ folder: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    notes: {
      query: ListNotes,
      args: ({ props }) => ({ folder: props.folder }),
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.el("p").children(
      AsyncResult.match(h.queries.notes, {
        onInitial: () => "loading",
        onFailure: () => "failed",
        onSuccess: ({ value }) => Array.join(value, ", "),
      }),
    ),
});

const queries = Layer.mergeAll(
  ListNotes.layer,
  ListNotesBriefly.layer,
  CountNotesAfter.layer,
  FindNote.layer,
).pipe(Layer.provideMerge(TestClient.layer));

type Failure =
  | NotFound
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

test("Service takes its argument, result, and error types from the ref", () => {
  expectTypeOf<Parameters<typeof ListNotes.get>>().toEqualTypeOf<
    [args: { readonly folder: string }]
  >();
  expectTypeOf<ReturnType<typeof ListNotes.get>>().toEqualTypeOf<
    Effect.Effect<ReadonlyArray<string>, Failure, ListNotes | Query_.Cache>
  >();
  expectTypeOf<typeof ListNotes.layer>().toEqualTypeOf<
    Layer.Layer<ListNotes, never, WebSocketClient.WebSocketClient>
  >();
  expectTypeOf<Query.Error<typeof listRef>>().toEqualTypeOf<Failure>();
});

test("Service accepts only public Confect query refs", () => {
  expectTypeOf(Query.Service<unknown>())
    .parameter(1)
    .toEqualTypeOf<Ref.AnyConfectPublicQuery>();
});

test("patch and patchAll preserve the QueryPatch prototype and Effect UI targeting", () => {
  const inbox = { folder: "inbox" };
  const patches = [
    ListNotes.patch(inbox, (notes) => [...notes, "new"]),
    ListNotes.patchAll((notes, { folder }) => [...notes, folder]),
  ];
  for (const patch of patches) {
    expect(patch.constructor.name).toBe("QueryPatchProto");
  }
  expect(Query_.applyPatches(patches, ListNotes, inbox, [])).toEqual([
    "new",
    "inbox",
  ]);
  expect(
    Query_.applyPatches(patches, ListNotes, { folder: "archive" }, []),
  ).toEqual(["archive"]);
});

test("entry rejects invalid arguments before it can subscribe", () => {
  const ref = Ref.make(
    "notes",
    FunctionSpec.publicQuery({
      name: "search",
      args: () => ({ text: Schema.String.check(Schema.isNonEmpty()) }),
      returns: () => Schema.Array(Schema.String),
    }),
  );
  class Search extends Query.Service<Search>()("notes/search", ref) {}
  const invalid = { text: "" };
  expect(Result.isFailure(Schema.encodeResult(ref.args)(invalid))).toBe(true);
  expect(() => Search.entry(invalid)).toThrow("the args don't encode");
});

test("Service exposes only retention, not persistence of predictions", () => {
  expectTypeOf<keyof Query.Options>().toEqualTypeOf<"idleTimeToLive">();
});

layer(Layer.merge(queries, TestQuery.layer()), { buildPerTest: true })(
  "Service",
  (it) => {
    it.effect("shares one subscription per arguments", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(["a"]));

        const first = yield* ListNotes.get({ folder: "inbox" });
        const second = yield* ListNotes.get({ folder: "inbox" });
        const calls = yield* client.calls;
        yield* ListNotes.get({ folder: "archive" });
        const open = yield* client.openSubscriptions;

        expect(first).toEqual(["a"]);
        expect(second).toEqual(["a"]);
        expect(calls).toEqual([
          {
            method: "reactiveQuery",
            name: "notes:list",
            args: { folder: "inbox" },
          },
        ]);
        expect(open).toBe(2);
      }),
    );

    it.effect("keys subscriptions by arguments JSON cannot hold", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(3));

        yield* CountNotesAfter.get({ revision: 1n });
        yield* CountNotesAfter.get({ revision: 1n });
        yield* CountNotesAfter.get({ revision: 2n });
        const calls = yield* client.calls;

        expect(calls).toEqual([
          {
            method: "reactiveQuery",
            name: "notes:countAfter",
            args: { revision: 1n },
          },
          {
            method: "reactiveQuery",
            name: "notes:countAfter",
            args: { revision: 2n },
          },
        ]);
      }),
    );

    it.effect("keeps string and bigint revisions in distinct entries", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(3));
        const text = { revision: "1" };
        const integer = { revision: 1n };

        yield* CountNotesAfter.get(text);
        yield* CountNotesAfter.get(integer);
        const open = yield* client.openSubscriptions;

        const codec = Schema.toCodecJson(CountNotesAfter.args);
        const encodedText = yield* Schema.encodeEffect(codec)(text);
        const encodedInteger = yield* Schema.encodeEffect(codec)(integer);
        const decodedText = yield* Schema.decodeEffect(codec)(encodedText);
        const decodedInteger =
          yield* Schema.decodeEffect(codec)(encodedInteger);

        expect(open).toBe(2);
        expect(encodedText).toEqual(text);
        expect(encodedInteger).toEqual({
          revision: { $integer: "AQAAAAAAAAA=" },
        });
        expect(decodedText).toEqual(text);
        expect(decodedInteger).toEqual(integer);
      }),
    );

    it.effect("keys binary arguments by their bytes", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed("note"));
        const args = { digest: new Uint8Array([1, 2]).buffer, version: 3 };
        const codec = Schema.toCodecJson(FindNote.args);
        const encoded = yield* Schema.encodeEffect(codec)(args);
        const decoded = yield* Schema.decodeEffect(codec)(encoded);

        yield* FindNote.get(args);
        yield* FindNote.get(decoded);
        yield* FindNote.get({
          digest: new Uint8Array([2, 1]).buffer,
          version: 3,
        });
        const open = yield* client.openSubscriptions;

        expect(encoded).toEqual({ digest: { $bytes: "AQI=" }, version: "3" });
        expect(decoded).toEqual(args);
        expect(open).toBe(2);
      }),
    );

    it.effect("serves later pushes from the open subscription", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(["a"]));
        yield* ListNotes.get({ folder: "inbox" });

        yield* client.push(Result.succeed(["a", "b"]));
        yield* TestClient.flush;
        const latest = yield* ListNotes.get({ folder: "inbox" });
        const calls = yield* client.calls;

        expect(latest).toEqual(["a", "b"]);
        expect(calls).toHaveLength(1);
      }),
    );

    it.effect("fails with the error the ref declares", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.fail({ _tag: "NotFound", folder: "inbox" }));

        const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

        expect(error).toEqual(NotFound.make({ folder: "inbox" }));
      }),
    );

    it.effect("does not retry a failed entry when another watcher joins", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        const args = { folder: "inbox" };
        yield* client.push(Result.fail({ _tag: "NotFound", ...args }));
        const watch = ListNotes.changes(args);
        const pull = yield* Stream.toPull(
          watch.pipe(Stream.filter(AsyncResult.isFailure)),
        );
        yield* pull;
        yield* client.push(Result.succeed(["a"]));
        const joined = yield* Stream.runHead(watch);
        expect(joined).toMatchObject({
          _tag: "Some",
          value: { _tag: "Failure" },
        });
        const beforeRetry = yield* client.calls;
        const notes = yield* ListNotes.get(args);
        const afterRetry = yield* client.calls;
        expect(beforeRetry).toHaveLength(1);
        expect(notes).toEqual(["a"]);
        expect(afterRetry).toHaveLength(2);
      }),
    );

    it.effect("fails with the client's transport error", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        const transport = WebSocketClient.WebSocketClientError.make({
          cause: "offline",
        });
        yield* client.push(Result.fail(transport));

        const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

        expect(error).toBe(transport);
      }),
    );

    it.effect(
      "fails with a ReturnsDecodingError when a result does not decode",
      () =>
        Effect.gen(function* () {
          const client = yield* TestClient.TestClient;
          yield* client.push(Result.succeed([1]));

          const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

          assert(CodecError.ReturnsDecodingError.is(error));
          expect(error.functionName).toBe("notes:list");
        }),
    );

    it.effect("closes the subscription after idleTimeToLive", () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(["a"]));
        yield* ListNotesBriefly.get({ folder: "inbox" });
        const openBefore = yield* client.openSubscriptions;

        yield* TestClient.flush;
        yield* TestClock.adjust("10 seconds");
        yield* TestClient.flush;
        const openAfter = yield* client.openSubscriptions;

        expect(openBefore).toBe(1);
        expect(openAfter).toBe(0);
      }),
    );

    it.effect("encodes every failure as JSON for hydration", () =>
      Effect.gen(function* () {
        const codec = Schema.toCodecJson(ListNotes.error);
        const notFound = NotFound.make({ folder: "inbox" });
        const decoding = CodecError.ReturnsDecodingError.make({
          functionName: "notes:list",
          cause: yield* Effect.flip(
            Schema.decodeUnknownEffect(Schema.String)(1),
          ),
        });

        const encodedNotFound = yield* Schema.encodeEffect(codec)(notFound);
        const decodedNotFound =
          yield* Schema.decodeEffect(codec)(encodedNotFound);
        const encodedDecoding = yield* Schema.encodeEffect(codec)(decoding);
        const decodedDecoding =
          yield* Schema.decodeEffect(codec)(encodedDecoding);

        expect(encodedNotFound).toEqual({ _tag: "NotFound", folder: "inbox" });
        expect(decodedNotFound).toEqual(notFound);
        expect(encodedDecoding).toEqual({
          _tag: "ReturnsDecodingError",
          functionName: "notes:list",
          cause: { message: decoding.cause.message },
        });
        assert(CodecError.ReturnsDecodingError.is(decodedDecoding));
        expect(decodedDecoding.message).toBe(decoding.message);
      }),
    );
  },
);

layer(queries.pipe(Layer.provideMerge(TestHost.layer())), {
  buildPerTest: true,
})("Service in a component", (it) => {
  it.effect("re-renders a watching component on each push", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      const play = yield* Play.make(Folder, { folder: "inbox" });
      yield* play.expect(Locator.tag("p")).toHaveText("loading");

      yield* client.push(Result.succeed(["a"]));
      yield* play.expect(Locator.tag("p")).toHaveText("a");

      yield* client.push(Result.succeed(["a", "b"]));
      yield* play.expect(Locator.tag("p")).toHaveText("a, b");
      const open = yield* client.openSubscriptions;

      expect(open).toBe(1);
    }),
  );

  it.effect("keeps a failure until the entry is requested again", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      const play = yield* Play.make(Folder, { folder: "inbox" });
      yield* client.push(Result.fail({ _tag: "NotFound", folder: "inbox" }));
      yield* play.expect(Locator.tag("p")).toHaveText("failed");
      const openAfterFailure = yield* client.openSubscriptions;

      yield* client.push(Result.succeed(["a"]));
      yield* TestClient.flush;
      yield* play.expect(Locator.tag("p")).toHaveText("failed");

      const remounted = yield* Play.make(Folder, { folder: "inbox" });
      yield* remounted.expect(Locator.tag("p")).toHaveText("a");
      expect(openAfterFailure).toBe(0);
    }),
  );
});
