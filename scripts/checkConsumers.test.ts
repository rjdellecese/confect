import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { Assert, Test } from "effect/testing";
import { cleanEnvironment, inspectGraph } from "./checkConsumers";
import { peerProblemsInBun, runConsumerProbe } from "./fixtures/consumerProbe";

export default Test.root("checkConsumers")(function* () {
  yield* Test.fn(
    "isolates configuration, credentials, and workspace executable aliases",
  )(() => {
    const env = cleanEnvironment(
      "/tmp/consumer",
      "/usr/bin:/repo/node_modules/.bin:/repo/tools:/opt/bin",
      ":",
      "/repo",
    );
    Assert.strictEquals(env.PATH, "/usr/bin:/opt/bin");
    Assert.strictEquals(env.HOME, "/tmp/consumer/home");
    Assert.strictEquals(env.npm_config_userconfig, "/tmp/consumer/empty.npmrc");
    Assert.strictEquals(
      env.npm_config_globalconfig,
      "/tmp/consumer/empty-global.npmrc",
    );
    Assert.isUndefined(env.NODE_PATH);
    Assert.isUndefined(env.NODE_OPTIONS);
    Assert.isUndefined(env.npm_config_legacy_peer_deps);
    Assert.isUndefined(env.npm_config_force);
    Assert.isUndefined(env.NPM_TOKEN);
  });

  yield* Test.suite({ label: "checkConsumers", shared: NodeServices.layer })(
    function* () {
      yield* Test.test(
        "runs an external node_modules package manager without restoring inherited bins or config",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({
          prefix: "confect-manager-test-",
        });
        const repository = path.join(root, "repository");
        const toolBin = path.join(root, "setup-pnpm/node_modules/.bin");
        const workspaceBin = path.join(repository, "node_modules/.bin");
        yield* fs.makeDirectory(toolBin, { recursive: true });
        yield* fs.makeDirectory(workspaceBin, { recursive: true });
        const tool = path.join(toolBin, "pnpm");
        yield* fs.writeFileString(
          tool,
          "#!/bin/sh\nprintf 'isolated-manager'\n",
        );
        yield* fs.chmod(tool, 0o755);
        const inheritedPath = `${toolBin}:${workspaceBin}:/usr/bin:/bin`;
        const spawner = yield* ChildProcessSpawner;
        const executableAt = (searchPath: string) =>
          runConsumerProbe(
            "packageManagerExecutable.ts",
            searchPath,
            repository,
          );
        const executable = yield* executableAt(inheritedPath);
        const env = cleanEnvironment(root, inheritedPath, ":", repository);
        Assert.strictEquals(executable, tool);
        Assert.strictEquals(env.PATH, "/usr/bin:/bin");
        Assert.strictEquals(
          env.npm_config_userconfig,
          path.join(root, "empty.npmrc"),
        );
        Assert.strictEquals(
          env.npm_config_globalconfig,
          path.join(root, "empty-global.npmrc"),
        );
        Assert.isUndefined(env.PNPM_HOME);
        const handle = yield* spawner.spawn(
          ChildProcess.make(executable, ["--version"], {
            cwd: root,
            env,
            extendEnv: false,
          }),
        );
        const stdout = yield* handle.stdout.pipe(
          Stream.decodeText(),
          Stream.mkString,
        );
        Assert.strictEquals(stdout, "isolated-manager");
        const exitCode = yield* handle.exitCode;
        Assert.strictEquals(Number(exitCode), 0);
        yield* fs.writeFileString(
          path.join(workspaceBin, "pnpm"),
          "#!/bin/sh\nexit 0\n",
        );
        yield* fs.chmod(path.join(workspaceBin, "pnpm"), 0o755);
        const rejected = yield* executableAt(`${workspaceBin}:${toolBin}`);
        Assert.strictEquals(rejected, "ConsumerGateFailure");
      });

      yield* Test.test(
        "walks actual package resolution paths, including a nested peer mismatch",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({
          prefix: "confect-graph-test-",
        });
        for (const [location, manifest] of [
          [
            "",
            '{"name":"app","version":"1.0.0","dependencies":{"effect":"4.0.1","host":"1.0.0"}}',
          ],
          ["node_modules/effect", '{"name":"effect","version":"4.0.1"}'],
          [
            "node_modules/host",
            '{"name":"host","version":"1.0.0","dependencies":{"companion":"1.0.0"},"peerDependencies":{"effect":"^4.0.1"}}',
          ],
          [
            "node_modules/host/node_modules/companion",
            '{"name":"companion","version":"1.0.0","peerDependencies":{"effect":"^4.0.3"}}',
          ],
        ] as const) {
          yield* fs.makeDirectory(path.join(directory, location), {
            recursive: true,
          });
          yield* fs.writeFileString(
            path.join(directory, location, "package.json"),
            manifest,
          );
        }
        const graph = yield* inspectGraph(directory);
        Assert.strictEquals(graph.packages.length, 3);
        const problems = yield* peerProblemsInBun({ ...graph, directory });
        Assert.equals(problems, [
          {
            _tag: "InvalidPeer",
            package: "companion",
            dependency: "effect",
            expected: "^4.0.3",
            actual: "4.0.1",
          },
        ]);
      });
    },
  );
});
