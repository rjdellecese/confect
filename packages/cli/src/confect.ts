import * as Command from "effect/cli/Command";
import { codegen } from "./confect/codegen";
import { dev } from "./confect/dev";
import * as Target from "./Target";

/**
 * @internal
 */
export const confect = Command.make("confect").pipe(
  Command.withDescription("Generate and sync Confect files with Convex"),
  Command.withSubcommands([
    codegen.pipe(Command.provide(Target.layer)),
    dev.pipe(Command.provide(Target.layer)),
  ]),
);
