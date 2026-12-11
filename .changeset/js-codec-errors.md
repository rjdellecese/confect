---
"@confect/js": major
---

`HttpClient` and `WebSocketClient` now fail with `CodecError.ArgsEncodingError` when a function's arguments don't encode and with `CodecError.ReturnsDecodingError` when its result doesn't decode, instead of `Schema.SchemaError` for both. Each names the function in `functionName` and keeps the `Schema.SchemaError` in `cause`, so a bad call can be told apart from a client and backend that disagree about the function's schema. `reactiveQuery` and `reactiveQueryResult` report the same two errors.

**Before:**

```ts
client
  .query(refs.public.notes.list)
  .pipe(Effect.catchTag("SchemaError", (error) => handle(error)));
```

**After:**

```ts
client.query(refs.public.notes.list).pipe(
  Effect.catchTags({
    // The arguments did not encode, so the function never ran.
    ArgsEncodingError: (error) => handle(error.cause),
    // The function ran, but its result did not decode.
    ReturnsDecodingError: (error) => handle(error.cause),
  }),
);
```
