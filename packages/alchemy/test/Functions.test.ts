import { Bindings } from "@confect/alchemy";
import * as Functions from "@confect/alchemy/Functions";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, expectTypeOf, it, layer } from "@effect/vitest";
import type { Provider } from "alchemy/Provider";
import type { Random } from "alchemy/Random";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import type { Self } from "alchemy/Self";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's `FileSystem` cannot create a junction, the one directory link Windows allows without elevated rights.
import * as NodeFs from "node:fs";

class Signer extends Context.Service<Signer, { readonly key: string }>()(
  "@confect/alchemy/test/Functions.test/Signer",
) {}

class Cache extends Context.Service<Cache, { readonly name: string }>()(
  "@confect/alchemy/test/Functions.test/Cache",
) {}

const signer = Bindings.make(
  "Signer",
  Layer.effect(
    Signer,
    Effect.succeed({ key: "key" }) as Effect.Effect<
      { readonly key: string },
      never,
      Provider<Random> | RuntimeContext | Self
    >,
  ),
);
const cache = Bindings.make("Cache", Layer.succeed(Cache, { name: "cache" }));

describe("make", () => {
  it("records the names of the bindings it declares", () => {
    const AppFunctions = Functions.make(signer, cache);
    expect(AppFunctions.bindingNames).toEqual(["Signer", "Cache"]);
    expectTypeOf(AppFunctions).toEqualTypeOf<
      Functions.Functions<"Signer" | "Cache", Provider<Random>>
    >();
  });

  it("rejects bindings whose constructors fail with anything but a configuration error", () => {
    const failing = Bindings.make(
      "Failing",
      Layer.effect(Cache, Effect.fail("unreachable" as const)),
    );
    // @ts-expect-error Alchemy accepts only `ConfigError` from a constructor at deploy.
    const rejected = Functions.make(failing);
    expect(rejected.bindingNames).toEqual(["Failing"]);
  });
});

layer(NodeServices.layer)("the functions resource", (test) => {
  const AppFunctions = Functions.make(cache);
  const deployment = { deploymentName: "app", url: "https://app.example" };

  const defect = (props: {
    readonly rootDir: string;
    readonly typeCheckCommand?: string;
  }) =>
    Effect.map(
      Effect.exit(
        // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- These tests end at the type check or at the first service Alchemy's resource asks for, so only the platform services the suite provides are used.
        AppFunctions("Functions", { deployment, ...props }) as Effect.Effect<
          void,
          never,
          FileSystem.FileSystem | Path.Path
        >,
      ),
      (exit) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined),
    );

  // A project as `convex typecheck` expects it: a `package.json` that lists
  // `convex`, a `convex/tsconfig.json`, and this package's own `convex` and
  // `typescript` linked into `node_modules`.
  const project = Effect.fn(function* (source: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const rootDir = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(path.join(rootDir, "convex"));
    yield* fs.makeDirectory(path.join(rootDir, "node_modules"));
    yield* fs.writeFileString(
      path.join(rootDir, "package.json"),
      '{ "dependencies": { "convex": "*" } }',
    );
    yield* fs.writeFileString(
      path.join(rootDir, "convex/tsconfig.json"),
      '{ "compilerOptions": { "strict": true, "noEmit": true }, "include": ["./**/*"] }',
    );
    yield* fs.writeFileString(path.join(rootDir, "convex/example.ts"), source);
    for (const dependency of ["convex", "typescript"]) {
      NodeFs.symlinkSync(
        path.join(import.meta.dirname, "../node_modules", dependency),
        path.join(rootDir, "node_modules", dependency),
        "junction",
      );
    }
    return rootDir;
  });

  test.effect(
    "stops a deploy whose functions fail Convex's own type check",
    () =>
      Effect.gen(function* () {
        const rootDir = yield* project('export const count: number = "one";\n');
        const error = yield* defect({ rootDir });
        expect(error).toMatchObject({
          _tag: "TypeCheckFailedError",
          output: expect.stringContaining("TS2322"),
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  test.effect(
    "goes on to deploy functions that pass Convex's own type check",
    () =>
      Effect.gen(function* () {
        const rootDir = yield* project("export const count: number = 1;\n");
        const error = yield* defect({ rootDir });
        expect(error).toBeInstanceOf(Error);
        expect(Functions.TypeCheckFailedError.is(error)).toBe(false);
      }).pipe(Effect.scoped),
    60_000,
  );

  test.effect(
    "runs the given command through the system shell in place of Convex's own",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const rootDir = yield* fs.makeTempDirectoryScoped();
        const windows = process.platform === "win32";
        const script = path.join(rootDir, windows ? "check.cmd" : "check");
        yield* fs.writeFileString(
          script,
          windows
            ? "@echo off\r\necho checked %~1\r\nexit /b 3\r\n"
            : '#!/bin/sh\necho "checked $1"\nexit 3\n',
        );
        yield* fs.chmod(script, 0o755);

        const error = yield* defect({
          rootDir,
          typeCheckCommand: `${windows ? "check" : "./check"} "the functions"`,
        });
        expect(error).toMatchObject({
          _tag: "TypeCheckFailedError",
          output: expect.stringContaining("checked the functions"),
        });
        const passed = yield* defect({
          rootDir,
          typeCheckCommand: "node --version",
        });
        expect(passed).toBeInstanceOf(Error);
        expect(Functions.TypeCheckFailedError.is(passed)).toBe(false);
      }).pipe(Effect.scoped),
  );

  test.effect(
    "fails before deploying when the functions do not pass the type check",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const projectDir = yield* fs.makeTempDirectoryScoped();
        const rootDir = path.join(projectDir, "app");
        const cli = path.join(projectDir, "node_modules/convex/bin/main.js");
        yield* fs.makeDirectory(rootDir);
        yield* fs.makeDirectory(path.dirname(cli), { recursive: true });
        yield* fs.writeFileString(
          cli,
          'console.log(`checked: ${process.argv[2]} in ${require("node:path").basename(process.cwd())}`);\nconsole.error("error TS2345");\nprocess.exit(1);\n',
        );

        const error = yield* defect({ rootDir });
        expect(Functions.TypeCheckFailedError.is(error)).toBe(true);
        expect(error).toMatchObject({
          rootDir,
          output: expect.stringContaining("checked: typecheck in app"),
          message: expect.stringContaining("error TS2345"),
        });
      }).pipe(Effect.scoped),
  );

  test.effect(
    "fails before deploying when the functions cannot be checked",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const rootDir = yield* fs.makeTempDirectoryScoped();
        const error = yield* defect({ rootDir });
        expect(error).toMatchObject({
          _tag: "TypeCheckFailedError",
          output: expect.stringContaining("No convex CLI was found"),
        });
      }).pipe(Effect.scoped),
  );
});
