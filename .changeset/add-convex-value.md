---
"@confect/core": minor
---

Add `ConvexValue` to `@confect/core` for working with Convex values outside the database: `ConvexValue.toJson` and `ConvexValue.fromJson` convert to and from Convex's JSON wire format, `ConvexValue.Order` sorts values as a Convex index does, and `ConvexValue.size` and `ConvexValue.documentSize` return the bytes that Convex counts toward its limits as an Effect `ByteSize`, which compares directly with limits such as `ByteSize.mebibytes(1)`.

The four fallible operations return a `Result` rather than throwing as their `convex/values` counterparts do. Each fails with its own error: `ConvexValue.ToJsonError`, `ConvexValue.FromJsonError`, `ConvexValue.SizeError`, or `ConvexValue.DocumentSizeError`.

```ts
import { ConvexValue } from "@confect/core";
import * as Array from "effect/Array";
import * as Order from "effect/Order";
import * as Result from "effect/Result";

// Result.succeed({ count: { $integer: "AQAAAAAAAAA=" } })
const json = ConvexValue.toJson({ count: 1n });

// Result.succeed({ count: 1n })
const value = Result.flatMap(json, ConvexValue.fromJson);

// A Result of 74 bytes, which includes the system fields Convex will add
const bytes = ConvexValue.documentSize({ x: 1 });

const byScore = Order.mapInput(
  ConvexValue.Order,
  (player: { readonly score?: number }) => player.score,
);
const sorted = Array.sort([{ score: 0 }, {}, { score: -0 }], byScore);
```
