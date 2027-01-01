# @confect/ui

## 12.1.0

### Minor Changes

- 0f2e5ca: Require `effect@~4.2.2` and, where used, `@effect/platform-node@~4.2.2`. For `@confect/ui`, install `effect@4.2.2` or `effect@4.2.3`.

  Stop the evaluation worker when `confect dev` exits unexpectedly.

### Patch Changes

- 78078f9: Support `effect@4.2.3` in `@confect/ui` so fresh installations can satisfy the `@effect/platform-node@4.2.3` peer requirement.

## 12.0.1

### Patch Changes

- 03bc5c0: Allow `@confect/ui` to install alongside `effect@4.2.2` and `@effect/platform-node@4.2.2` while keeping support for `effect@4.2.0` and `effect@4.2.1`.

## 12.0.0

### Minor Changes

- 75e6fbe: Add `@confect/ui`, bindings for Effect UI (`effect/ui`, new in Effect 4.2). `Query.Service` defines a stream query backed by a reactive Confect query, `PaginatedQuery.Service` shows a paginated query one live page at a time with next and previous navigation, and `Command.Mutation` and `Command.Action` define Command services that run a mutation or an action. Each takes a ref from `confect/_generated/refs`, which supplies the argument, result, and error schemas.

  ```ts
  import { Command, Query } from "@confect/ui";

  class ListNotes extends Query.Service<ListNotes>()(
    "notes/list",
    refs.public.notes.list,
  ) {}

  class DeleteNote extends Command.Mutation<DeleteNote>()(
    "notes/delete",
    refs.public.notes.delete_,
    {
      optimisticUpdate: ({ noteId }) => [
        ListNotes.patch({}, (notes) =>
          notes.filter((note) => note._id !== noteId),
        ),
      ],
    },
  ) {}
  ```

  Each class's `layer` calls Convex through `WebSocketClient` from `@confect/js`. A mutation's `optimisticUpdate` reaches all readers on that client. Convex removes the prediction on rejection or confirmation, even if the query's result stays the same.

  Because `effect/ui` is experimental and can change in a patch release, `@confect/ui` accepts only the Effect patch releases it was tested against: `effect` `>=4.2.0 <=4.2.1`.

### Patch Changes

- Updated dependencies
  - @confect/core@12.0.0
  - @confect/js@12.0.0
