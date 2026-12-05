---
"@confect/alchemy": minor
---

Add `@confect/alchemy` to provision Convex cloud resources and deploy applications in Alchemy stacks. Use `Convex` resources for projects, deployments, deploy keys, environment variables, and plain Convex code, or `Confect.Backend` to run Confect codegen before deployment. Projects and deployments are retained by default. Projects carry an `alchemy-` ownership tag, so a later deploy of the same stack and stage recognizes its project without adoption, even after Convex's response to the create was lost. Their IDs, slugs, deployment names, and deployment references are branded by kind; brand a team ID read from configuration with the re-exported `TeamId`.

Use `Confect.Backend`'s `env` option, or declare a `Convex.EnvironmentVariable` for a single name, to create or overwrite environment variables on every deploy without reading their previous values, so the deploy key needs only `deployment:env:write`. The backend pushes its code only after every value is written. A removed value is retained unless you opt into destruction. `Convex.Code` and `Confect.Backend` output the deployment's `convexCloudUrl` and `convexSiteUrl`, which follow a custom domain, for a frontend's Convex URL and HTTP actions. When Convex confirms that a project or deployment was deleted outside the stack, the next deploy recreates it, issues its deploy keys again, and writes environment variables and code to the new deployment.

Pass `Convex.providers()` as the stack's providers. It registers a `Convex` Alchemy auth provider, so the access token comes from `CONVEX_ACCESS_TOKEN` in the environment or from an Alchemy profile (`alchemy profile edit --add Convex`). They call Convex through `@confect/platform`'s clients over the stack's `HttpClient`, resolve a Convex access token only when a management operation runs, and fail with `@confect/platform`'s request errors, such as `NotFound`, which you can catch by tag.

`Convex.EnvironmentVariable`, `Convex.Code`, and `Confect.Backend` also deploy to a self-hosted Convex backend when you pass `selfHostedUrl` and `adminKey` in place of `deployment` and `deployKey`, the same pair the Convex CLI reads from `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY`. A self-hosted target has no deployment name, so its `name` output is `undefined`.

Use `Convex.PrepareCommand` to type a reusable preparation step for `Convex.Code`. A `DeployKeyRecoveryRequired` failure includes a typed `reason` and recovery instructions without exposing the credential.

The integration requires Alchemy `2.0.0-beta.85` and stable Effect `^4.1.0`. On Node.js, install `@effect/platform-node` in the stack workspace and use Node.js 24.11.1 or later on 24.x, or 25.1.0 or later.
