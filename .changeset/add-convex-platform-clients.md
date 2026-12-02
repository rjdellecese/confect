---
"@confect/platform": minor
---

Add `@confect/platform` with named Effect operations for the Convex management and deployment APIs. Use `streamProjects` on a management client to consume projects across pages, or `getDeploymentInfo` on a deployment client to inspect one backend. Both clients send requests through the Effect `HttpClient` you provide. Successful responses are validated, issued credentials are redacted, and failures can be handled by tag, such as `NotFound`, with Convex's error code and message when it sends them.
