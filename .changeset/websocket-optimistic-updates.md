---
"@confect/js": minor
---

Add `optimisticUpdate` to `WebSocketClient.mutation`. Use `OptimisticUpdate.patch` for one loaded result or `OptimisticUpdate.patchAll` for all loaded results of a query. Both take decoded values. Convex reconciles each pending mutation across subscriptions and one-shot reads on the same client.

```ts
import { OptimisticUpdate } from "@confect/js";

const remove = client.mutation(
  refs.public.notes.delete_,
  { noteId },
  {
    optimisticUpdate: ({ noteId }) => [
      OptimisticUpdate.patch(refs.public.notes.list, {}, (notes) =>
        notes.filter((note) => note._id !== noteId),
      ),
    ],
  },
);
```
