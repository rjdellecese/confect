import type * as Document from "@confect/server/Document";
import type schema from "./schema";

/** Decoded document from notes, including its system fields. */
export type NotesDoc = Document.Document<typeof schema, "notes">;
/** Decoded document from tags, including its system fields. */
export type TagsDoc = Document.Document<typeof schema, "tags">;
/** Decoded document from users, including its system fields. */
export type UsersDoc = Document.Document<typeof schema, "users">;

/** Decoded application documents indexed by table name. */
export interface Docs {
  notes: NotesDoc;
  tags: TagsDoc;
  users: UsersDoc;
}
