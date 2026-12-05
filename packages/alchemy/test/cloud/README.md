# Run the Alchemy cloud tests

These tests run `@confect/alchemy`'s providers against the real Convex
management and deployment APIs. They create and delete projects, deployments,
and deploy keys on a real team, so they are opt-in: `pnpm test` and CI don't
run them.

Use a team set aside for testing. From the repository root, run:

```sh
CONVEX_ACCESS_TOKEN=<token> CONVEX_TEAM_ID=<team ID> pnpm test:alchemy:cloud
```

Each test gets a `Cloud.sandbox`. Projects that a test names start with
`confect-alchemy-test-`, followed by the run's and the test's random IDs.
Projects that the providers name themselves start with `alchemy-project-`.
The sandbox records the ID and requested name of every project the test
creates, through a stack or directly, and deletes those projects when the test
ends, even when it fails. The name finds a project whose create response was
lost.
After the run, the global setup deletes any project left with the run's
prefix. Before the next run, it deletes `confect-alchemy-test-` projects
older than an hour, which an interrupted run may have left behind.

Some failures can't be requested from Convex, such as a lost response or a 503. `test/fixtures/Network.ts` wraps the real `HttpClient`: a handler can
send the request and then lose its response, or answer without sending it.
Every other request reaches Convex unchanged.

`vitest.cloud.config.ts` discovers these tests. The ordinary `@confect/alchemy`
test project excludes them.
