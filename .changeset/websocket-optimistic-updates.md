---
"@confect/js": minor
---

Add `optimisticUpdate` to `WebSocketClient.mutation`. Use `QueryPatch.make` for one loaded result or `QueryPatch.forAllArgs` for all loaded results of a query. Both take decoded values. Convex reconciles each pending mutation across subscriptions and one-shot reads on the same client.

```ts
import { QueryPatch } from "@confect/js";

const remove = client.mutation(
  refs.public.notes.delete_,
  { noteId },
  {
    optimisticUpdate: ({ noteId }) => [
      QueryPatch.make(refs.public.notes.list, {}, (notes) =>
        notes.filter((note) => note._id !== noteId),
      ),
    ],
  },
);
```
