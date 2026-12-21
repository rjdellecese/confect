import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";

const runCommand = Effect.asVoid(Effect.promise(() => import("./Command.js")));
const waitForBun = () => undefined;

const runInSharedConsole = Effect.fn("Launcher.runInSharedConsole")(function* (
  bunExecutable: string,
  bunArguments: ReadonlyArray<string>,
) {
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("SIGINT", waitForBun)),
    () => Effect.sync(() => process.off("SIGINT", waitForBun)),
  );
  const bunProcess = yield* ChildProcess.make(bunExecutable, bunArguments, {
    detached: false,
    extendEnv: true,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return yield* bunProcess.exitStatus;
}, Effect.scoped);

const launch = Effect.gen(function* () {
  if (process.versions.bun !== undefined) {
    return yield* runCommand;
  }
  const packageManager = yield* Config.String("npm_execpath").pipe(
    Config.withDefault(""),
  );
  const path = yield* Path.Path;
  if (
    !path.isAbsolute(packageManager) ||
    !/^bun(?:\.exe)?$/iu.test(path.basename(packageManager))
  ) {
    return yield* runCommand;
  }
  const bunArguments = [
    "--no-env-file",
    "--no-install",
    ...Array.drop(process.argv, 1),
  ];
  if (process.platform !== "win32" && process.execve !== undefined) {
    const fileSystem = yield* FileSystem.FileSystem;
    const executable = yield* fileSystem.stat(packageManager);
    if (executable.type === "File" && (executable.mode & 0o111) !== 0) {
      return process.execve(packageManager, [packageManager, ...bunArguments]);
    }
  }
  const exitStatus = yield* runInSharedConsole(packageManager, bunArguments);
  return Match.valueTags(exitStatus, {
    Exited: ({ code }) => process.exit(code),
    Signaled: ({ signal }) => process.kill(process.pid, signal),
  });
});

await Effect.runPromise(launch.pipe(Effect.provide(NodeServices.layer)));
