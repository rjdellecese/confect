import * as Number from "effect/Number";
import * as Path from "effect/Path";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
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
  isOutputDirectory,
  removePathIfExists,
  toModuleImportPath,
  toPosixPath,
} from "@confect/cli/utils";

layer(NodeServices.layer)("generated output paths", (it) => {
  it.effect(
    "distinguishes normalized directory names from linked ancestors",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped()
          .pipe(Effect.flatMap(fs.realPath));
        const nested = path.join(root, "src", "convex");
        yield* fs.makeDirectory(nested, { recursive: true });
        const normalized = yield* isOutputDirectory(nested).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            realPath: () =>
              Effect.succeed(path.join(root, "expanded", "convex")),
          }),
        );
        expect(normalized).toBe(true);
        const link = path.join(root, "linked");
        yield* fs.symlink(path.join(root, "src"), link);
        const redirected = yield* isOutputDirectory(path.join(link, "convex"));
        expect(redirected).toBe(false);
      }).pipe(Effect.scoped),
  );
});

const SPECIFIER_PLATFORMS = [
  { name: "posix", pathLayer: NodePath.layerPosix, sep: "/" },
  { name: "win32", pathLayer: NodePath.layerWin32, sep: "\\" },
] as const;

for (const { name, pathLayer, sep } of SPECIFIER_PLATFORMS) {
  const p = (...segments: ReadonlyArray<string>) => Array.join(segments, sep);

  layer(pathLayer)(`module specifiers, built from ${name} paths`, (it) => {
    it.effect("toPosixPath rewrites the platform separator", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        expect(toPosixPath(path, p("_generated", "tables", "notes.ts"))).toBe(
          "_generated/tables/notes.ts",
        );
      }),
    );

    it.effect("toPosixPath leaves a separator-free path alone", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        expect(toPosixPath(path, "notes.ts")).toBe("notes.ts");
      }),
    );

    it.effect("toModuleImportPath emits a POSIX relative specifier", () =>
      Effect.gen(function* () {
        const actual = yield* toModuleImportPath(
          p("..", "_generated", "schema.ts"),
        );
        expect(actual).toBe("../_generated/schema");
      }),
    );

    it.effect("toModuleImportPath prefixes a bare sibling path with ./", () =>
      Effect.gen(function* () {
        const actual2 = yield* toModuleImportPath(p("tables", "notes.ts"));
        expect(actual2).toBe("./tables/notes");
      }),
    );
  });
}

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

layer(Layer.empty)("removePathIfExists", (it) => {
  it.effect("retries a removal refused as busy", () =>
    Effect.gen(function* () {
      const { exit, attempts } = yield* refusedRemoval("Busy", 2);
      expect(exit).toEqual(Exit.void);
      expect(attempts).toBe(3);
    }).pipe(Effect.scoped),
  );

  it.effect("names the path once a busy removal stays refused", () =>
    Effect.gen(function* () {
      const { error, exit, attempts } = yield* refusedRemoval("Busy", Infinity);
      expect(exit).toEqual(
        Exit.fail(PathInUseError.make({ path: "generated.ts", cause: error })),
      );
      expect(attempts).toBe(101);
    }).pipe(Effect.scoped),
  );

  it.effect("does not retry other refusals", () =>
    Effect.gen(function* () {
      const { error, exit, attempts } = yield* refusedRemoval(
        "PermissionDenied",
        Infinity,
      );
      expect(exit).toEqual(Exit.fail(error));
      expect(attempts).toBe(1);
    }).pipe(Effect.scoped),
  );
});
