import { Assert, Test } from "effect/testing";
import * as Number from "effect/Number";
import * as Path from "effect/Path";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { PathInUseError } from "@confect/cli/PathInUseError";
import {
  removePathIfExists,
  toModuleImportPath,
  toPosixPath,
} from "@confect/cli/utils";

const SPECIFIER_PLATFORMS = [
  { name: "posix", pathLayer: NodePath.layerPosix, sep: "/" },
  { name: "win32", pathLayer: NodePath.layerWin32, sep: "\\" },
] as const;

const refusedRemoval = Effect.fnUntraced(function* (
  reason: "Busy" | "PermissionDenied",
  refusals: number,
) {
  const attempts = yield* Ref.make(0);
  const error = PlatformError.systemError({
    _tag: reason,
    module: "FileSystem",
    method: "remove",
    pathOrDescriptor: "generated.ts",
  });
  const removing = yield* removePathIfExists("generated.ts").pipe(
    Effect.provideService(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        exists: () => Effect.succeed(true),
        remove: () =>
          Ref.updateAndGet(attempts, Number.increment).pipe(
            Effect.flatMap((count) =>
              count > refusals ? Effect.void : Effect.fail(error),
            ),
          ),
      }),
    ),
    Effect.exit,
    Effect.forkScoped,
  );
  yield* TestClock.adjust("2 seconds");
  return {
    error,
    exit: yield* Fiber.join(removing),
    attempts: yield* Ref.get(attempts),
  };
});

export default Test.root("utils")(function* () {
  for (const { name, pathLayer, sep } of SPECIFIER_PLATFORMS) {
    const p = (...segments: ReadonlyArray<string>) => Array.join(segments, sep);

    yield* Test.suite({
      label: `module specifiers, built from ${name} paths`,
      shared: pathLayer,
    })(function* () {
      yield* Test.test("toPosixPath rewrites the platform separator")(
        function* () {
          const path = yield* Path.Path;
          Assert.strictEquals(
            toPosixPath(path, p("_generated", "tables", "notes.ts")),
            "_generated/tables/notes.ts",
          );
        },
      );

      yield* Test.test("toPosixPath leaves a separator-free path alone")(
        function* () {
          const path = yield* Path.Path;
          Assert.strictEquals(toPosixPath(path, "notes.ts"), "notes.ts");
        },
      );

      yield* Test.test("toModuleImportPath emits a POSIX relative specifier")(
        function* () {
          const actual = yield* toModuleImportPath(
            p("..", "_generated", "schema.ts"),
          );
          Assert.strictEquals(actual, "../_generated/schema");
        },
      );

      yield* Test.test(
        "toModuleImportPath prefixes a bare sibling path with ./",
      )(function* () {
        const actual2 = yield* toModuleImportPath(p("tables", "notes.ts"));
        Assert.strictEquals(actual2, "./tables/notes");
      });
    });
  }

  yield* Test.suite({ label: "removePathIfExists", shared: Layer.empty })(
    function* () {
      yield* Test.test("retries a removal refused as busy")(function* () {
        const { exit, attempts } = yield* refusedRemoval("Busy", 2);
        Assert.equals(exit, Exit.void);
        Assert.strictEquals(attempts, 3);
      });

      yield* Test.test("names the path once a busy removal stays refused")(
        function* () {
          const { error, exit, attempts } = yield* refusedRemoval(
            "Busy",
            Infinity,
          );
          Assert.equals(
            exit,
            Exit.fail(
              PathInUseError.make({ path: "generated.ts", cause: error }),
            ),
          );
          Assert.strictEquals(attempts, 101);
        },
      );

      yield* Test.test("does not retry other refusals")(function* () {
        const { error, exit, attempts } = yield* refusedRemoval(
          "PermissionDenied",
          Infinity,
        );
        Assert.equals(exit, Exit.fail(error));
        Assert.strictEquals(attempts, 1);
      });
    },
  );
});
