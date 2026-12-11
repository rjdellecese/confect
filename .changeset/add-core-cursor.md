---
"@confect/core": minor
---

Add `Cursor`, a branded schema for Convex pagination cursors. Convex's own `Cursor` type is an alias for `string`, so any string passes for one; `Cursor.Cursor` accepts only a value obtained as a cursor, and encodes as the string Convex sent. `PaginatedQuery` in `@confect/ui` types its pages' cursors with it.
