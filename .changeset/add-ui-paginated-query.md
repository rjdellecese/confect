---
"@confect/ui": minor
---

Add `PaginatedQuery` to `@confect/ui` for showing a paginated query one page at a time with next and previous navigation. `PaginatedQuery.Service` defines a page query from a paginated query ref. A component keeps a `PaginatedQuery.Pager` in its Model, passes `PaginatedQuery.range(pager)` as `paginationOpts`, and moves it with `PaginatedQuery.next`, `PaginatedQuery.prev`, and `PaginatedQuery.first`. Each page stays live and keeps its range as items are added and removed.

```ts
import { PaginatedQuery } from "@confect/ui";

class NotesPage extends PaginatedQuery.Service<NotesPage>()(
  "notes/page",
  refs.public.notes.listPaginated,
  { numItems: 20 },
) {}
```
