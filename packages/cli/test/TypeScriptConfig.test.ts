import { Assert, Test } from "effect/testing";
import * as TypeScriptConfig from "@confect/cli/TypeScriptConfig";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Record from "effect/Record";
import * as Result from "effect/Result";

const fixture = Effect.fnUntraced(function* (
  files: Record.ReadonlyRecord<string, string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs
    .makeTempDirectoryScoped()
    .pipe(Effect.flatMap((directory) => fs.realPath(directory)));
  for (const [name, contents] of Record.toEntries(files)) {
    const file = path.join(root, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }
  return { root, fs, path };
});

export default Test.root("TypeScriptConfig")(function* () {
  yield* Test.suite({ label: "TypeScriptConfig", shared: NodeServices.layer })(
    function* () {
      for (const { reason, cause } of [
        { reason: "NotFound", cause: undefined },
        { reason: "BadResource", cause: { code: "ENOTDIR" } },
      ] as const) {
        yield* Test.test(
          `keeps local aliases when an inherited candidate reports ${reason}`,
        )(function* () {
          const { root, fs, path } = yield* fixture({
            "tsconfig.json":
              '{"extends":"./base.json","compilerOptions":{"paths":{"local":["./value.ts"]}}}',
          });
          const base = path.join(root, "base.json");
          const error = PlatformError.systemError({
            _tag: reason,
            module: "FileSystem",
            method: "stat",
            pathOrDescriptor: base,
            cause,
          });
          const selected = yield* TypeScriptConfig.discover(root).pipe(
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              stat: (file) =>
                file === base ? Effect.fail(error) : fs.stat(file),
            }),
          );
          Assert.equals(
            Option.map(selected, (config) => config.aliases),
            Option.some(["local"]),
          );
        });
      }

      for (const { name, reason, cause } of [
        { name: "absent cause", reason: "BadResource", cause: undefined },
        { name: "null cause", reason: "BadResource", cause: null },
        { name: "primitive cause", reason: "BadResource", cause: "ENOTDIR" },
        {
          name: "another code",
          reason: "BadResource",
          cause: { code: "EACCES" },
        },
        { name: "non-string code", reason: "BadResource", cause: { code: 42 } },
        {
          name: "another platform reason",
          reason: "PermissionDenied",
          cause: { code: "ENOTDIR" },
        },
      ] as const) {
        yield* Test.test(`preserves the original platform failure for ${name}`)(
          function* () {
            const { root, fs, path } = yield* fixture({
              "tsconfig.json": '{"extends":"./base.json"}',
            });
            const base = path.join(root, "base.json");
            const error = PlatformError.systemError({
              _tag: reason,
              module: "FileSystem",
              method: "stat",
              pathOrDescriptor: base,
              cause,
            });
            const result = yield* TypeScriptConfig.discover(root).pipe(
              Effect.provideService(FileSystem.FileSystem, {
                ...fs,
                stat: (file) =>
                  file === base ? Effect.fail(error) : fs.stat(file),
              }),
              Effect.result,
            );
            Assert.ok(result._tag === "Failure");
            Assert.strictEquals(result.failure.cause, error);
          },
        );
      }

      yield* Test.test(
        "merges repeated inheritance branches in order without dropping shared aliases",
      )(function* () {
        const { root } = yield* fixture({
          "tsconfig.json": '{"extends":["./left.json","./right.json"]}',
          "left.json":
            '{"extends":"./shared.json","compilerOptions":{"paths":{"left":["./left.ts"]}}}',
          "right.json":
            '{"extends":"./shared.json","compilerOptions":{"strict":false}}',
          "shared.json":
            '{"compilerOptions":{"paths":{"shared":["./shared.ts"]}}}',
        });
        const selected = yield* TypeScriptConfig.discover(root);
        Assert.equals(
          Option.map(selected, (config) => config.aliases),
          Option.some(["shared"]),
        );
      });

      yield* Test.test(
        "retains aliases through cyclic inheritance without recursing forever",
      )(function* () {
        const { root } = yield* fixture({
          "tsconfig.json": '{"extends":"./base.json"}',
          "base.json":
            '{"extends":"./tsconfig.json","compilerOptions":{"paths":{"alias":["./value.ts"]}}}',
        });
        const selected = yield* TypeScriptConfig.discover(root);
        Assert.equals(
          Option.map(selected, (config) => config.aliases),
          Option.some(["alias"]),
        );
      });

      yield* Test.test(
        "selects the lexical nearest config without loading shadowed parents",
      )(function* () {
        const { root, fs, path } = yield* fixture({
          "tsconfig.json": '{"extends":',
          "physical/entry.ts": "export const value = 1;",
          "physical/tsconfig.json": '{"extends":',
          "lexical/tsconfig.json":
            '{"compilerOptions":{"paths":{"chosen":["./value.ts"]}}}',
          "lexical/jsconfig.json": '{"extends":',
        });
        yield* fs.symlink(
          path.join(root, "physical/entry.ts"),
          path.join(root, "lexical/entry.ts"),
        );
        const selected = yield* TypeScriptConfig.discover(
          path.join(root, "lexical"),
        );
        Assert.equals(
          selected,
          Option.some({
            path: path.join(root, "lexical/tsconfig.json"),
            aliases: ["chosen"],
          }),
        );
        Assert.equals(TypeScriptConfig.buildOptions(selected), {
          tsconfig: path.join(root, "lexical/tsconfig.json"),
        });
      });

      yield* Test.test(
        "preserves extends precedence and literal alias punctuation",
      )(function* () {
        const { root } = yield* fixture({
          "tsconfig.json": '{"extends":["./first.json","./second.json"]}',
          "first.json":
            '{"compilerOptions":{"paths":{"unused":["./wrong.ts"]}}}',
          "second.json":
            '{"compilerOptions":{"paths":{"@app.v1/*":["./*.ts"],"exact.name":["./value.ts"]}}}',
        });
        const selected = yield* TypeScriptConfig.discover(root);
        const patterns = TypeScriptConfig.aliasPatterns(selected);
        Assert.strictEquals(
          Array.some(patterns, (pattern) =>
            pattern.test("@app.v1/nested/value"),
          ),
          true,
        );
        Assert.strictEquals(
          Array.some(patterns, (pattern) =>
            pattern.test("@appXv1/nested/value"),
          ),
          false,
        );
        Assert.strictEquals(
          Array.some(patterns, (pattern) => pattern.test("exact.name")),
          true,
        );
        Assert.strictEquals(
          Array.some(patterns, (pattern) => pattern.test("exactXname")),
          false,
        );
        Assert.strictEquals(
          Array.some(patterns, (pattern) => pattern.test("unused")),
          false,
        );
      });

      yield* Test.test(
        "keeps absent configuration explicit and excludes the filesystem root",
      )(function* () {
        const path = yield* Path.Path;
        const selected = yield* TypeScriptConfig.discover(
          path.parse(path.resolve(".")).root,
        );
        Assert.equals(selected, Option.none());
        Assert.equals(TypeScriptConfig.buildOptions(selected), {
          tsconfigRaw: {},
        });
        Assert.equals(TypeScriptConfig.aliasPatterns(selected), []);
      });

      yield* Test.test(
        "reports a configuration directory through the bundler error channel",
      )(function* () {
        const { root } = yield* fixture({
          "tsconfig.json": "{}",
        });
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.remove(path.join(root, "tsconfig.json"));
        yield* fs.makeDirectory(path.join(root, "tsconfig.json"));
        const result = yield* TypeScriptConfig.discover(root).pipe(
          Effect.result,
        );
        Assert.strictEquals(Result.isFailure(result), true);
        if (Result.isFailure(result)) {
          Assert.strictEquals(result.failure._tag, "BundlerError");
        }
      });
    },
  );
});
