import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Str from "effect/String";
import * as Rec from "effect/Record";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { assert } from "@effect/vitest";
import { ProjectRoot } from "@confect/cli/ProjectRoot";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import { ConvexDirectory } from "@confect/cli/ConvexDirectory";

export const table = `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "../_generated/id";
export default Table.make(() => Schema.Struct({ text: Schema.String, parent: Schema.optionalKey(Id("notes")) }));
`;

export const spec = `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import notesTable from "./_generated/tables/notes";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({ name: "list", returns: () => Schema.Array(notesTable.Doc) }));
`;

export const implFor = (
  group: string,
) => `import { FunctionImpl, GroupImpl } from "./_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DatabaseReader } from "./_generated/services";
import notesTable from "./_generated/tables/notes";
import ${group}Spec from "./${group}.spec";
const list = FunctionImpl.make(${group}Spec, "list", () => Effect.gen(function* () {
  const reader = yield* DatabaseReader;
  return yield* reader.table(notesTable).index("by_creation_time").collect();
}).pipe(Effect.orDie));
export default GroupImpl.make(${group}Spec).pipe(Layer.provide(list), GroupImpl.finalize);
`;

export const impl = implFor("notes");

export const emptyImpl = `import { GroupImpl } from "./_generated/server";
import notesSpec from "./notes.spec";
export default GroupImpl.make(notesSpec).pipe(GroupImpl.finalize);
`;

export const rootDependencies = `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
export class Greeting extends Context.Service<Greeting, string>()("Greeting") {}
export default Layer.succeed(Greeting, "hello");
`;

export const queryDependencies = `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
export class Farewell extends Context.Service<Farewell, string>()("Farewell") {}
export default Layer.succeed(Farewell, "goodbye");
`;

export const nodeActionDependencies = `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as os from "node:os";
export class Platform extends Context.Service<Platform, string>()("Platform") {}
export default Layer.sync(Platform, () => os.platform());
`;

export const makeOutput = Effect.gen(function* () {
  const lines = yield* Queue.unbounded<string>();
  let output = "";
  const record = (line: string) => {
    output += `${line}\n`;
    Queue.offerUnsafe(lines, line);
  };
  const waitFor = (text: string) =>
    Queue.take(lines).pipe(
      Effect.repeat({ while: (line) => !pipe(line, Str.includes(text)) }),
      Effect.timeoutOption("15 seconds"),
      Effect.map((result) =>
        assert.strictEqual(
          result._tag,
          "Some",
          `Waiting for ${text}:\n${output}`,
        ),
      ),
    );
  return {
    record,
    waitFor,
    output: () => output,
    clear: () => {
      output = "";
    },
  };
});

/**
 * @internal
 */
export const writtenFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const writes = yield* Ref.make<ReadonlyArray<string>>([]);
    const record = (file: string) =>
      pipe(file, Str.endsWith(".ts"))
        ? Ref.update(writes, (paths) => [...paths, file])
        : Effect.void;
    yield* effect.pipe(
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        writeFile: (...args) =>
          fs.writeFile(...args).pipe(Effect.tap(() => record(args[0]))),
        writeFileString: (...args) =>
          fs.writeFileString(...args).pipe(Effect.tap(() => record(args[0]))),
      }),
    );
    return yield* Ref.get(writes);
  });

/**
 * Retries a change that Windows refuses while another process has the file open
 * without delete sharing. esbuild's watch mode opens inputs that way each time
 * it polls recently changed files, so replacing or deleting a watched file
 * fails if it lands during one of those reads. Editors and shells retry; so do
 * the helpers below, for about a second and only for that refusal.
 */
const retryWhileHeldOpen = <A, R>(
  change: Effect.Effect<A, PlatformError, R>,
): Effect.Effect<A, PlatformError, R> =>
  change.pipe(
    Effect.retry({
      schedule: Schedule.spaced("10 millis"),
      times: 100,
      while: (error) =>
        error.reason._tag === "PermissionDenied" ||
        error.reason._tag === "Busy",
    }),
  );

/**
 * Replaces a file the way an editor's atomic save does.
 *
 * @internal
 */
export const rename = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* retryWhileHeldOpen(fs.rename(from, to));
});

/**
 * Deletes a file or directory that a running dev watcher observes. Use it for
 * every removal after the watcher starts; a removal before that has nothing to
 * collide with.
 *
 * @internal
 */
export const remove = Effect.fnUntraced(function* (
  target: string,
  options?: Parameters<FileSystem.FileSystem["remove"]>[1],
) {
  const fs = yield* FileSystem.FileSystem;
  yield* retryWhileHeldOpen(fs.remove(target, options));
});

/**
 * @internal
 */
export const installPackages = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of ["core", "server"]) {
    const source = path.resolve(import.meta.dirname, "../../../", name);
    const installed = path.join(root, "node_modules", "@confect", name);
    yield* fs.makeDirectory(installed, { recursive: true });
    yield* fs.copyFile(
      path.join(source, "package.json"),
      path.join(installed, "package.json"),
    );
    yield* fs.copy(path.join(source, "dist"), path.join(installed, "dist"));
    yield* fs.symlink(
      path.join(source, "node_modules"),
      path.join(installed, "node_modules"),
    );
  }
});

class InstalledPackages extends Context.Service<InstalledPackages, string>()(
  "@confect/cli/test/integration/Project/InstalledPackages",
) {}

export const layer = Layer.effect(
  InstalledPackages,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const installation = yield* fs.makeTempDirectoryScoped({
      directory: import.meta.dirname,
      prefix: "installation-",
    });
    yield* installPackages(installation);
    return path.join(installation, "node_modules", "@confect");
  }),
).pipe(Layer.provideMerge(NodeServices.layer));

/**
 * @internal
 */
export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({
    directory: import.meta.dirname,
    prefix: "consumer-",
  });
  const installed = yield* InstalledPackages;
  const local = path.join(root, "node_modules");
  yield* fs.makeDirectory(local);
  yield* fs.symlink(installed, path.join(local, "@confect"));
  const write = (file: string, contents: string) =>
    fs.writeFileString(path.join(root, file), contents);
  yield* fs.makeDirectory(path.join(root, "confect", "tables"), {
    recursive: true,
  });
  yield* fs.makeDirectory(path.join(root, "convex"));
  yield* write("package.json", '{"type":"module"}');
  yield* write(
    "tsconfig.json",
    '{"compilerOptions":{"moduleResolution":"Bundler"}}',
  );
  yield* write("confect/tables/notes.ts", table);
  yield* write("confect/notes.spec.ts", spec);
  yield* write("confect/notes.impl.ts", impl);

  const start = Effect.fnUntraced(function* (command: "dev" | "codegen") {
    const spawner = yield* ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        [path.resolve(import.meta.dirname, "../../bin/confect.mjs"), command],
        { cwd: root, extendEnv: true, env: { NO_COLOR: "1" } },
      ),
    );
    const output = yield* makeOutput;
    const reading = yield* Stream.merge(
      handle.stdout.pipe(Stream.decodeText(), Stream.splitLines),
      handle.stderr.pipe(Stream.decodeText(), Stream.splitLines),
    ).pipe(
      Stream.runForEach((line) => Effect.sync(() => output.record(line))),
      Effect.forkScoped,
    );
    return { handle, closed: Fiber.join(reading), ...output };
  });
  const generatedFiles = Effect.gen(function* () {
    const files = yield* Effect.forEach(
      ["confect/_generated", "convex"],
      (directory) =>
        fs.readDirectory(path.join(root, directory), { recursive: true }).pipe(
          Effect.map((entries) =>
            Array.map(
              Array.filter(entries, (entry) =>
                pipe(entry, Str.endsWith(".ts")),
              ),
              (entry) => path.join(directory, entry),
            ),
          ),
        ),
      { concurrency: 1 },
    );
    const actual = yield* Effect.forEach(
      files.flat(),
      (file) =>
        fs
          .readFileString(path.join(root, file))
          .pipe(Effect.map((contents) => [file, contents] as const)),
      { concurrency: 1 },
    );
    return Rec.fromEntries(actual);
  });
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(ProjectRoot, { get: Effect.succeed(root) }),
      Effect.provideService(ConfectDirectory, {
        get: Effect.succeed(path.join(root, "confect")),
      }),
      Effect.provideService(ConvexDirectory, {
        get: Effect.succeed(path.join(root, "convex")),
      }),
    );
  return { root, write, start, generatedFiles, provide };
});
