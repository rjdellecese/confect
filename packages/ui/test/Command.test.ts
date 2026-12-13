import { FunctionSpec, Ref } from "@confect/core";
import type * as CodecError from "@confect/js/CodecError";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { expect, expectTypeOf, layer, test } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command_ from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Locator from "effect/ui/testing/Locator";
import * as Play from "effect/ui/testing/Play";
import * as TestHost from "effect/ui/testing/TestHost";
import * as Command from "@confect/ui/Command";
import * as Query from "@confect/ui/Query";
import * as TestClient from "./TestClient";

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  index: Schema.Finite,
}) {}

const listRef = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "list",
    args: () => ({ folder: Schema.String }),
    returns: () => Schema.Array(Schema.String),
  }),
);

const renameRef = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "rename",
    args: () => ({
      folder: Schema.String,
      index: Schema.Finite,
      title: Schema.String,
      revision: Schema.BigInt,
    }),
    returns: () => Schema.String,
    error: () => NotFound,
  }),
);

const summarizeRef = Ref.make(
  "notes",
  FunctionSpec.publicAction({
    name: "summarize",
    args: () => ({ folder: Schema.String }),
    returns: () => Schema.String,
  }),
);

class ListNotes extends Query.Service<ListNotes>()("notes/list", listRef) {}

export class RenameNote extends Command.Mutation<RenameNote>()(
  "notes/rename",
  renameRef,
  {
    mode: "queue",
    group: ["folder", "index"],
    optimisticUpdate: ({ folder, index, title }) => [
      ListNotes.patch({ folder }, (titles) => titles.with(index, title)),
    ],
  },
) {}

class RenameNoteAndReload extends Command.Mutation<RenameNoteAndReload>()(
  "notes/renameAndReload",
  renameRef,
  { invalidates: () => [ListNotes] },
) {}

export class SummarizeNotes extends Command.Action<SummarizeNotes>()(
  "notes/summarize",
  summarizeRef,
) {}

type Failure =
  | NotFound
  | WebSocketClient.WebSocketClientError
  | CodecError.ArgsEncodingError
  | CodecError.ReturnsDecodingError;

const Message = UiSchema.TaggedEnum({
  ClickedRename: {},
  Succeeded: { value: Schema.String },
  Failed: { reason: Schema.String },
});

const toMessage = Command_.match({
  onSuccess: (value: string) => Message.Succeeded({ value }),
  onFailure: (error: Failure) => Message.Failed({ reason: error._tag }),
});

const rename = { folder: "inbox", index: 0, title: "b", revision: 1n };

const Folder = Component.define({
  name: "Folder",
  model: Schema.String,
  message: Message,
  queries: {
    notes: { query: ListNotes, args: () => ({ folder: "inbox" }) },
  },
}).make({
  init: () => "idle",
  update: ($, message) =>
    Message.match(message, {
      ClickedRename: () => $.run(RenameNote.make(rename).pipe(toMessage)),
      Succeeded: ({ value }) => `saved ${value}`,
      Failed: ({ reason }) => `failed ${reason}`,
    }),
  view: (h, status) =>
    h
      .el("div")
      .children(
        h.el("button").on("click", Message.ClickedRename()).children("Rename"),
        h
          .el("p")
          .children(
            AsyncResult.isSuccess(h.queries.notes)
              ? Array.join(h.queries.notes.value, ", ")
              : "loading",
          ),
        h.el("output").children(status),
      ),
});

const ReloadingFolder = Component.define({
  name: "ReloadingFolder",
  model: Schema.String,
  message: Message,
  queries: {
    notes: { query: ListNotes, args: () => ({ folder: "inbox" }) },
  },
}).make({
  init: () => "idle",
  update: ($, message) =>
    Message.match(message, {
      ClickedRename: () =>
        $.run(RenameNoteAndReload.make(rename).pipe(toMessage)),
      Succeeded: ({ value }) => `saved ${value}`,
      Failed: ({ reason }) => `failed ${reason}`,
    }),
  view: (h, status) =>
    h.el("div").children(
      h.el("button").on("click", Message.ClickedRename()).children("Rename"),
      h.el("p").children(
        AsyncResult.match(h.queries.notes, {
          onInitial: () => "loading",
          onFailure: () => "failed",
          onSuccess: ({ value }) => Array.join(value, ", "),
        }),
      ),
      h.el("output").children(status),
    ),
});

const services = Layer.mergeAll(
  ListNotes.layer,
  RenameNote.layer,
  RenameNoteAndReload.layer,
  SummarizeNotes.layer,
).pipe(
  Layer.provideMerge(TestClient.layer),
  Layer.provideMerge(TestHost.layer()),
);

test("Mutation issues a Command that must map the ref's failures", () => {
  const issued = RenameNote.make(rename);

  expect(Command_.isUnmatched(issued)).toBe(true);
  expectTypeOf(issued).toEqualTypeOf<
    Command_.Unmatched<string, Failure, RenameNote, "Effect">
  >();
  expectTypeOf<typeof RenameNote.layer>().toEqualTypeOf<
    Layer.Layer<RenameNote, never, WebSocketClient.WebSocketClient>
  >();
  expectTypeOf<Command.Error<typeof renameRef>>().toEqualTypeOf<Failure>();
});

test("Mutation accepts only public Confect mutation refs", () => {
  expectTypeOf(Command.Mutation<unknown>())
    .parameter(1)
    .toEqualTypeOf<Ref.AnyConfectPublicMutation>();
});

test("Mutation groups runs only by argument fields that encode to JSON", () => {
  expectTypeOf<Command.GroupField<typeof renameRef>>().toEqualTypeOf<
    "folder" | "index" | "title"
  >();
});

test("make encodes group fields before the mutation can run", () => {
  const invalid = { ...rename, index: Number.NaN };
  expect(Result.isFailure(Schema.encodeResult(renameRef.args)(invalid))).toBe(
    true,
  );
  expect(() => RenameNote.make(invalid)).toThrow("index");
  expect(Command_.isUnmatched(RenameNoteAndReload.make(invalid))).toBe(true);
});

test("Action accepts only public Confect action refs", () => {
  expectTypeOf(Command.Action<unknown>())
    .parameter(1)
    .toEqualTypeOf<Ref.AnyConfectPublicAction>();
});

test("only mutations expose native optimistic updates", () => {
  type ActionOptions = NonNullable<
    Parameters<ReturnType<typeof Command.Action<unknown>>>[2]
  >;
  type MutationOptions = NonNullable<
    Parameters<ReturnType<typeof Command.Mutation<unknown>>>[2]
  >;
  expectTypeOf<"optimisticUpdate">().toExtend<keyof MutationOptions>();
  expectTypeOf<"optimisticUpdate">().not.toExtend<keyof ActionOptions>();
  expectTypeOf<"optimistic">().not.toExtend<
    keyof MutationOptions | keyof ActionOptions
  >();
});

layer(services, { buildPerTest: true })("Mutation", (it) => {
  it.effect("runs the mutation and resolves with its decoded result", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.setNextResult(Effect.succeed(Result.succeed("renamed")));

      const message = yield* RenameNote.make(rename).pipe(toMessage).effect;
      const calls = yield* client.calls;

      expect(message).toEqual(Message.Succeeded({ value: "renamed" }));
      expect(calls).toEqual([
        { method: "mutation", name: "notes:rename", args: rename },
      ]);
    }),
  );

  it.effect("maps the error the ref declares", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.setNextResult(
        Effect.succeed(Result.fail({ _tag: "NotFound", index: 0 })),
      );

      const message = yield* RenameNote.make(rename).pipe(toMessage).effect;

      expect(message).toEqual(Message.Failed({ reason: "NotFound" }));
    }),
  );

  it.effect(
    "shows an optimistic patch until the query confirms the write",
    () =>
      Effect.gen(function* () {
        const client = yield* TestClient.TestClient;
        const saved = yield* Deferred.make<void>();
        yield* client.push(Result.succeed(["a"]));
        yield* client.setNextResult(
          Deferred.await(saved).pipe(Effect.as(Result.succeed("b"))),
        );
        const play = yield* Play.make(Folder, {});
        yield* play.expect(Locator.tag("p")).toHaveText("a");

        yield* play.click("Rename");
        yield* play.expect(Locator.tag("p")).toHaveText("b");
        yield* play.expect(Locator.tag("output")).toHaveText("idle");

        yield* Deferred.succeed(saved, undefined);
        yield* client.push(Result.succeed(["b"]));
        yield* play.expect(Locator.tag("output")).toHaveText("saved b");
        yield* play.expect(Locator.tag("p")).toHaveText("b");
      }),
  );

  it.effect("drops the optimistic patch when the mutation fails", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.push(Result.succeed(["a"]));
      yield* client.setNextResult(
        Effect.succeed(Result.fail({ _tag: "NotFound", index: 0 })),
      );
      const play = yield* Play.make(Folder, {});

      yield* play.click("Rename");

      yield* play.expect(Locator.tag("output")).toHaveText("failed NotFound");
      yield* play.expect(Locator.tag("p")).toHaveText("a");
    }),
  );

  it.effect("reopens a failed query that the mutation invalidates", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.push(
        Result.fail(
          WebSocketClient.WebSocketClientError.make({ cause: "offline" }),
        ),
      );
      const play = yield* Play.make(ReloadingFolder, {});
      yield* play.expect(Locator.tag("p")).toHaveText("failed");
      yield* client.push(Result.succeed(["a"]));
      yield* TestClient.flush;
      yield* play.expect(Locator.tag("p")).toHaveText("failed");
      yield* client.setNextResult(Effect.succeed(Result.succeed("b")));

      yield* play.click("Rename");

      yield* play.expect(Locator.tag("output")).toHaveText("saved b");
      yield* play.expect(Locator.tag("p")).toHaveText("a");
    }),
  );
});

layer(services, { buildPerTest: true })("Action", (it) => {
  it.effect("runs the action and resolves with its decoded result", () =>
    Effect.gen(function* () {
      const client = yield* TestClient.TestClient;
      yield* client.setNextResult(Effect.succeed(Result.succeed("summary")));

      const summary = yield* SummarizeNotes.make({ folder: "inbox" }).pipe(
        Command_.match({
          onSuccess: (value: string) => value,
          onFailure: (error: Failure) => error._tag,
        }),
      ).effect;
      const calls = yield* client.calls;

      expect(summary).toBe("summary");
      expect(calls).toEqual([
        {
          method: "action",
          name: "notes:summarize",
          args: { folder: "inbox" },
        },
      ]);
    }),
  );
});
