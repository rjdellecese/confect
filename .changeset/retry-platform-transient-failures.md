---
"@confect/platform": minor
---

Retry transient failures in `ManagementClient` and `DeploymentClient`. An operation that is safe to repeat (a read, list, update, or delete, or a page of a `stream*` operation) now retries up to twice after a 429, 500, 502, 503, or 504 response or a `TransportError`, with jittered exponential backoff that waits at least as long as a `Retry-After` header asks. Operations that create something or issue a credential, such as `createProject`, `createDeployment`, and `createDeployKey`, still send their request once. A retried delete whose first attempt succeeded fails with `NotFound`.

Change the policy with the new `retry` option: `{ retry: { times: 0 } }` sends every request once, and `schedule` replaces the delays. `DeploymentClient.make` and `DeploymentClient.layer` now take these options as a third argument.
