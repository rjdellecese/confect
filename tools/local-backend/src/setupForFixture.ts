import * as NodeServices from "@effect/platform-node/NodeServices";
import { pipe } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const runCommand = (
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
): Effect.Effect<void, never, ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner;
    const exitCode = yield* spawner.exitCode(
      ChildProcess.make(command, args, {
        cwd,
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
    if (exitCode !== 0) {
      return yield* Effect.die(
        new Error(`${command} failed (exit code ${exitCode})`),
      );
    }
  }).pipe(Effect.orDie);

// Resolve the CLI by repository location so the harness does not depend on
// @confect/cli, which would create a workspace cycle through @confect/server.
// The CLI shim checks that its build output exists before running codegen.
const confectCliEntryUrl = new URL(
  "../../../packages/cli/bin/confect.mjs",
  import.meta.url,
);

/**
 * Run `confect codegen` in the fixture directory before the suite starts.
 *
 * The CLI walks up from `process.cwd()` to find the nearest `package.json` (see
 * `@confect/cli`'s `ProjectRoot`), which it then treats as the project root
 * when locating the Convex directory. Each fixture project therefore needs to
 * be the child process's cwd while its codegen runs.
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
        const fixtureDir = path.resolve(baseDir, fixtureSubpath);
        const cliEntry = yield* path.fromFileUrl(confectCliEntryUrl);
        yield* runCommand(process.execPath, [cliEntry, "codegen"], fixtureDir);
      }),
      Effect.provide(NodeServices.layer),
      Effect.runPromise,
    );
