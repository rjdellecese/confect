import type * as EvaluationModule from "@confect/cli/Evaluation";
import { validateImplFiles } from "@confect/cli/LeafModule";
import * as Codegen from "@confect/cli/confect/codegen";
import * as Array from "effect/Array";
import * as Command from "effect/cli/Command";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { flow } from "effect/Function";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import { channel } from "node:diagnostics_channel";
import { vi } from "vitest";
import * as Project from "./Project";

vi.mock("@confect/cli/Evaluation", (importOriginal) =>
  importOriginal<typeof EvaluationModule>().then((Evaluation) => ({
    ...Evaluation,
    generateSnapshot: Codegen.generateWithSnapshot.pipe(
      Effect.map(({ snapshot }) => snapshot),
      Evaluation.catchAsEvaluationError,
    ),
    updateDeclarations: flow(
      Codegen.updateDeclarations,
      Evaluation.catchAsEvaluationError,
    ),
    validate: flow(validateImplFiles, Evaluation.catchAsEvaluationError),
    loadPreviousFunctionPaths: Evaluation.catchAsEvaluationError(
      Codegen.loadPreviousFunctionPaths,
    ),
  })),
);

export const run = Effect.promise(
  () => import("@confect/cli/confect/dev"),
).pipe(
  Effect.flatMap(({ dev }) => Command.runWith(dev, { version: "test" })([])),
);

export const start = Effect.fnUntraced(function* (
  project: Effect.Success<typeof Project.make>,
) {
  const path = yield* Path.Path;
  const console = yield* TestConsole.make;
  const captured = yield* Project.makeOutput;
  const record = (...args: ReadonlyArray<unknown>) =>
    captured.record(Array.join(Array.map(args, String), " "));
  const probe = yield* path.toFileUrl(path.join(project.root, "probe.ts"));
  const markers = channel(probe.href);
  const onMarker = (message: unknown) => captured.record(String(message));
  yield* Effect.acquireRelease(
    Effect.sync(() => markers.subscribe(onMarker)),
    () => Effect.sync(() => markers.unsubscribe(onMarker)),
  );
  yield* project.write(
    "probe.ts",
    `import { channel } from "node:diagnostics_channel"; export const mark = (message: string) => channel(import.meta.url).publish(message);`,
  );
  const watcher = yield* project.provide(run).pipe(
    Effect.provideService(Console.Console, {
      ...console,
      log: record,
      error: record,
    }),
    Effect.andThen(Effect.die("The dev loop returned before test teardown")),
    Effect.orDie,
    Effect.forkScoped,
  );
  const stopped = Fiber.join(watcher);
  yield* Effect.addFinalizer((testExit) =>
    Exit.isSuccess(testExit) && watcher.pollUnsafe() !== undefined
      ? stopped
      : Effect.void,
  );
  return {
    ...captured,
    waitFor: (text: string) =>
      Effect.raceFirst(captured.waitFor(text), stopped),
  };
});
