---
"@confect/core": minor
"@confect/server": minor
---

Add commit timestamps, which let a mutation stamp a document with the time it commits. Unlike `_creationTime`, the value follows commit order, so an index on it can back a queue that consumers read in commit order or an `updatedAt` field that a sync job pages through.

Declare the field with the new `CommitTimestamp.CommitTimestamp` schema from `@confect/core`, and write the value from the new `TransactionMetadata.getCommitTs()`:

```ts
import { CommitTimestamp, Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    payload: Schema.String,
    updatedAt: CommitTimestamp.CommitTimestamp,
  }),
).index("by_updatedAt", ["updatedAt"]);
```

```ts
const enqueue = (payload: string) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    const transaction = yield* TransactionMetadata;

    return yield* writer.table(workTable).insert({
      payload,
      updatedAt: yield* transaction.getCommitTs(),
    });
  });
```

`CommitTimestamp.CommitTimestamp` also works in function arguments and return values. Its type is `bigint | CommitTsPlaceholder`: a `bigint` once committed, and Convex's placeholder while the mutation that wrote it is still running, including when that mutation reads the document back or passes the value to a nested query or mutation. Only mutation handlers and middleware restricted to mutations can run `getCommitTs()`; elsewhere the call does not typecheck.

Commit timestamps need `convex` 1.43.0 or later, which the `convex` 1.48.0 floor shared by every `@confect/*` package covers. If you construct a `TransactionMetadata` service value yourself, such as in a test layer, add a `getCommitTs` method to it.
