---
"@confect/server": patch
---

Fix `insert` and `replace` on a `DatabaseWriter` table failing with an unrelated "Schema validation failed" defect when the document cannot be encoded. Both now fail with the `DocumentEncodeError` their signatures declare, so `Effect.catchTag("DocumentEncodeError", …)` handles it and `parseError` carries the schema diagnostic.

`DocumentEncodeError.id` is now optional. It holds the document ID passed to `patch` or `replace` and is absent when an `insert` fails, because the document has no ID yet. Code that reads `id` as a `string` needs to handle `undefined`.
