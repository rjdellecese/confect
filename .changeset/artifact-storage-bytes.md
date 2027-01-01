---
"@confect/bundle": major
"@confect/deploy": major
---

Use `Uint8Array` instead of strings for saved artifacts so invalid UTF-8 is rejected before upload. Existing canonical v1 JSON files and digests are unchanged.

### Breaking Changes

- `Artifact.encode` returns bytes in its Effect success channel.
- `Artifact.decode`, `Deployment.evaluate` and `Deployment.push` take bytes.

To migrate, read and write files in binary mode. Don't convert the bytes to text first.

**Before:**

```ts
const roundTrip = Effect.gen(function* () {
  const text = yield* Artifact.encode(artifact);
  yield* fs.writeFileString(path, text);
  return yield* Artifact.decode(yield* fs.readFileString(path));
});
```

**After:**

```ts
const roundTrip = Effect.gen(function* () {
  const bytes = yield* Artifact.encode(artifact);
  yield* fs.writeFile(path, bytes);
  return yield* Artifact.decode(yield* fs.readFile(path));
});
```
