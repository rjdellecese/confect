import * as NodeServices from "@effect/platform-node/NodeServices";
import { pipe } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const generateFixture = (
  cliEntry: string,
  fixtureDirectory: string,
): Effect.Effect<void, never, ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const exitCode = yield* spawner.exitCode(
      ChildProcess.make(
        process.execPath,
        [cliEntry, "build", "--target", "convex"],
        {
          cwd: fixtureDirectory,
          stdout: "inherit",
          stderr: "inherit",
        },
      ),
    );
    if (exitCode !== 0) {
      return yield* Effect.die(
        `Confect fixture generation failed (exit code ${exitCode})`,
      );
    }
  }).pipe(Effect.orDie);

// Resolve the CLI by repository location so the harness does not depend on
// @confect/cli, which would create a workspace cycle through @confect/server.
const confectCliEntryUrl = new URL(
  "../../../packages/cli/bin/confect.mjs",
  import.meta.url,
);

/**
 * Runs `confect build --target convex` in the fixture package before Vitest
 * starts the suite. The child process's working directory selects the app.
 *
 * Codegen runs both locally and on CI. The fixtures' generated outputs
 * (`confect/_generated/` and the wrapper files under `convex/`) are committed
 * to the repo, and CI verifies (via the `verify-codegen-committed` action) that
 * codegen produces no changes—i.e. that the committed outputs are up-to-date.
 */
export const setupForFixture =
  (baseDir: string, fixtureSubpath: string) => () =>
    pipe(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fixtureDirectory = path.resolve(baseDir, fixtureSubpath);
        const cliEntry = yield* path.fromFileUrl(confectCliEntryUrl);

        yield* generateFixture(cliEntry, fixtureDirectory);
      }),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
