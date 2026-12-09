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
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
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

describe("Document.decode", () => {
  it.effect("uses the decoder installed for the bound table Doc lazily", () =>
    Effect.gen(function* () {
      let evaluations = 0;
      const table = Table.make(() => {
        evaluations++;
        return NoteSchema;
      })("notes");
      const decode = Document.decode(table);

      expect(evaluations).toBe(0);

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
      expect(decodeResult).toEqual(convexNote);
      const decodeResult2 = yield* decode(convexNote);
      expect(decodeResult2).toEqual(convexNote);
      expect(calls).toBe(2);
      expect(evaluations).toBe(1);
      expect(table.Doc).toBe(doc);
    }),
  );

  it.effect("decodes documents identically to an uncached decoder", () =>
    Effect.gen(function* () {
      const expected = decodeUncached("notes", NoteSchema, convexNote);

      for (let i = 0; i < 2; i++) {
        const decoded = yield* Document.decode(convexNote, notes);
        expect(decoded).toEqual(expected);
      }
    }),
  );

  it.effect(
    "decodes each table name with its own cached decoder when the schema is shared",
    () =>
      Effect.gen(function* () {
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

        expect(decodedPost).toEqual(expectedPost);
      }),
  );

  it.effect("fails with DocumentDecodeError for invalid documents", () =>
    Effect.gen(function* () {
      const invalidNote = {
        ...convexNote,
        content: 123,
      };

      const error = yield* Effect.flip(
        Document.decode<Table.AnyWithProps>(notes)(invalidNote).pipe(
          Effect.asVoid,
        ),
      );

      expect(error).toBeInstanceOf(Document.DocumentDecodeError);
      expect(error.tableName).toBe("notes");
      expect(error.id).toBe(convexNote._id);
    }),
  );
});

describe("pending commit timestamps", () => {
  const commitLog = Table.make(() =>
    Schema.Struct({
      label: Schema.String,
      committedAt: CommitTimestamp.CommitTimestamp,
      history: Schema.Array(CommitTimestamp.CommitTimestamp),
    }),
  )("commitLog");
  type CommitLog = TableInfo.TableInfo<typeof commitLog>;

  it("types stored and decoded commit timestamps as the native union", () => {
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

  it.effect(
    "passes the placeholder through both codec directions without changing the input",
    () =>
      Effect.gen(function* () {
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

        expect(encoded.committedAt).toBe(pending);
        expect(encoded.history).toEqual([1n, pending]);
        expect(encoded.history[1]).toBe(pending);
        expect(decoded.committedAt).toBe(pending);
        expect(decoded.history[1]).toBe(pending);
        expect(fields).toEqual({
          label: "pending",
          committedAt: pending,
          history: [1n, pending],
        });
        const reencoded = yield* Document.encode(
          { label: decoded.label, committedAt: 2n, history: decoded.history },
          commitLog,
        );
        expect(reencoded).toEqual({
          label: "pending",
          committedAt: 2n,
          history: [1n, pending],
        });
      }),
  );

  it.effect(
    "rejects values that are neither a bigint nor the placeholder",
    () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          Document.encode<Table.AnyWithProps>(
            { label: "invalid", committedAt: 1, history: [] },
            commitLog,
          ).pipe(Effect.asVoid),
        );

        expect(Document.DocumentEncodeError.is(error)).toBe(true);
      }),
  );
});

describe("Document.encode", () => {
  it.effect("defers Fields until encoding and leaves Doc unmaterialized", () =>
    Effect.gen(function* () {
      let evaluations = 0;
      const table = Table.make(() => {
        evaluations++;
        return Schema.Struct({ amount: Schema.FiniteFromString });
      })("payments");
      const encode = Document.encode(table);

      expect(evaluations).toBe(0);
      const encodeResult = yield* encode({ amount: 12 });
      expect(encodeResult).toEqual({ amount: "12" });
      const encodeResult2 = yield* encode({ amount: 34 });
      expect(encodeResult2).toEqual({ amount: "34" });
      expect(evaluations).toBe(1);
      expect(Object.getOwnPropertyDescriptor(table, "Doc")).toHaveProperty(
        "get",
        expect.any(Function),
      );
    }),
  );

  it.effect(
    "reports encoding errors with the bound table name and supplied document ID",
    () =>
      Effect.gen(function* () {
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
          expect(error).toBeInstanceOf(Document.DocumentEncodeError);
          expect(error.tableName).toBe(notes.tableName);
          expect(error.id).toBe(convexNote._id);
          expect(error.message).toBe(
            `Document with ID '${convexNote._id}' in table 'notes' could not be encoded:\n\n${error.parseError}`,
          );
        }
      }),
  );

  it.effect(
    "fails with a DocumentEncodeError without an ID when none is supplied",
    () =>
      Effect.gen(function* () {
        for (const encoding of [
          Document.encode<Table.AnyWithProps>({ content: 42 }, notes),
          Document.encode<Table.AnyWithProps>(notes)({ content: 42 }),
        ]) {
          const error = yield* Effect.flip(encoding.pipe(Effect.asVoid));
          expect(error).toBeInstanceOf(Document.DocumentEncodeError);
          expect(error.tableName).toBe(notes.tableName);
          expect(error).not.toHaveProperty("id");
          expectTypeOf(error.id).toEqualTypeOf<string | undefined>();
          expect(error.parseError).toBe('Expected string\n  at ["content"]');
          expect(error.message).toBe(
            `Document in table 'notes' could not be encoded:\n\n${error.parseError}`,
          );
        }
      }),
  );

  it.effect("does not read an ID from the value being encoded", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Document.encode<Table.AnyWithProps>(notes)({
          ...convexNote,
          content: 42,
        }).pipe(Effect.asVoid),
      );
      expect(error).not.toHaveProperty("id");
    }),
  );

  it.effect("encodes documents identically to an uncached encoder", () =>
    Effect.gen(function* () {
      const decoded = decodeUncached("notes", NoteSchema, convexNote);
      const expected = Schema.encodeResult(NoteSchema)(decoded).pipe(
        Result.getOrThrow,
      );

      for (let i = 0; i < 2; i++) {
        const encoded = yield* Document.encode(decoded, notes);
        expect(encoded).toEqual(expected);
      }
    }),
  );
});

describe("Document.Document", () => {
  it("derives codec input and output types from the bound table", () => {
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
    expectTypeOf<Effect.Success<ReturnType<typeof encode>>>().toEqualTypeOf<{
      readonly amount: string;
    }>();
  });

  it("distributes system fields over union-schema tables", () => {
    type Doc = TableInfo.TableInfo<typeof eventsTable>["document"];

    expectTypeOf<Document.WithoutSystemFields<Doc>>().toEqualTypeOf<
      | { readonly kind: "a"; readonly a: string }
      | { readonly kind: "b"; readonly b: number }
    >();
  });
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/Document"),
      );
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
    }),
);
