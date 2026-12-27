import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";

const runCommand = Effect.asVoid(Effect.promise(() => import("./Command.js")));
const deferInterruptToBun = () => undefined;

const runInSharedConsole = Effect.fn("Launcher.runInSharedConsole")(function* (
  bunExecutable: string,
  bunArguments: ReadonlyArray<string>,
) {
  yield* Effect.acquireRelease(
    Effect.sync(() => process.on("SIGINT", deferInterruptToBun)),
    () => Effect.sync(() => process.off("SIGINT", deferInterruptToBun)),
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

const bunFromExecutable = (path: Path.Path, executable: string) => {
  if (!path.isAbsolute(executable)) {
    return undefined;
  }
  return Match.value(String.toLowerCase(path.basename(executable))).pipe(
    Match.whenOr("bun", "bun.exe", () => executable),
    Match.when("bunx", () => path.join(path.dirname(executable), "bun")),
    Match.when("bunx.exe", () =>
      path.join(path.dirname(executable), "bun.exe"),
    ),
    Match.orElse(() => undefined),
  );
};

const managerField = (name: string) =>
  Config.String(name).pipe(Config.withDefault(""));

const bunLaunch = Effect.gen(function* () {
  const path = yield* Path.Path;
  const packageManager = yield* managerField("npm_execpath");
  const bunExecutable = bunFromExecutable(path, packageManager);
  if (bunExecutable !== undefined) {
    return { executable: bunExecutable, prefix: [] };
  }
  const command = yield* managerField("npm_command");
  if (command === "exec") {
    const event = yield* managerField("npm_lifecycle_event");
    const script = yield* managerField("npm_lifecycle_script");
    if (
      event === "bunx" &&
      (script === "confect" || script === "@confect/cli")
    ) {
      return process.platform === "win32"
        ? { executable: "bun.exe", prefix: [] }
        : { executable: "/usr/bin/env", prefix: ["bun"] };
    }
  }
  if (command === "run-script" && process.platform === "linux") {
    const fileSystem = yield* FileSystem.FileSystem;
    const parent = yield* fileSystem
      .readLink(`/proc/${process.ppid}/exe`)
      .pipe(Effect.orElseSucceed(() => ""));
    const parentBun = bunFromExecutable(path, parent);
    if (parentBun !== undefined) {
      return { executable: parentBun, prefix: [] };
    }
  }
  return undefined;
});

const launch = Effect.gen(function* () {
  if (process.versions.bun !== undefined) {
    return yield* runCommand;
  }
  const invocation = yield* bunLaunch.pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromEnvRecord(process.env),
    ),
  );
  if (invocation === undefined) {
    return yield* runCommand;
  }
  const { executable: bunExecutable, prefix } = invocation;
  const bunArguments = [
    ...prefix,
    "--no-env-file",
    "--no-install",
    ...Array.drop(process.argv, 1),
  ];
  if (process.platform !== "win32" && process.execve !== undefined) {
    const fileSystem = yield* FileSystem.FileSystem;
    const executable = yield* fileSystem.stat(bunExecutable);
    if (executable.type === "File" && (executable.mode & 0o111) !== 0) {
      return process.execve(bunExecutable, [bunExecutable, ...bunArguments]);
    }
  }
  const exitStatus = yield* runInSharedConsole(bunExecutable, bunArguments);
  return Match.valueTags(exitStatus, {
    Exited: ({ code }) => process.exit(code),
    Signaled: ({ signal }) => process.kill(process.pid, signal),
  });
});

await Effect.runPromise(launch.pipe(Effect.provide(NodeServices.layer)));
