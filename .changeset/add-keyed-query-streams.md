---
"@confect/server": minor
---

Add experimental keyed query streams. `reader.table(handle).keyed(indexName, fieldPaths)` leaves an index's leading fields open, giving one query stream per key with a key layout known up front. `QueryStream.mergeAt` reads the documents at any of a list of keys as one ordered stream, and `QueryStream.intersect` joins each document of a stream to the documents at its key as `[outer, inner]` pairs, with no `innerKeyLayout` to supply.

```ts
const byRole = reader.table(notesTable).keyed("by_role", ["author.role"]);
const commentsByNote = reader.table(commentsTable).keyed("by_note", ["noteId"]);

// Notes written by any of the roles; an empty list is an empty stream.
const notesByRoles = (roles: ReadonlyArray<"admin" | "user">) =>
  QueryStream.mergeAt(
    byRole,
    Array.map(roles, (role) => [role]),
  );

// Each note paired with each of its comments.
notesByRoles(["admin"]).pipe(
  QueryStream.intersect((note) => [note._id], commentsByNote),
);
```
