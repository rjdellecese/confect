import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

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
