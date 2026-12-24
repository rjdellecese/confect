import * as NodeUrl from "node:url";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";

const executable = NodeUrl.fileURLToPath(
  new URL("../../bin/confect.mjs", import.meta.url),
);
const dependencies = NodeUrl.fileURLToPath(
  new URL("../../../../apps/example/node_modules", import.meta.url),
);

export const readiness = "Generated files are up-to-date";
export const Runtime = Schema.Literals(["Node.js", "Bun"]);

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const executableSearchPath = yield* Config.String("PATH");
  const workspace = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-workspace-",
  });
  const workspaceRoot = yield* fileSystem.realPath(workspace);
  const packageRoot = path.join(workspaceRoot, "application with spaces");
  const absolutePath = (relativePath: string) =>
    path.join(packageRoot, relativePath);
  const read = (relativePath: string) =>
    fileSystem.readFileString(absolutePath(relativePath));
  const exists = (relativePath: string) =>
    fileSystem.exists(absolutePath(relativePath));
  const write = Effect.fn("BinaryConsumer.write")(function* (
    relativePath: string,
    source: string,
  ) {
    const filePath = absolutePath(relativePath);
    yield* fileSystem.makeDirectory(path.dirname(filePath), {
      recursive: true,
    });
    yield* fileSystem.writeFileString(filePath, source);
  });
  yield* fileSystem.writeFileString(path.join(workspace, "package.json"), "{}");
  yield* write("package.json", `{"type":"module"}`);
  yield* write("tsconfig.json", "{}");
  yield* fileSystem.symlink(dependencies, absolutePath("node_modules"));
  yield* fileSystem.makeDirectory(absolutePath("convex"));
  yield* fileSystem.makeDirectory(absolutePath("confect"));

  const start = (
    arguments_: ReadonlyArray<string>,
    cwd = packageRoot,
    environment: Readonly<Record<string, string>> = {},
    runtime: typeof Runtime.Type = "Node.js",
  ) =>
    ChildProcess.make(
      runtime === "Node.js" ? process.execPath : "bun",
      [
        ...(runtime === "Bun" ? ["--no-env-file", "--no-install"] : []),
        executable,
        ...arguments_,
      ],
      {
        cwd,
        extendEnv: false,
        env: {
          HOME: workspace,
          USERPROFILE: workspace,
          ...(runtime === "Bun" ? { PATH: executableSearchPath } : null),
          ...environment,
        },
      },
    );
  const run = Effect.fn("BinaryConsumer.run")(function* (
    arguments_: ReadonlyArray<string>,
    cwd?: string,
    environment?: Readonly<Record<string, string>>,
    runtime?: typeof Runtime.Type,
  ) {
    const processHandle = yield* start(arguments_, cwd, environment, runtime);
    return yield* Effect.all(
      {
        output: processHandle.all.pipe(Stream.decodeText(), Stream.mkString),
        status: processHandle.exitCode,
      },
      { concurrency: "unbounded" },
    );
  });
  return {
    fileSystem,
    packageRoot,
    absolutePath,
    read,
    exists,
    write,
    start,
    run,
  };
});
