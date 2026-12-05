# Run the Alchemy cloud tests

These tests run `@confect/alchemy`'s providers against the real Convex
management and deployment APIs. They create and delete projects, deployments,
and deploy keys on a real team, so they are opt-in: `pnpm test` and CI don't
run them.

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

`vitest.cloud.config.ts` discovers these tests and runs up to four files at
once; the tests in each file run one after another. The ordinary
`@confect/alchemy` test project excludes them.
