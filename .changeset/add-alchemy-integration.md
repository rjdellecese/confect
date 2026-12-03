---
"@confect/alchemy": minor
---

Add `@confect/alchemy` to provision Convex cloud resources and deploy applications in Alchemy stacks. Use `Convex` resources for projects, deployments, deploy keys, environment variables, and plain Convex code, or `Confect.Backend` to run Confect codegen before deployment. Projects and deployments are retained by default. Their IDs, slugs, deployment names, and deployment references are branded by kind; brand a team ID read from configuration with the re-exported `TeamId`.

Use `Confect.Backend`'s `env` option or `Convex.BorrowedEnvironmentVariables` to adopt and restore readable values. Declare a `Convex.EnvironmentVariable` to create or overwrite a single name without reading its previous value. The value is retained on removal unless you opt into destruction. When Convex confirms that a project or deployment was deleted outside the stack, the next deploy recreates it, issues its deploy keys again, and writes `Convex.EnvironmentVariable` values and code to the new deployment. A borrowed map stops with `EnvironmentTargetChange` instead, because the values it would restore were deleted.

Pass `Convex.providers()` as the stack's providers. They call Convex through `@confect/platform`'s clients over the stack's `HttpClient`, read `CONVEX_ACCESS_TOKEN` only when a management operation runs, and fail with `@confect/platform`'s request errors, such as `NotFound`, which you can catch by tag.

Use `Convex.PrepareCommand` to type a reusable preparation step for `Convex.Code`. A `DeployKeyRecoveryRequired` failure includes a typed `reason` and recovery instructions without exposing the credential.

The integration requires Alchemy `2.0.0-beta.85` and stable Effect `^4.1.0`. On Node.js, install `@effect/platform-node` in the stack workspace and use Node.js 24.11.1 or later on 24.x, or 25.1.0 or later.
