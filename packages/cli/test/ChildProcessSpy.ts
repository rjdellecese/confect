import * as Effect from "effect/Effect";
import { Spy } from "effect/testing";
import { execArgv } from "./execArgv";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Spy on real fork handles to verify IPC cleanup and joined subprocess termination.
import * as ChildProcess from "node:child_process";

type Fork = (
  file: URL,
  options: ChildProcess.ForkOptions,
) => ChildProcess.ChildProcess;

let next: Fork | undefined;

export const fork = Spy.make<Fork>((file, options) => {
  const run = next ?? ChildProcess.fork;
  next = undefined;
  return run(file, { execArgv, ...options });
});

export const onNextFork = (implementation: Fork) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      next = implementation;
    }),
    () =>
      Effect.sync(() => {
        next = undefined;
      }),
  );
