# Confect Oxlint rules

This private workspace package registers the `confect` JavaScript plugin loaded
by the root `oxlint.config.ts`.

## `effect-module-import-name`

Import an Effect module under its own name, and reach a global it shadows through
`globalThis`. A namespace import of an `effect` or `@effect/*` subpath takes
the subpath's last segment, and a module imported by name from the `effect` or
an `@effect/*` barrel keeps that name. Once the import holds the name,
TypeScript rejects calls to the native global through it, so code has to spell
out `globalThis.String` or `globalThis.Number`.

Reported:

```ts
import * as Str from "effect/String";
import { Record as Rec } from "effect";
```

Use:

```ts
import * as String from "effect/String";
import { Record } from "effect";

const label = String.trim(globalThis.String(input));
```

When the file declares its own binding with the module's name, the import takes
that name with a trailing underscore, as in
`import * as Order_ from "effect/Order"` beside `export const Order`. The
autofix renames the import and every reference. It is withheld when the file
reads a global with the new name, a nested scope declares that name, or a
reference is a shorthand property or an export specifier, because renaming would
change what the code refers to or the names it exposes. Lowercase barrel exports
such as `pipe`, namespace imports of a whole package, and modules outside
Effect are not checked.

## `no-schema-codec-wrappers`

Use Effect Schema's decoding and encoding functions directly instead of adding
functions that only forward their parameters to a codec. The rule also detects
forwarding wrappers that unwrap a codec result with `Result.getOrThrow`, as well
as stored encoding/decoding functions such as `const decode = Schema.decodeResult(Options)`.

Reported:

```ts
const decodeOptions = (options: Options): Options =>
  Schema.decodeResult(Options)(options).pipe(Result.getOrThrow);
```

Use the API at the call site:

```ts
const options = Schema.decodeResult(Options)(input).pipe(Result.getOrThrow);
```

Store reusable configuration on the schema or codec, not on a particular
encoding or decoding function:

```ts
const Json = Schema.fromJsonString(Schema.Unknown, { space: 2 });
const encoded = Schema.encodeResult(Json)(input).pipe(Result.getOrThrow);
```

The rule checks variable bindings and default exports for stored codec functions.
It also checks standalone helpers and default-export functions: expression-bodied
arrows and functions with a single return.
Each parameter must be forwarded unchanged exactly once. It resolves real
imports from `effect` and its `Schema`, `Result`, and `Function` subpaths,
including renamed imports and immutable aliases; shadowed names and unrelated
libraries are not treated as Effect APIs.

Functions that transform inputs, select schemas from their inputs, map results
or errors, branch, or execute additional statements are allowed. Defaults,
destructuring, rest parameters, type assertions, async functions, generators,
and zero-argument lazy thunks are outside this rule's scope. Inline callbacks and
object methods are also excluded: their enclosing API can require an adapter.
For example, an array callback receives an index as its second argument, whereas
a Schema codec accepts parse options there; passing the codec directly is not
necessarily type-compatible or behavior-preserving.
Inline codec use in combinators is allowed, as is schema construction with
`Options.make(input)` when its constructor semantics are appropriate.

`packages/server/test/Document.bench.ts` has a narrow configuration exception:
its cached-codec benchmarks must retain stored functions to measure the intended
comparison. The benchmark cases and baselines are unchanged.

There is deliberately no autofix. Moving codec construction out of a function
can change when a schema is evaluated, and removing `Result.getOrThrow` changes
the return and error contracts. Keep schema construction at its existing
evaluation boundary when replacing a wrapper.

## `prefer-effect-testing`

Import `Test`, `Assert`, and `Spy` from `effect/testing` in test files. The rule
reports imports from `vitest` and `@effect/vitest`, including `vi`. The only
automatic fix changes the source of an `expectTypeOf`-only import to
`expect-type`. Other imports need changes at their call sites.

## `prefer-test-each`

Yield a test for each row from a suite or root generator. Calling `Test.fn` or
`Test.test` builds a spec but doesn't register it. Give each row a distinct
label so the runner can identify the test.

```ts
import { Assert, Test } from "effect/testing";

export default Test.root("length")(function* () {
  for (const row of ["a", "b"]) {
    yield* Test.fn(`length of ${row}`)(() => {
      Assert.strictEquals(row.length, 1);
    });
  }
});
```

The rule adds `yield*` to discarded test cases in `for…of` loops inside a
suite or root generator. It reports discarded cases in `forEach` callbacks
without rewriting them: use a `for…of` loop to yield to the enclosing suite.

## Run the tests

Run the plugin's tests with:

```sh
pnpm etest --project confect-oxlint-rules
```
