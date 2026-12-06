import * as NodePath from "@effect/platform-node/NodePath";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import { discoverTableFiles } from "@confect/cli/TableModule";

const refusedDiscovery = Effect.fnUntraced(function* (options: {
  readonly refusals: number;
  readonly present: boolean;
}) {
  const path = yield* Path.Path;
  const confect = path.resolve("/project/confect");
  const tables = path.join(confect, "tables");
  const attempts = yield* Ref.make(0);
  const error = PlatformError.systemError({
    _tag: "PermissionDenied",
    module: "FileSystem",
    method: "access",
    pathOrDescriptor: tables,
  });
  const discovering = yield* discoverTableFiles.pipe(
    Effect.provideService(ConfectDirectory, { get: Effect.succeed(confect) }),
    Effect.provideService(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        exists: (file) =>
          file === tables
            ? Ref.updateAndGet(attempts, (count) => count + 1).pipe(
                Effect.flatMap((count) =>
                  count > options.refusals
                    ? Effect.succeed(options.present)
                    : Effect.fail(error),
                ),
              )
            : Effect.succeed(false),
        readDirectory: (directory) =>
          Effect.succeed(
            directory === tables ? ["notes.ts", "notes.test.ts"] : [],
          ),
      }),
    ),
    Effect.exit,
    Effect.forkScoped,
  );
  yield* TestClock.adjust("2 seconds");
  return {
    error,
    exit: yield* Fiber.join(discovering),
    attempts: yield* Ref.get(attempts),
  };
});

layer(NodePath.layer)("discoverTableFiles", (it) => {
  it.effect(
    "finds no tables once a refused directory finishes being deleted",
    () =>
      Effect.gen(function* () {
        const { exit, attempts } = yield* refusedDiscovery({
          refusals: 1,
          present: false,
        });
        expect(exit).toEqual(Exit.succeed([]));
        expect(attempts).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect("lists tables once a refused directory becomes readable", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { exit, attempts } = yield* refusedDiscovery({
        refusals: 2,
        present: true,
      });
      expect(exit).toEqual(Exit.succeed([path.join("tables", "notes.ts")]));
      expect(attempts).toBe(3);
    }).pipe(Effect.scoped),
  );

  it.effect("reports a refusal that persists", () =>
    Effect.gen(function* () {
      const { error, exit, attempts } = yield* refusedDiscovery({
        refusals: Infinity,
        present: true,
      });
      expect(exit).toEqual(Exit.fail(error));
      expect(attempts).toBe(101);
    }).pipe(Effect.scoped),
  );
});
