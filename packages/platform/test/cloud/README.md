# Run the platform cloud tests

These tests run `@confect/platform`'s clients against the real Convex
management and deployment APIs. Convex documents none of its error codes, so
the suite is how the package knows which operation returns which code: each
test provokes one code on one operation and checks that it arrives as the
error that names it. The unit tests in `test/` check the same mapping against
stubbed responses, and cover the codes that this suite can't provoke.

The tests create and delete projects, deployments, and deploy keys on a real
team, so they are opt-in: `pnpm test` doesn't run them. CI runs them in their
own workflow; see [Run in CI](#run-in-ci).

Use a team set aside for testing, on the free plan, and a team access token
for it. The tests read the team from the token. From the repository root, run:

```sh
CONVEX_ACCESS_TOKEN=<token> pnpm test:platform:cloud
```

Each test file builds one fixture for all its tests: a project or two, their
deployments, and the keys the tests use as other credentials. Every project's
name starts with `confect-platform-test-`, followed by the run's ID. The
fixture deletes its projects when the file finishes. After the run, the global
setup deletes any project left with the run's prefix. Before the next run, it
deletes `confect-platform-test-` projects older than an hour, which an
interrupted run may have left behind. The suite touches no other project.

The suite never creates a team or invites a member. Its calls to the member,
invitation, and access-token operations are ones Convex refuses: they use the
suite's team access token, which may not manage members or tokens, or name a
team that doesn't exist. Tests that need a team the token can't read use team
1, and only list from it.

## What a failure means

`Sandbox.failsWith` fails a test when the operation answers with any error
other than the one that names the expected code, and `Sandbox.named` fails a
test when an operation that should succeed answers with a code that no error
names. Both messages give the operation, the status, and the code. When Convex
adds a code or moves one to another operation, that message is where it shows
up first: name the code in `PlatformError`, list it on the operation in the
client's `operationCodes`, and add a case here and in the unit tests.

`Sandbox.ts` lists the few codes that the package leaves on a status-named
error on purpose, and why.

Some cases depend on the team's plan. On a free-plan team Convex answers
custom domains, custom roles, audit logs, log streams, and data sync with a
code that says the plan doesn't include them, and those are the codes the
suite checks. On a paid team those tests fail. The codes behind those gates,
such as `LogStreamAlreadyExists`, come from Convex's source and have unit tests
only.

`vitest.cloud.config.ts` discovers these tests and runs the two files at once;
the tests in each file run one after another. The ordinary `@confect/platform`
test project runs only `test/*.test.ts`, though it typechecks this directory.

## Run in CI

The `Platform Cloud` workflow runs the suite on pull requests and pushes to
`main` that change `packages/platform` or the lockfile, once a night, and on
demand. It reads a team access token for the dedicated test team from the
`ALCHEMY_TEST_CONVEX_ACCESS_TOKEN` repository secret, the same team and secret
that `@confect/alchemy`'s cloud suite uses.

- Pull requests from forks receive no secrets, so the job passes with a notice
  and without running the suite. Run the workflow by hand on a reviewed branch
  to test such a change.
- The workflow shares the `alchemy-cloud` concurrency group with the `Alchemy
  Cloud` workflow, so runs of either suite take turns on the team, and a
  running one is never cancelled before its teardown.
- The job is not a required check: Convex can change a code at any time, and
  that should open an investigation rather than block an unrelated merge.
