import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as RuntimeMarker from "./RuntimeMarker";
import * as CommitTimestamp from "@confect/core/CommitTimestamp";
import { GenericId } from "@confect/core/GenericId";
import * as Table from "@confect/server/Table";
import * as SystemFields from "@confect/core/SystemFields";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaCompiler from "effect/schema/SchemaCompiler";
import { CommitTsPlaceholder } from "convex/values";
import * as Document from "@confect/server/Document";
import type * as TableInfo from "@confect/server/TableInfo";
import type eventsTable from "./mock-backend/fixtures/confect/_generated/tables/events";

const NoteSchema = Schema.Struct({
  content: Schema.String,
});

const notes = Table.make(() => NoteSchema)("notes");

const convexNote = {
  content: "Hello, world!",
  _id: GenericId("notes").make("abc123"),
  _creationTime: 1_234_567_890,
};

const decodeUncached = (
  tableName: "notes",
  tableSchema: typeof NoteSchema,
  convexDocument: typeof convexNote,
) =>
  Schema.decodeResult(
    SystemFields.extendWithSystemFields(tableName, tableSchema),
  )(convexDocument).pipe(Result.getOrThrow);

export default Test.root("Document")(function* () {
  yield* Test.suite("Document.decode")(function* () {
    yield* Test.test(
      "uses the decoder installed for the bound table Doc lazily",
    )(function* () {
      let evaluations = 0;
      const table = Table.make(() => {
        evaluations++;
        return NoteSchema;
      })("notes");
      const decode = Document.decode(table);

      Assert.strictEquals(evaluations, 0);

      const doc = table.Doc;
      const interpreted = SchemaParser.decodeUnknownEffect(doc);
      yield* interpreted(convexNote);
      let calls = 0;
      SchemaCompiler.set(doc.ast, {
        decodeEffect: (input, options) => {
          calls++;
          return interpreted(input, options);
        },
      });

      const decodeResult = yield* decode(convexNote);
      Assert.equals(decodeResult, convexNote);
      const decodeResult2 = yield* decode(convexNote);
      Assert.equals(decodeResult2, convexNote);
      Assert.strictEquals(calls, 2);
      Assert.strictEquals(evaluations, 1);
      Assert.strictEquals(table.Doc, doc);
    });

    yield* Test.test("decodes documents identically to an uncached decoder")(
      function* () {
        const expected = decodeUncached("notes", NoteSchema, convexNote);

        for (let i = 0; i < 2; i++) {
          const decoded = yield* Document.decode(convexNote, notes);
          Assert.equals(decoded, expected);
        }
      },
    );

    yield* Test.test(
      "decodes each table name with its own cached decoder when the schema is shared",
    )(function* () {
      const SharedSchema = Schema.Struct({
        content: Schema.String,
      });

      const convexPost = {
        content: "A post",
        _id: GenericId("posts").make("post456"),
        _creationTime: 9_876_543_210,
      };

      yield* Document.decode(
        convexNote,
        Table.make(() => SharedSchema)("notes"),
      );

      const decodedPost = yield* Document.decode(
        convexPost,
        Table.make(() => SharedSchema)("posts"),
      );

      const expectedPost = yield* Schema.decodeEffect(
        SystemFields.extendWithSystemFields("posts", SharedSchema),
      )(convexPost);

      Assert.equals(decodedPost, expectedPost);
    });

    yield* Test.test("fails with DocumentDecodeError for invalid documents")(
      function* () {
        const invalidNote = {
          ...convexNote,
          content: 123,
        };

        const error = yield* Effect.flip(
          Document.decode<Table.AnyWithProps>(notes)(invalidNote).pipe(
            Effect.asVoid,
          ),
        );

        Assert.instanceOf(error, Document.DocumentDecodeError);
        Assert.strictEquals(error.tableName, "notes");
        Assert.strictEquals(error.id, convexNote._id);
      },
    );
  });

  yield* Test.suite("pending commit timestamps")(function* () {
    const commitLog = Table.make(() =>
      Schema.Struct({
        label: Schema.String,
        committedAt: CommitTimestamp.CommitTimestamp,
        history: Schema.Array(CommitTimestamp.CommitTimestamp),
      }),
    )("commitLog");
    type CommitLog = TableInfo.TableInfo<typeof commitLog>;

    yield* Test.fn(
      "types stored and decoded commit timestamps as the native union",
    )(() => {
      expectTypeOf<CommitLog["document"]["committedAt"]>().toEqualTypeOf<
        bigint | CommitTsPlaceholder
      >();
      expectTypeOf<CommitLog["convexDocument"]["committedAt"]>().toEqualTypeOf<
        bigint | CommitTsPlaceholder
      >();
      expectTypeOf<CommitLog["document"]["history"]>().toEqualTypeOf<
        ReadonlyArray<bigint | CommitTsPlaceholder>
      >();
    });

    yield* Test.test(
      "passes the placeholder through both codec directions without changing the input",
    )(function* () {
      const pending = new CommitTsPlaceholder();
      const fields = {
        label: "pending",
        committedAt: pending,
        history: [1n, pending],
      };
      const stored = {
        ...fields,
        _id: GenericId("commitLog").make("abc123"),
        _creationTime: 1_234_567_890,
      };

      const encoded = yield* Document.encode(fields, commitLog);
      const decoded = yield* Document.decode(stored, commitLog);

      Assert.strictEquals(encoded.committedAt, pending);
      Assert.equals(encoded.history, [1n, pending]);
      Assert.strictEquals(encoded.history[1], pending);
      Assert.strictEquals(decoded.committedAt, pending);
      Assert.strictEquals(decoded.history[1], pending);
      Assert.equals(fields, {
        label: "pending",
        committedAt: pending,
        history: [1n, pending],
      });
      const reencoded = yield* Document.encode(
        { label: decoded.label, committedAt: 2n, history: decoded.history },
        commitLog,
      );
      Assert.equals(reencoded, {
        label: "pending",
        committedAt: 2n,
        history: [1n, pending],
      });
    });

    yield* Test.test(
      "rejects values that are neither a bigint nor the placeholder",
    )(function* () {
      const error = yield* Effect.flip(
        Document.encode<Table.AnyWithProps>(
          { label: "invalid", committedAt: 1, history: [] },
          commitLog,
        ).pipe(Effect.asVoid),
      );

      Assert.strictEquals(Document.DocumentEncodeError.is(error), true);
    });
  });

  yield* Test.suite("Document.encode")(function* () {
    yield* Test.test(
      "defers Fields until encoding and leaves Doc unmaterialized",
    )(function* () {
      let evaluations = 0;
      const table = Table.make(() => {
        evaluations++;
        return Schema.Struct({ amount: Schema.FiniteFromString });
      })("payments");
      const encode = Document.encode(table);

      Assert.strictEquals(evaluations, 0);
      const encodeResult = yield* encode({ amount: 12 });
      Assert.equals(encodeResult, { amount: "12" });
      const encodeResult2 = yield* encode({ amount: 34 });
      Assert.equals(encodeResult2, { amount: "34" });
      Assert.strictEquals(evaluations, 1);
      Assert.strictEquals(
        typeof Object.getOwnPropertyDescriptor(table, "Doc")?.get,
        "function",
      );
    });

    yield* Test.test(
      "reports encoding errors with the bound table name and supplied document ID",
    )(function* () {
      for (const encoding of [
        Document.encode<Table.AnyWithProps>(
          { content: 42 },
          notes,
          convexNote._id,
        ),
        Document.encode<Table.AnyWithProps>(
          notes,
          convexNote._id,
        )({ content: 42 }),
      ]) {
        const error = yield* Effect.flip(encoding.pipe(Effect.asVoid));
        Assert.instanceOf(error, Document.DocumentEncodeError);
        Assert.strictEquals(error.tableName, notes.tableName);
        Assert.strictEquals(error.id, convexNote._id);
        Assert.strictEquals(
          error.message,
          `Document with ID '${convexNote._id}' in table 'notes' could not be encoded:\n\n${error.parseError}`,
        );
      }
    });

    yield* Test.test(
      "fails with a DocumentEncodeError without an ID when none is supplied",
    )(function* () {
      for (const encoding of [
        Document.encode<Table.AnyWithProps>({ content: 42 }, notes),
        Document.encode<Table.AnyWithProps>(notes)({ content: 42 }),
      ]) {
        const error = yield* Effect.flip(encoding.pipe(Effect.asVoid));
        Assert.instanceOf(error, Document.DocumentEncodeError);
        Assert.strictEquals(error.tableName, notes.tableName);
        Assert.notHasProperty(error, "id");
        expectTypeOf(error.id).toEqualTypeOf<string | undefined>();
        Assert.strictEquals(
          error.parseError,
          'Expected string\n  at ["content"]',
        );
        Assert.strictEquals(
          error.message,
          `Document in table 'notes' could not be encoded:\n\n${error.parseError}`,
        );
      }
    });

    yield* Test.test("does not read an ID from the value being encoded")(
      function* () {
        const error = yield* Effect.flip(
          Document.encode<Table.AnyWithProps>(notes)({
            ...convexNote,
            content: 42,
          }).pipe(Effect.asVoid),
        );
        Assert.notHasProperty(error, "id");
      },
    );

    yield* Test.test("encodes documents identically to an uncached encoder")(
      function* () {
        const decoded = decodeUncached("notes", NoteSchema, convexNote);
        const expected = Schema.encodeResult(NoteSchema)(decoded).pipe(
          Result.getOrThrow,
        );

        for (let i = 0; i < 2; i++) {
          const encoded = yield* Document.encode(decoded, notes);
          Assert.equals(encoded, expected);
        }
      },
    );
  });

  yield* Test.suite("Document.Document")(function* () {
    yield* Test.fn("derives codec input and output types from the bound table")(
      () => {
        const payments = Table.make(() =>
          Schema.Struct({ amount: Schema.FiniteFromString }),
        )("payments");
        const decode = Document.decode(payments);
        const encode = Document.encode(payments);

        expectTypeOf<Effect.Success<ReturnType<typeof decode>>>().toEqualTypeOf<
          TableInfo.TableInfo<typeof payments>["document"]
        >();
        expectTypeOf(decode).parameter(0).toExtend<{
          readonly amount: string;
          readonly _id: GenericId<"payments">;
          readonly _creationTime: number;
        }>();
        expectTypeOf(encode)
          .parameter(0)
          .toEqualTypeOf<{ readonly amount: number }>();
        expectTypeOf<
          Effect.Success<ReturnType<typeof encode>>
        >().toEqualTypeOf<{
          readonly amount: string;
        }>();
      },
    );

    yield* Test.fn("distributes system fields over union-schema tables")(() => {
      type Doc = TableInfo.TableInfo<typeof eventsTable>["document"];

      expectTypeOf<Document.WithoutSystemFields<Doc>>().toEqualTypeOf<
        | { readonly kind: "a"; readonly a: string }
        | { readonly kind: "b"; readonly b: number }
      >();
    });
  });

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof Document>("Document");
    yield* RuntimeMarker.verify({
      original: Document.DocumentDecodeError,
      copy: copy.DocumentDecodeError,
      typeId: "~@confect/server/Document/DocumentDecodeError",
      fields: {
        tableName: "notes",
        id: "note-id",
        parseError: "Expected string",
      },
      wire: {
        _tag: "DocumentDecodeError",
        tableName: "notes",
        id: "note-id",
        parseError: "Expected string",
      },
    });
    yield* RuntimeMarker.verify({
      original: Document.DocumentEncodeError,
      copy: copy.DocumentEncodeError,
      typeId: "~@confect/server/Document/DocumentEncodeError",
      fields: {
        tableName: "notes",
        id: "note-id",
        parseError: "Expected string",
      },
      wire: {
        _tag: "DocumentEncodeError",
        tableName: "notes",
        id: "note-id",
        parseError: "Expected string",
      },
    });
    yield* RuntimeMarker.verify({
      original: Document.DocumentEncodeError,
      copy: copy.DocumentEncodeError,
      typeId: "~@confect/server/Document/DocumentEncodeError",
      fields: {
        tableName: "notes",
        parseError: "Expected string",
      },
      wire: {
        _tag: "DocumentEncodeError",
        tableName: "notes",
        parseError: "Expected string",
      },
    });
  });
});
