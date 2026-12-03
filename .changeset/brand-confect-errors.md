---
"@confect/core": major
"@confect/js": major
"@confect/server": major
---

Make Confect’s tagged error classes nominal, and give each one a runtime marker with a static `is` guard. A separately declared error with the same tag and fields is no longer assignable to a Confect error such as `HttpClientError`, `WebSocketClientError`, or `GetByIdFailure`.

The guard recognizes an error by its marker instead of by class identity, so it also works for an error from another copy of the package or another realm, where `instanceof` fails:

```ts
import { HttpClient } from "@confect/js";

if (HttpClient.HttpClientError.is(error)) {
  // error: HttpClient.HttpClientError
}
```

### Breaking Changes

- A structurally identical error no longer type-checks where a Confect error is expected.
- Every Confect error instance has one more own property: its marker, a string such as `"~@confect/js/HttpClient/HttpClientError"` used as both key and value. The marker appears in `JSON.stringify(error)`, `error.toJSON()`, and inspected console output, and a deep-equality assertion against a plain object of the error’s fields no longer passes.

Schema-encoded error data is unchanged, including the errors your functions return to clients. So are `_tag`, `name`, `message`, and matching with `Effect.catchTag`. Application-defined errors need no marker.

To migrate, construct the exported error where you supplied a substitute, for example with `HttpClient.HttpClientError.make({ cause })`. Compare errors with a constructed error or a partial matcher such as `toMatchObject` rather than with a plain object.
