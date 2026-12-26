import * as NodeAssert from "node:assert/strict";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import * as DisposableBackend from "./DisposableBackend.ts";

export const run = Effect.fn("ConfectCli.run")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
  adminKey?: Redacted.Redacted<string>,
) {
  const path = yield* Path;
  const cli = path.resolve(
    import.meta.dirname,
    "../../../packages/cli/bin/confect.mjs",
  );
  const home = yield* Effect.flatMap(FileSystem, (fileSystem) =>
    fileSystem.makeTempDirectoryScoped(),
  );
  const options = DisposableBackend.isolatedProcessOptions(home, path);
  const child = yield* ChildProcess.make(
    process.execPath,
    [
      ...(process.versions.bun === undefined
        ? []
        : ["--no-env-file", "--no-install"]),
      cli,
      ...args,
    ],
    {
      ...options,
      cwd,
      extendEnv: false,
      env:
        adminKey === undefined
          ? options.env
          : {
              ...options.env,
              CONFECT_DEPLOY_URL: DisposableBackend.url,
              CONFECT_DEPLOY_KEY: adminKey,
            },
    },
  );
  const output = yield* child.all.pipe(Stream.decodeText(), Stream.mkString);
  if (adminKey !== undefined) {
    NodeAssert.ok(!String.includes(output, Redacted.value(adminKey)));
  }
  NodeAssert.ok(!String.includes(output, "sourceMap"));
  const status = yield* child.exitCode;
  return { status, output };
}, Effect.scoped);
