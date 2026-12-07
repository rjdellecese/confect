import * as Cause from "effect/Cause";
import * as Command from "effect/cli/Command";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Runtime from "effect/Runtime";
import packageJson from "../package.json" with { type: "json" };
import { confect } from "./confect";
import { renderCause } from "./Evaluation";

/**
 * Print a failed command once. Interruptions and failures `Command.run` has
 * already presented print nothing; the runner then exits with the failure's
 * exit code.
 */
const report = (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ||
  !cause.pipe(Cause.squash, Runtime.getErrorReported)
    ? Effect.void
    : cause.pipe(renderCause, Console.error);

/**
 * The CLI program. It reports its own failures, so run it with error reporting
 * disabled.
 *
 * @internal
 */
export const cliApp = Command.run(confect, {
  version: packageJson.version,
}).pipe(Effect.tapCause(report));
