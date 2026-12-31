import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";

const launcherEnvironment = {
  npm_execpath: undefined,
  npm_config_user_agent: undefined,
  COREPACK_ENABLE_NETWORK: "0",
};

const run = Effect.fn("LauncherTest.run")(function* (
  command: ChildProcess.Command,
) {
  const child = yield* command;
  return yield* Effect.all(
    {
      exitCode: child.exitCode,
      stdout: child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      stderr: child.stderr.pipe(Stream.decodeText(), Stream.mkString),
    },
    { concurrency: "unbounded" },
  );
});

const linkApplication = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect launcher ",
  });
  const packageDirectory = path.resolve(import.meta.dirname, "../..");
  const manifest = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Json),
  )({
    name: "linked-consumer",
    type: "module",
    dependencies: { "@confect/cli": `link:${packageDirectory}` },
    scripts: {
      generate: "bunx --no-install confect codegen",
      bunx: "pnpm exec confect codegen",
      watch: "bunx --no-install confect dev --target convex",
    },
  });
  yield* fileSystem.writeFileString(path.join(cwd, "package.json"), manifest);
  yield* fileSystem.writeFileString(path.join(cwd, "tsconfig.json"), "{}");
  yield* fileSystem.makeDirectory(path.join(cwd, "confect"));
  yield* fileSystem.makeDirectory(path.join(cwd, "convex"));
  const options = { cwd, extendEnv: true, env: launcherEnvironment };
  const installation = yield* run(
    ChildProcess.make(
      "pnpm install --offline --ignore-scripts --no-frozen-lockfile",
      [],
      {
        ...options,
        shell: true,
      },
    ),
  );
  assert.strictEqual(
    installation.exitCode,
    0,
    installation.stderr + installation.stdout,
  );
  const bunVersion = yield* run(
    ChildProcess.make("bun", ["--version"], options),
  );
  assert.strictEqual(bunVersion.exitCode, 0, bunVersion.stderr);
  yield* fileSystem.writeFileString(
    path.join(cwd, "observe-shebang.mjs"),
    `import * as NodePath from "node:path";
if (process.versions.bun === undefined && NodePath.basename(process.argv[1] ?? "") === "confect.mjs") {
  const manager = process.env.npm_execpath ?? "";
  console.error("Node shebang:", JSON.stringify({
    keys: Object.keys(process.env).filter((key) => /^npm_(execpath|command|lifecycle_event|lifecycle_script)$/i.test(key)),
    manager: NodePath.basename(manager),
    absolute: NodePath.isAbsolute(manager),
    exec: process.env.npm_command === "exec",
    bunx: process.env.npm_lifecycle_event === "bunx",
    confect: process.env.npm_lifecycle_script === "confect"
  }));
}`,
  );
  return {
    options: {
      ...options,
      env: {
        ...launcherEnvironment,
        NODE_OPTIONS: "--import=./observe-shebang.mjs",
      },
    },
    bunRuntime: `Bun ${String.trim(bunVersion.stdout)}`,
    linkedBinary: path.join(cwd, "node_modules/@confect/cli/bin/confect.mjs"),
    fileSystem,
    path,
  };
});

const expectRuntime = (
  result: {
    readonly stdout: string;
    readonly stderr: string;
    readonly exitCode: number;
  },
  expectedRuntime: string,
  expectedExitCode = 0,
) => {
  assert.strictEqual(
    result.exitCode,
    expectedExitCode,
    result.stderr + result.stdout,
  );
  assert.include(
    result.stdout,
    `Confect build runtime: ${expectedRuntime}`,
    result.stderr,
  );
  expect(String.split(result.stdout, "Confect build runtime:")).toHaveLength(2);
  expect(result.stderr).not.toContain("Confect build runtime:");
  expect(result.stderr).not.toContain("Generated files are up-to-date");
  if (expectedExitCode === 0) {
    expect(result.stdout).toContain("Generated files are up-to-date");
  } else {
    expect(result.stdout).not.toContain("Generated files are up-to-date");
    expect(result.stdout).not.toContain("MissingSiblingError");
    expect(result.stderr).toContain("MissingSiblingError");
  }
};

layer(NodeServices.layer)("linked confect executable", (it) => {
  it.effect(
    "respects the host's case sensitivity for package manager fields",
    () =>
      Effect.gen(function* () {
        const { options, linkedBinary, bunRuntime } = yield* linkApplication;
        const result = yield* run(
          ChildProcess.make(process.execPath, [linkedBinary, "codegen"], {
            ...options,
            env: {
              ...options.env,
              npm_command: undefined,
              npm_lifecycle_event: undefined,
              npm_lifecycle_script: undefined,
              NPM_COMMAND: "exec",
              NPM_LIFECYCLE_EVENT: "bunx",
              NPM_LIFECYCLE_SCRIPT: "confect",
            },
          }),
        );
        expectRuntime(
          result,
          process.platform === "win32"
            ? bunRuntime
            : `Node.js ${process.versions.node}`,
        );
      }),
    30_000,
  );
  it.effect(
    "keeps Node-only and pnpm installations on Node even with Bun installed",
    () =>
      Effect.gen(function* () {
        const { options, linkedBinary, path, fileSystem } =
          yield* linkApplication;
        const nodeRuntime = `Node.js ${process.versions.node}`;
        const nodeOnly = yield* run(
          ChildProcess.make(process.execPath, [linkedBinary, "codegen"], {
            ...options,
            env: {
              ...launcherEnvironment,
              Path: undefined,
              PATH: path.dirname(process.execPath),
            },
          }),
        );
        expectRuntime(nodeOnly, nodeRuntime);
        const directNode = yield* run(
          ChildProcess.make(
            process.execPath,
            [linkedBinary, "codegen"],
            options,
          ),
        );
        expectRuntime(directNode, nodeRuntime);
        const throughPnpm = yield* run(
          ChildProcess.make("pnpm exec confect build --target convex", [], {
            ...options,
            shell: true,
          }),
        );
        expectRuntime(throughPnpm, nodeRuntime);
        yield* fileSystem.writeFileString(
          path.join(options.cwd, "confect/bad.spec.ts"),
          "export default {};",
        );
        const failedBuild = yield* run(
          ChildProcess.make(
            process.execPath,
            [linkedBinary, "codegen"],
            options,
          ),
        );
        expectRuntime(failedBuild, nodeRuntime, 1);
      }),
    30_000,
  );
  it.effect.each(["npm", "pnpm"] as const)(
    "distinguishes nested bunx from a script named bunx under %s",
    (manager) =>
      Effect.gen(function* () {
        const { options, bunRuntime, fileSystem, path } =
          yield* linkApplication;
        const script = (name: "generate" | "bunx") =>
          run(
            ChildProcess.make(`${manager} run ${name}`, [], {
              ...options,
              shell: true,
            }),
          );
        const nodeBuild = yield* script("bunx");
        expectRuntime(nodeBuild, `Node.js ${process.versions.node}`);
        const successfulBuild = yield* script("generate");
        expectRuntime(successfulBuild, bunRuntime);
        yield* fileSystem.writeFileString(
          path.join(options.cwd, "confect/bad.spec.ts"),
          "export default {};",
        );
        const failedBuild = yield* script("generate");
        expectRuntime(failedBuild, bunRuntime, 1);
      }),
    30_000,
  );
  if (process.platform === "linux") {
    it.effect(
      "uses the immediate Bun parent when pnpm masks bun run",
      () =>
        Effect.gen(function* () {
          const { options, bunRuntime } = yield* linkApplication;
          const result = yield* run(
            ChildProcess.make(
              "pnpm",
              ["exec", "bun", "run", "confect", "codegen"],
              options,
            ),
          );
          expectRuntime(result, bunRuntime);
        }),
      30_000,
    );
  }
  it.effect(
    "runs explicit Bun and hands the Node shebang back to Bun, including nonzero exits",
    () =>
      Effect.gen(function* () {
        const { options, bunRuntime, fileSystem, path } =
          yield* linkApplication;
        const explicitBun = yield* run(
          ChildProcess.make(
            "bunx",
            ["--bun", "--no-install", "confect", "codegen"],
            options,
          ),
        );
        expectRuntime(explicitBun, bunRuntime);
        const build = ChildProcess.make(
          "bunx",
          ["--no-install", "confect", "build", "--target", "convex"],
          options,
        );
        const successfulBuild = yield* run(build);
        expectRuntime(successfulBuild, bunRuntime);
        yield* fileSystem.writeFileString(
          path.join(options.cwd, "confect/bad.spec.ts"),
          "export default {};",
        );
        const failedBuild = yield* run(build);
        expectRuntime(failedBuild, bunRuntime, 1);
      }),
    30_000,
  );
  if (process.platform !== "win32") {
    it.effect.each([
      {
        signal: "SIGINT",
        command: "bunx",
        args: ["--no-install", "confect", "dev", "--target", "convex"],
      },
      {
        signal: "SIGTERM",
        command: "bunx",
        args: ["--no-install", "confect", "dev", "--target", "convex"],
      },
      { signal: "SIGINT", command: "pnpm", args: ["run", "watch"] },
    ] as const)(
      "preserves $signal sent directly to the Node shebang process under $command",
      ({ signal, command, args }) =>
        Effect.gen(function* () {
          const { options, bunRuntime, fileSystem, path } =
            yield* linkApplication;
          yield* fileSystem.writeFileString(
            path.join(options.cwd, "observe-node.mjs"),
            `import * as NodeFileSystem from "node:fs";
if (process.versions.bun === undefined) NodeFileSystem.writeFileSync("node.pid", String(process.pid));`,
          );
          const watcher = yield* ChildProcess.make(command, args, {
            ...options,
            env: {
              ...launcherEnvironment,
              NODE_OPTIONS: "--import=./observe-node.mjs",
            },
            forceKillAfter: "3 seconds",
          });
          const startup = yield* watcher.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.takeUntil(String.includes("Generated files are up-to-date")),
            Stream.runCollect,
          );
          const output = Array.join(startup, "\n");
          expect(output).toContain("Generated files are up-to-date");
          expect(output).toContain(`Confect build runtime: ${bunRuntime}`);
          const launcherPid = yield* fileSystem
            .readFileString(path.join(options.cwd, "node.pid"))
            .pipe(Effect.flatMap(Schema.decodeEffect(Schema.FiniteFromString)));
          process.kill(launcherPid, signal);
          const exitCode = yield* watcher.exitCode;
          expect(exitCode).toBe(130);
        }),
      30_000,
    );
  }
});
