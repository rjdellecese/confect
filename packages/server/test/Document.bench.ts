import { bench } from "confect-bench-harness";
import { GenericId } from "@confect/core/GenericId";
import * as SystemFields from "@confect/core/SystemFields";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";

const NoteSchema = Schema.Struct({
  content: Schema.String,
  tag: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(
    Schema.Struct({
      role: Schema.Literals(["admin", "user"]),
      name: Schema.String,
    }),
  ),
});

const tableName = "notes" as const;

const convexNote = {
  content: "Hello, world!",
  tag: "greeting",
  author: { role: "admin" as const, name: "Alice" },
  _id: GenericId(tableName).make("abc123"),
  _creationTime: 1_234_567_890,
};

const extendedSchema = SystemFields.extendWithSystemFields(
  tableName,
  NoteSchema,
);

const cachedDecoder = Schema.decodeUnknownResult(extendedSchema);

const decodedNote = Schema.decodeResult(extendedSchema)(convexNote).pipe(
  Result.getOrThrow,
);

const cachedEncoder = Schema.encodeResult(NoteSchema);

bench("decode document (recompile decoder each call)", () => {
  Schema.decodeResult(
    SystemFields.extendWithSystemFields(tableName, NoteSchema),
  )(convexNote).pipe(Result.getOrThrow);
}).median([5.96, "us"]);

bench("decode document (cached decoder)", () => {
  cachedDecoder(convexNote).pipe(Result.getOrThrow);
}).median([572.98, "ns"]);

bench("encode document (recompile encoder each call)", () => {
  Schema.encodeResult(NoteSchema)(decodedNote).pipe(Result.getOrThrow);
}).median([444.53, "ns"]);

bench("encode document (cached encoder)", () => {
  cachedEncoder(decodedNote).pipe(Result.getOrThrow);
}).median([363.35, "ns"]);
