import * as NodeAssert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";

export const Runtime = Schema.Literals(["node", "bun"]);

export const runtimeArguments = Match.type<typeof Runtime.Type>().pipe(
  Match.when("node", () => ["--import=tsx"]),
  Match.when("bun", () => ["--no-env-file", "--no-install"]),
  Match.exhaustive,
);

export const checkCommand = Effect.fn("ProjectFixture.checkCommand")(function* (
  executable: string,
  arguments_: ReadonlyArray<string>,
) {
  const childProcess = yield* ChildProcess.make(executable, arguments_);
  const [output, exitStatus] = yield* Effect.all(
    [
      childProcess.all.pipe(Stream.decodeText(), Stream.mkString),
      childProcess.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  NodeAssert.strictEqual(exitStatus, 0, output);
});

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporaryDirectory = yield* fileSystem.makeTempDirectoryScoped({
    directory: path.dirname(import.meta.dirname),
    prefix: "compiler project ",
  });
  const packageRoot = yield* fileSystem.realPath(temporaryDirectory);
  const absolutePath = (relativeFilePath: string) =>
    path.join(packageRoot, relativeFilePath);
  const writeFile = Effect.fn("ProjectFixture.writeFile")(function* (
    relativeFilePath: string,
    fileContents: string = "throw new Error('unexpected evaluation')",
  ) {
    const absoluteFilePath = absolutePath(relativeFilePath);
    yield* fileSystem.makeDirectory(path.dirname(absoluteFilePath), {
      recursive: true,
    });
    yield* fileSystem.writeFileString(absoluteFilePath, fileContents);
  });
  yield* writeFile("package.json", '{"name":"inventory-test","type":"module"}');
  yield* writeFile("tsconfig.json", "{}");
  yield* fileSystem.makeDirectory(absolutePath("convex"));
  yield* fileSystem.makeDirectory(absolutePath("confect"));
  return { fileSystem, packageRoot, absolutePath, writeFile };
});
