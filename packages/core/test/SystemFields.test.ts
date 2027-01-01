import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Result from "effect/Result";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as String from "effect/String";
import * as Tuple from "effect/Tuple";
import { GenericId } from "@confect/core/GenericId";
import * as SystemFields from "@confect/core/SystemFields";
export default Test.root("SystemFields")(function* () {
  yield* Test.suite("extendWithSystemFields")(function* () {
    yield* Test.suite("schema-level checks")(function* () {
      const Range = Schema.Struct({ min: Schema.Finite, max: Schema.Finite });
      const orderedRange = Schema.makeFilter(
        ({ min, max }: typeof Range.Type) => min <= max || "min must be <= max",
      );
      const CheckedRange = Range.check(orderedRange);
      const OtherRange = Schema.Struct({
        min: Schema.Finite,
        max: Schema.Finite,
        label: Schema.String,
      });
      const invalid = {
        min: 10,
        max: 1,
        _id: "some-id",
        _creationTime: 1,
      };
      const valid = { ...invalid, max: 20 };

      for (const [_name, schema] of [
        ["a checked struct", CheckedRange],
        ["a checked union member", Schema.Union([CheckedRange, OtherRange])],
        [
          "a checked union",
          Schema.Union([Range, OtherRange]).check(orderedRange),
        ],
      ] as const) {
        yield* Test.suite(_name)(function* () {
          const extended = SystemFields.extendWithSystemFields(
            "ranges",
            schema,
          );

          yield* Test.fn("preserves checks when decoding")(() => {
            Assert.equals(
              Result.getOrThrow(Schema.decodeUnknownResult(extended)(valid)),
              valid,
            );
            Assert.strictEquals(
              Schema.decodeExit(schema)({ min: 10, max: 1 })._tag,
              "Failure",
            );
            Assert.strictEquals(
              Schema.decodeUnknownExit(extended)(invalid)._tag,
              "Failure",
            );
          });

          yield* Test.fn("preserves checks when encoding")(() => {
            Assert.equals(
              Result.getOrThrow(Schema.encodeUnknownResult(extended)(valid)),
              valid,
            );
            Assert.strictEquals(
              Schema.encodeUnknownExit(schema)({ min: 10, max: 1 })._tag,
              "Failure",
            );
            Assert.strictEquals(
              Schema.encodeUnknownExit(extended)(invalid)._tag,
              "Failure",
            );
          });
        });
      }

      yield* Test.fn("preserves the union's oneOf mode")(() => {
        const schema = Schema.Union([Range, OtherRange], { mode: "oneOf" });
        const extended = SystemFields.extendWithSystemFields("ranges", schema);
        const ambiguous = { ...valid, label: "both members match" };

        Assert.strictEquals(
          Schema.decodeExit(schema)(ambiguous)._tag,
          "Failure",
        );
        Assert.strictEquals(
          Schema.decodeUnknownExit(extended)(ambiguous)._tag,
          "Failure",
        );
        Assert.strictEquals(
          Schema.encodeUnknownExit(extended)(ambiguous)._tag,
          "Failure",
        );
      });
    });

    yield* Test.suite("a struct table")(function* () {
      const NoteSchema = Schema.Struct({
        content: Schema.String,
      });

      const ExtendedNoteSchema = SystemFields.extendWithSystemFields(
        "notes",
        NoteSchema,
      );

      yield* Test.fn("decodes a document carrying the system fields")(() => {
        const extendedNote = {
          content: "Hello, world!",
          _id: GenericId("notes").make("abc123"),
          _creationTime: 1_234_567_890,
        };

        Assert.doesNotThrow(() =>
          Result.getOrThrow(
            Schema.decodeResult(ExtendedNoteSchema)(extendedNote),
          ),
        );
      });

      yield* Test.fn(
        "has the same type as the Schema.fieldsAssign combinator builds—a Struct, not a collapsed Codec—so the declared type cannot drift from the runtime",
      )(() => {
        const ViaFieldsAssign = Schema.fieldsAssign(
          SystemFields.SystemFields("notes").fields,
        )(NoteSchema);

        expectTypeOf<typeof ExtendedNoteSchema>().toEqualTypeOf<
          typeof ViaFieldsAssign
        >();
      });

      yield* Test.fn(
        "decodes and encodes _id as the branded id, never unknown",
      )(() => {
        expectTypeOf<(typeof ExtendedNoteSchema)["Type"]>().toEqualTypeOf<{
          readonly content: string;
          readonly _id: GenericId<"notes">;
          readonly _creationTime: number;
        }>();
        expectTypeOf<(typeof ExtendedNoteSchema)["Encoded"]>().toEqualTypeOf<{
          readonly content: string;
          readonly _id: GenericId<"notes">;
          readonly _creationTime: number;
        }>();
      });
    });

    yield* Test.suite("a union-of-structs table")(function* () {
      const NoteSchema = Schema.Struct({
        content: Schema.String,
      });

      const ImageSchema = Schema.Struct({
        url: Schema.String,
      });

      const ItemSchema = Schema.Union([NoteSchema, ImageSchema]);

      const ExtendedItemSchema = SystemFields.extendWithSystemFields(
        "items",
        ItemSchema,
      );

      yield* Test.fn("decodes a document for each union member")(() => {
        const extendedNote = {
          content: "Hello, world!",
          _id: GenericId("items").make("abc123"),
          _creationTime: 1_234_567_890,
        };
        const extendedImage = {
          url: "https://example.com/image.jpg",
          _id: GenericId("items").make("def456"),
          _creationTime: 1_234_567_890,
        };

        Assert.doesNotThrow(() =>
          Result.getOrThrow(
            Schema.decodeResult(ExtendedItemSchema)(extendedNote),
          ),
        );
        Assert.doesNotThrow(() =>
          Result.getOrThrow(
            Schema.decodeResult(ExtendedItemSchema)(extendedImage),
          ),
        );
      });

      yield* Test.fn(
        "has the same type as the mapMembers + Tuple.map(fieldsAssign) combinator builds—a Union with every member extended—so the declared type cannot drift from the runtime",
      )(() => {
        const ViaMapMembers = ItemSchema.mapMembers(
          Tuple.map(
            Schema.fieldsAssign(SystemFields.SystemFields("items").fields),
          ),
        );

        expectTypeOf<typeof ExtendedItemSchema>().toEqualTypeOf<
          typeof ViaMapMembers
        >();
      });

      yield* Test.fn(
        "decodes and encodes to a union of both members carrying the system fields",
      )(() => {
        type Doc = {
          readonly content: string;
          readonly _id: GenericId<"items">;
          readonly _creationTime: number;
        };
        type Img = {
          readonly url: string;
          readonly _id: GenericId<"items">;
          readonly _creationTime: number;
        };

        expectTypeOf<(typeof ExtendedItemSchema)["Type"]>().toEqualTypeOf<
          Doc | Img
        >();
        expectTypeOf<(typeof ExtendedItemSchema)["Encoded"]>().toEqualTypeOf<
          Doc | Img
        >();
      });
    });

    yield* Test.suite("a transformed table (Schema.decodeTo)")(function* () {
      const StoredNote = Schema.Struct({ content: Schema.String });
      const Note = Schema.Struct({ length: Schema.Finite });

      const NoteSchema = StoredNote.pipe(
        Schema.decodeTo(Note, {
          decode: SchemaGetter.transform((stored: { content: string }) => ({
            length: stored.content.length,
          })),
          encode: SchemaGetter.transform((note: { length: number }) => ({
            content: pipe("x", String.repeat(note.length)),
          })),
        }),
      );

      const ExtendedNoteSchema = SystemFields.extendWithSystemFields(
        "notes",
        NoteSchema,
      );

      const systemFields = {
        _id: GenericId("notes").make("abc123"),
        _creationTime: 1_234_567_890,
      };

      yield* Test.fn(
        "carries the system fields through the transformation when decoding",
      )(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.decodeResult(ExtendedNoteSchema)({
              content: "Hello",
              ...systemFields,
            }),
          ),
          { length: 5, ...systemFields },
        );
      });

      yield* Test.fn(
        "carries the system fields back through the transformation when encoding",
      )(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.encodeUnknownResult(ExtendedNoteSchema)({
              length: 3,
              ...systemFields,
            }),
          ),
          { content: "xxx", ...systemFields },
        );
      });

      yield* Test.fn("fails to decode a document missing the system fields")(
        () => {
          assert.throws(
            () =>
              Result.getOrThrow(
                Schema.decodeUnknownResult(ExtendedNoteSchema)({
                  content: "Hello",
                }),
              ),
            Schema.SchemaError,
          );
        },
      );

      yield* Test.fn(
        "decodes and encodes to the transformation's shapes carrying the system fields",
      )(() => {
        expectTypeOf<(typeof ExtendedNoteSchema)["Type"]>().toEqualTypeOf<
          SystemFields.WithSystemFields<"notes", { readonly length: number }>
        >();
        expectTypeOf<(typeof ExtendedNoteSchema)["Encoded"]>().toEqualTypeOf<
          SystemFields.WithSystemFields<"notes", { readonly content: string }>
        >();
      });
    });

    yield* Test.suite("a table with renamed encoded keys (Schema.encodeKeys)")(
      function* () {
        const NoteSchema = Schema.Struct({ name: Schema.String }).pipe(
          Schema.encodeKeys({ name: "full_name" }),
        );

        const ExtendedNoteSchema = SystemFields.extendWithSystemFields(
          "notes",
          NoteSchema,
        );

        const systemFields = {
          _id: GenericId("notes").make("abc123"),
          _creationTime: 1_234_567_890,
        };

        yield* Test.fn(
          "decodes from the encoded key, keeping the system fields",
        )(() => {
          assert.deepStrictEqual(
            Result.getOrThrow(
              Schema.decodeResult(ExtendedNoteSchema)({
                full_name: "Ada",
                ...systemFields,
              }),
            ),
            { name: "Ada", ...systemFields },
          );
        });

        yield* Test.fn("encodes to the encoded key, keeping the system fields")(
          () => {
            assert.deepStrictEqual(
              Result.getOrThrow(
                Schema.encodeUnknownResult(ExtendedNoteSchema)({
                  name: "Ada",
                  ...systemFields,
                }),
              ),
              { full_name: "Ada", ...systemFields },
            );
          },
        );
      },
    );

    yield* Test.suite("a union containing a transformed member")(function* () {
      const TransformedMember = Schema.Struct({ content: Schema.String }).pipe(
        Schema.decodeTo(Schema.Struct({ length: Schema.Finite }), {
          decode: SchemaGetter.transform((stored: { content: string }) => ({
            length: stored.content.length,
          })),
          encode: SchemaGetter.transform((note: { length: number }) => ({
            content: pipe("x", String.repeat(note.length)),
          })),
        }),
      );

      const ItemSchema = Schema.Union([
        TransformedMember,
        Schema.Struct({ url: Schema.String }),
      ]);

      const ExtendedItemSchema = SystemFields.extendWithSystemFields(
        "items",
        ItemSchema,
      );

      const systemFields = {
        _id: GenericId("items").make("abc123"),
        _creationTime: 1_234_567_890,
      };

      yield* Test.fn("decodes a document for each union member")(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.decodeResult(ExtendedItemSchema)({
              content: "Hello",
              ...systemFields,
            }),
          ),
          { length: 5, ...systemFields },
        );
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.decodeResult(ExtendedItemSchema)({
              url: "https://example.com",
              ...systemFields,
            }),
          ),
          { url: "https://example.com", ...systemFields },
        );
      });
    });

    yield* Test.suite("a branded struct table")(function* () {
      const NoteSchema = Schema.Struct({ content: Schema.String }).pipe(
        Schema.brand("Note"),
      );

      const ExtendedNoteSchema = SystemFields.extendWithSystemFields(
        "notes",
        NoteSchema,
      );

      yield* Test.fn("decodes a document carrying the system fields")(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.decodeUnknownResult(ExtendedNoteSchema)({
              content: "Hello",
              _id: "abc123",
              _creationTime: 1_234_567_890,
            }),
          ),
          {
            content: "Hello",
            _id: "abc123",
            _creationTime: 1_234_567_890,
          },
        );
      });
    });

    yield* Test.suite("a suspended struct table")(function* () {
      const NoteSchema = Schema.suspend(() =>
        Schema.Struct({ content: Schema.String }),
      );

      const ExtendedNoteSchema = SystemFields.extendWithSystemFields(
        "notes",
        NoteSchema,
      );

      yield* Test.fn("decodes a document carrying the system fields")(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            Schema.decodeUnknownResult(ExtendedNoteSchema)({
              content: "Hello",
              _id: "abc123",
              _creationTime: 1_234_567_890,
            }),
          ),
          {
            content: "Hello",
            _id: "abc123",
            _creationTime: 1_234_567_890,
          },
        );
      });
    });

    yield* Test.suite("unsupported table schemas")(function* () {
      yield* Test.fn("rejects a Schema.Class with a descriptive error")(() => {
        class Note extends Schema.Class<
          Note,
          { readonly brand: unique symbol }
        >("Note")({
          content: Schema.String,
        }) {}

        assert.throws(
          () => SystemFields.extendWithSystemFields("notes", Note),
          /Schema\.Class/,
        );
      });

      yield* Test.fn("rejects a schema whose decoded side is not an object")(
        () => {
          const NoteSchema = Schema.Struct({ content: Schema.String }).pipe(
            Schema.decodeTo(Schema.String, {
              decode: SchemaGetter.transform(
                (stored: { content: string }) => stored.content,
              ),
              encode: SchemaGetter.transform((content: string) => ({
                content,
              })),
            }),
          );

          assert.throws(
            () => SystemFields.extendWithSystemFields("notes", NoteSchema),
            /object shape/,
          );
        },
      );
    });
  });
});
