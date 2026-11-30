---
"@confect/server": minor
---

Add experimental `QueryStream` joins and set operations over keyed streams. `QueryStream.diff` joins like `QueryStream.intersect` but keeps every outer document, pairing it with `Option.none()` when nothing matches. `QueryStream.exclude` keeps only the outer documents with no match. `QueryStream.union` merges two streams that can overlap, emitting each key once as a `QueryStream.OneOrBoth` value tagged `Left`, `Right`, or `Both`.

```ts
const commentsByNote = reader.table(commentsTable).keyed("by_note", ["noteId"]);
const notes = reader.table(notesTable).stream("by_creation_time");

// Every note with its comments, or `Option.none()` when it has none.
notes.pipe(QueryStream.diff((note) => [note._id], commentsByNote));

// Notes nobody has commented on.
notes.pipe(QueryStream.exclude((note) => [note._id], commentsByNote));
```
