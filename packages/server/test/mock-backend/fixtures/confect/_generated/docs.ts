import type * as Document from "@confect/server/Document";
import type schema from "./schema";

/** Decoded document from commitLog, including its system fields. */
export type CommitLogDoc = Document.Document<typeof schema, "commitLog">;
/** Decoded document from events, including its system fields. */
export type EventsDoc = Document.Document<typeof schema, "events">;
/** Decoded document from notes, including its system fields. */
export type NotesDoc = Document.Document<typeof schema, "notes">;
/** Decoded document from parcels, including its system fields. */
export type ParcelsDoc = Document.Document<typeof schema, "parcels">;
/** Decoded document from tags, including its system fields. */
export type TagsDoc = Document.Document<typeof schema, "tags">;
/** Decoded document from users, including its system fields. */
export type UsersDoc = Document.Document<typeof schema, "users">;

/** Decoded application documents indexed by table name. */
export interface Docs {
  commitLog: CommitLogDoc;
  events: EventsDoc;
  notes: NotesDoc;
  parcels: ParcelsDoc;
  tags: TagsDoc;
  users: UsersDoc;
}
