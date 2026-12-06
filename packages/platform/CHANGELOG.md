# @confect/platform

## 11.1.0

### Minor Changes

- 5c11587: Add `@confect/platform` with named Effect operations for the Convex management and deployment APIs. Use `streamProjects` on a management client to consume projects across pages, or `getDeploymentInfo` on a deployment client to inspect one backend. Both clients send requests through the Effect `HttpClient` you provide. Successful responses are validated, issued credentials are redacted, and failures can be handled by tag, such as `NotFound`, with Convex's error code and message when it sends them. The project and deployment lookups also name the `TeamNotFound`, `ProjectNotFound`, and `DeploymentNotFound` codes that Convex's CLI relies on. Each kind of ID, slug, and deployment reference, such as a team ID, project slug, or webhook integration ID, has its own branded type; brand one read from configuration with its module, such as `TeamId`.
