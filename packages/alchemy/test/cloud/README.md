# Run the Alchemy cloud tests

These tests run `@confect/alchemy`'s providers against the real Convex
management and deployment APIs. They create and delete projects, deployments,
and deploy keys on a real team, so they are opt-in: `pnpm test` doesn't run
them. CI runs them in their own workflow; see [Run in CI](#run-in-ci).

Use a team set aside for testing and a team access token for it. The tests read
the team from the token. From the repository root, run:

```sh
CONVEX_ACCESS_TOKEN=<token> pnpm test:alchemy:cloud
```

Each test file calls `Cloud.make()`, which builds an
`@alchemy.run/test/Vitest` test API with `Convex.providers()`. Every
`test.provider` test gets its own scratch stack: `stack.deploy`,
`stack.plan`, and `stack.destroy` run Alchemy's engine against that stack's
state, and `Drift.detect` and `Drift.repair` run against the same state.
Tests destroy their stack when they start and when they finish.

`sandbox(stack)` gives a test its view of Convex outside the stack: a
management client, the token's team, and project names unique to the test.
Names that a test chooses start with `confect-alchemy-test-`, followed by the
run's ID, the stage, and the test's random ID. When the test ends, even when it
fails, the sandbox deletes every project with the test's prefix and every
project that the stack's state still records, including projects whose names
the providers generated.

After the run, the global setup deletes any project left with the run's
prefix. Before the next run, it deletes `confect-alchemy-test-` projects older
than an hour, which an interrupted run may have left behind.

A project whose name a provider generated starts with its test's title, so
nothing marks it as the suite's. An interrupted run can leave one behind. On a
team that holds nothing else, set `ALCHEMY_TEST_CONVEX_TEAM_DEDICATED=true` and
the setup deletes every project on the team that is older than an hour. Never
set it with a token for a team that has projects you want to keep.

Some failures can't be requested from Convex, such as a lost response or a 503.
`test/fixtures/Network.ts` wraps the real `HttpClient` that a file's
providers use: a handler can send the request and then lose its response, or
answer without sending it. Every other request reaches Convex unchanged, and
the network records each operation so that a test can check which calls a
deploy made. The sandbox's `managementClient` bypasses the network, so
out-of-band changes and checks don't appear in those records.

Convex sometimes answers a request with a 500 or 503 that the same request a
moment later doesn't get, such as `updateProject`, or a variable write to a
deleted deployment that otherwise answers 404. `@confect/platform` sends
idempotent requests again after those answers, so the suite has no retries of
its own. The network sits below the platform's retries: it records every
attempt, and a handler answers every attempt, so a handler that answers with a
500 fails the request after the platform's last retry.

`Functions.ts` writes a temporary Convex project with one query that returns
the deployment's `TOKEN` variable. Tests push it with `Convex.Code` and call
the query to check what reached the deployment.

`Bindings.test.ts` deploys the fixture application in `test/fixtures/app` with
`Functions.make`, and calls each kind of function to check that it reads its
binding.

`CloudflareBindings.test.ts` deploys the fixture application in
`test/fixtures/cloudflare-app`, whose Node action uses a Cloudflare KV
namespace through Alchemy's `ReadWriteNamespaceHttp` binding, and calls the
action to check that it writes a key to the namespace and reads it back. Its
file adds `Cloudflare.providers()` to the scratch stacks through
`Cloud.make({ providers })`; those providers' requests bypass the network. The
test needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for an account
set aside for testing, as well as `CONVEX_ACCESS_TOKEN`. Without either
Cloudflare variable it is skipped, and its name says which variables are
missing. Besides a Convex project, it creates a KV namespace and an account API
token scoped to KV reads and writes in that account. It destroys its stack when
it starts and when it finishes, which deletes both. An interrupted run can leave
them behind; the global setup doesn't clean up Cloudflare.

```sh
CONVEX_ACCESS_TOKEN=<token> CLOUDFLARE_API_TOKEN=<token> \
  CLOUDFLARE_ACCOUNT_ID=<account> pnpm test:alchemy:cloud
```

`vitest.cloud.config.ts` discovers these tests and runs up to four files at
once; the tests in each file run one after another. The ordinary
`@confect/alchemy` test project excludes them.

## Run in CI

The `Alchemy Cloud` workflow runs the suite on pull requests and pushes to
`main` that change `packages/alchemy`, `packages/platform`, or the lockfile,
once a night, and on demand. It reads a team access token for a dedicated test
team from the `ALCHEMY_TEST_CONVEX_ACCESS_TOKEN` repository secret and declares
the team dedicated. It reads the Cloudflare credentials for
`CloudflareBindings.test.ts` from the `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` repository secrets; without them, that test is skipped.

- Pull requests from forks receive no secrets, so the job passes without
  running the suite and says so in a notice. Run the workflow by hand on the
  branch after reviewing it.
- Runs take turns, because they share one team, and a running one is never
  cancelled before its teardown.
- The nightly run catches changes on Convex's side, such as an API that starts
  to answer a request differently.
