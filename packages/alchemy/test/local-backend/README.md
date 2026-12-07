# Run the Alchemy local-backend tests

Use Node 24, as pinned in the root `.node-version`. The shared fixture includes
Node actions, which the local Convex backend cannot deploy under Node 26.
From the repository root, run:

```sh
pnpm build
pnpm test:alchemy:local-backend
```

These tests run `Convex.EnvironmentVariable`, `Convex.Code`, and
`Confect.Backend` against a real local Convex backend, targeting it as a
self-hosted backend with its URL and admin key. They use the private
[`confect-local-backend` harness](../../../../tools/local-backend/README.md).
Pushes run the real Convex and Confect CLIs from the shared fixture project in
`tools/local-backend/fixtures`. Its `groups/environment:read` query lets a test
check a variable as deployed functions see it.

`Functions.test.ts` deploys another project, the fixture application in
`test/fixtures/app`, whose functions read an Alchemy binding. It copies the
application to a temporary directory first, and pushes the shared fixture
project again when it ends, so the suites that run after it find the functions
they expect. Regenerate the application's committed Confect output with
`pnpm codegen:alchemy:fixtures`.

Each test gets a `LocalStack.sandbox`. Variables the test declares start with a
random `ALCHEMY_TEST_` prefix, and the sandbox unsets them when the test ends,
so a rerun starts clean. Requests to the backend go through
`test/fixtures/Network.ts`, which lets a test watch an operation's requests or
answer them without reaching the backend.

The backend uses ports 3210 and 3211. Run this suite separately from the other
local-backend suites and the example app. The Packages CI workflow runs this
suite in its own job.

`vitest.local-backend.config.ts` discovers these tests. The ordinary
`@confect/alchemy` test project excludes them.
