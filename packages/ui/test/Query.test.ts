import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { FunctionSpec, Ref } from "@confect/core";
import * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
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
export default Test.root("Query")(function* () {
  yield* Test.fn(
    "Service takes its argument, result, and error types from the ref",
  )(() => {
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

  yield* Test.fn("Service accepts only public Confect query refs")(() => {
    expectTypeOf(Query.Service<unknown>())
      .parameter(1)
      .toEqualTypeOf<Ref.AnyConfectPublicQuery>();
  });

  yield* Test.fn(
    "patch and patchAll preserve the QueryPatch prototype and Effect UI targeting",
  )(() => {
    const inbox = { folder: "inbox" };
    const patches = [
      ListNotes.patch(inbox, (notes) => [...notes, "new"]),
      ListNotes.patchAll((notes, { folder }) => [...notes, folder]),
    ];
    for (const patch of patches) {
      Assert.strictEquals(patch.constructor.name, "QueryPatchProto");
    }
    Assert.equals(Query_.applyPatches(patches, ListNotes, inbox, []), [
      "new",
      "inbox",
    ]);
    Assert.equals(
      Query_.applyPatches(patches, ListNotes, { folder: "archive" }, []),
      ["archive"],
    );
  });

  yield* Test.fn("entry rejects invalid arguments before it can subscribe")(
    () => {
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
      Assert.strictEquals(
        Result.isFailure(Schema.encodeResult(ref.args)(invalid)),
        true,
      );
      assert.throws(() => Search.entry(invalid), /the args don't encode/);
    },
  );

  yield* Test.fn(
    "Service exposes only retention, not persistence of predictions",
  )(() => {
    expectTypeOf<keyof Query.Options>().toEqualTypeOf<"idleTimeToLive">();
  });

  yield* Test.suite({
    label: "Service",
    layer: Layer.merge(queries, TestQuery.layer()),
  })(function* () {
    yield* Test.test("shares one subscription per arguments")(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.push(Result.succeed(["a"]));

      const first = yield* ListNotes.get({ folder: "inbox" });
      const second = yield* ListNotes.get({ folder: "inbox" });
      const calls = yield* client.calls;
      yield* ListNotes.get({ folder: "archive" });
      const open = yield* client.openSubscriptions;

      Assert.equals(first, ["a"]);
      Assert.equals(second, ["a"]);
      Assert.equals(calls, [
        {
          method: "reactiveQuery",
          name: "notes:list",
          args: { folder: "inbox" },
        },
      ]);
      Assert.strictEquals(open, 2);
    });

    yield* Test.test("keys subscriptions by arguments JSON cannot hold")(
      function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(3));

        yield* CountNotesAfter.get({ revision: 1n });
        yield* CountNotesAfter.get({ revision: 1n });
        yield* CountNotesAfter.get({ revision: 2n });
        const calls = yield* client.calls;

        Assert.equals(calls, [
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
      },
    );

    yield* Test.test("keeps string and bigint revisions in distinct entries")(
      function* () {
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

        Assert.strictEquals(open, 2);
        Assert.equals(encodedText, text);
        Assert.equals(encodedInteger, {
          revision: { $integer: "AQAAAAAAAAA=" },
        });
        Assert.equals(decodedText, text);
        Assert.equals(decodedInteger, integer);
      },
    );

    yield* Test.test("keys binary arguments by their bytes")(function* () {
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

      Assert.equals(encoded, { digest: { $bytes: "AQI=" }, version: "3" });
      Assert.equals(decoded, args);
      Assert.strictEquals(open, 2);
    });

    yield* Test.test("serves later pushes from the open subscription")(
      function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(["a"]));
        yield* ListNotes.get({ folder: "inbox" });

        yield* client.push(Result.succeed(["a", "b"]));
        yield* TestClient.flush;
        const latest = yield* ListNotes.get({ folder: "inbox" });
        const calls = yield* client.calls;

        Assert.equals(latest, ["a", "b"]);
        Assert.strictEquals(calls.length, 1);
      },
    );

    yield* Test.test("fails with the error the ref declares")(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.push(Result.fail({ _tag: "NotFound", folder: "inbox" }));

      const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

      Assert.equals(error, NotFound.make({ folder: "inbox" }));
    });

    yield* Test.test(
      "does not retry a failed entry when another watcher joins",
    )(function* () {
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
      Assert.isSome(joined);
      Assert.strictEquals(joined.value._tag, "Failure");
      const beforeRetry = yield* client.calls;
      const notes = yield* ListNotes.get(args);
      const afterRetry = yield* client.calls;
      Assert.strictEquals(beforeRetry.length, 1);
      Assert.equals(notes, ["a"]);
      Assert.strictEquals(afterRetry.length, 2);
    });

    yield* Test.test("fails with the client's transport error")(function* () {
      const client = yield* TestClient.TestClient;
      const transport = WebSocketClient.WebSocketClientError.make({
        cause: "offline",
      });
      yield* client.push(Result.fail(transport));

      const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

      Assert.strictEquals(error, transport);
    });

    yield* Test.test(
      "fails with a ReturnsDecodingError when a result does not decode",
    )(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.push(Result.succeed([1]));

      const error = yield* Effect.flip(ListNotes.get({ folder: "inbox" }));

      Assert.ok(CodecError.ReturnsDecodingError.is(error));
      Assert.strictEquals(error.functionName, "notes:list");
    });

    yield* Test.test("closes the subscription after idleTimeToLive")(
      function* () {
        const client = yield* TestClient.TestClient;
        yield* client.push(Result.succeed(["a"]));
        yield* ListNotesBriefly.get({ folder: "inbox" });
        const openBefore = yield* client.openSubscriptions;

        yield* TestClient.flush;
        yield* TestClock.adjust("10 seconds");
        yield* TestClient.flush;
        const openAfter = yield* client.openSubscriptions;

        Assert.strictEquals(openBefore, 1);
        Assert.strictEquals(openAfter, 0);
      },
    );

    yield* Test.test("encodes every failure as JSON for hydration")(
      function* () {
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

        Assert.equals(encodedNotFound, { _tag: "NotFound", folder: "inbox" });
        Assert.equals(decodedNotFound, notFound);
        Assert.equals(encodedDecoding, {
          _tag: "ReturnsDecodingError",
          functionName: "notes:list",
          cause: { message: decoding.cause.message },
        });
        Assert.ok(CodecError.ReturnsDecodingError.is(decodedDecoding));
        Assert.strictEquals(decodedDecoding.message, decoding.message);
      },
    );
  });

  yield* Test.suite({
    label: "Service in a component",
    layer: queries.pipe(Layer.provideMerge(TestHost.layer())),
  })(function* () {
    yield* Test.test("re-renders a watching component on each push")(
      function* () {
        const client = yield* TestClient.TestClient;
        const play = yield* Play.make(Folder, { folder: "inbox" });
        yield* play.expect(Locator.tag("p")).toHaveText("loading");

        yield* client.push(Result.succeed(["a"]));
        yield* play.expect(Locator.tag("p")).toHaveText("a");

        yield* client.push(Result.succeed(["a", "b"]));
        yield* play.expect(Locator.tag("p")).toHaveText("a, b");
        const open = yield* client.openSubscriptions;

        Assert.strictEquals(open, 1);
      },
    );

    yield* Test.test("keeps a failure until the entry is requested again")(
      function* () {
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
        Assert.strictEquals(openAfterFailure, 0);
      },
    );
  });
});
