import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    directory: path.dirname(import.meta.dirname),
    prefix: "compiler project ",
  });
  const root = yield* fs.realPath(directory);
  const local = (name: string) => path.join(root, name);
  const write = Effect.fn("fixture.write")(function* (
    name: string,
    text: string = "throw new Error('unexpected evaluation')",
  ) {
    const file = local(name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text);
  });
  yield* write("package.json", '{"name":"inventory-test","type":"module"}');
  yield* write("tsconfig.json", "{}");
  yield* fs.makeDirectory(local("convex"));
  yield* fs.makeDirectory(local("confect"));
  return { fs, root, local, write };
});
