---
"@confect/core": major
"@confect/server": major
---

Add `Cursor` to `@confect/core`, a branded schema for Convex pagination cursors, and type pagination cursors as `Cursor.Cursor` instead of `string`. Convex's own `Cursor` type is an alias for `string`, so any string passes for one; `Cursor.Cursor` accepts only a value obtained as a cursor, and encodes as the string Convex sent. A paginated query's decoded `paginationOpts` and its result's `continueCursor` and `splitCursor` now carry the brand. `paginate` on a database query and `QueryStream.paginate` return branded cursors and accept only branded `cursor` and `endCursor` values. The new `PaginationOptions.PaginationOptions` type from `@confect/core` describes those options.

A cursor taken from a previous page or from a paginated query's `paginationOpts` already type-checks. Brand a cursor that arrives as a plain string, such as one stored in a document, with `Cursor.Cursor.make`, or declare the argument that carries it as `Cursor.Cursor`. A paginated query handler that builds its own result must return branded cursors too.

```ts
import { Cursor } from "@confect/core";
import { QueryStream } from "@confect/server";
import * as Effect from "effect/Effect";

Effect.gen(function* () {
  const page = yield* QueryStream.paginate(query, {
    cursor: Cursor.Cursor.make(savedCursor),
    numItems: 20,
  });
});
```
