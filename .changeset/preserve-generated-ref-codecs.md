---
"@confect/core": patch
---

Type the `returns` and `error` codecs on generated function refs as the function’s declared codecs instead of `Schema.Codec<any, any>`. Encoding a result with `returns` now keeps its wire type, and decoding with `error` yields the function’s own declared error, which excludes middleware failures.
