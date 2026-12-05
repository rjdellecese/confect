import { Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as Rec from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as CodeStack from "../fixtures/CodeStack.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { renderStackFailure, stackFixture } from "../fixtures/StackFixture.js";
import { env as processEnv } from "node:process";

const canonicalUrls =
  (convexCloudUrl: string, deployKey: string) => (request: Request) =>
    Effect.sync(() => {
      expect(request.method).toBe("GET");
      expect(new URL(request.url).pathname).toBe("/api/v1/get_canonical_urls");
      expect(request.headers.get("Authorization")).toBe(`Convex ${deployKey}`);
      return Response.json({ convexCloudUrl, convexSiteUrl: convexCloudUrl });
    });

const runGuard = Effect.fn(function* (
  spawner: typeof ChildProcessSpawner.Service,
  command: ChildProcess.StandardCommand,
  selected: string,
) {
  const guard = command.args[command.args.indexOf("--cmd") + 1];
  const variable =
    command.args[command.args.indexOf("--cmd-url-env-var-name") + 1];
  if (typeof guard !== "string" || typeof variable !== "string") {
    return yield* Effect.die("Missing pre-push guard");
  }
  return yield* spawner.exitCode(
    ChildProcess.make(guard, {
      cwd: command.options.cwd,
      shell: true,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      env: { ...command.options.env, [variable]: selected },
    }),
  );
});

it.effect(
  "isolates deployment selection in a private temporary file and removes it on CLI failure",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeFileSystem.layer);
      const fileSystem = Context.get(services, FileSystem);
      const deployKey = "prod:happy-rabbit-17|mock-key-private";
      const deploymentUrl = "https://happy-rabbit-17.convex.cloud";
      const deployment = { name: "happy-rabbit-17", url: deploymentUrl };
      const workingDirectory = import.meta.dirname;
      const paths: Array<string> = [];
      const privateWrites: Array<string> = [];
      const fixture = stackFixture({
        fetch: canonicalUrls(deploymentUrl, deployKey),
        fileSystem: Layer.succeed(FileSystem, {
          ...fileSystem,
          writeFileString: (path, data, options) => {
            if (options?.mode === 0o600 && options.flag === "wx") {
              privateWrites.push(path);
            }
            return fileSystem.writeFileString(path, data, options);
          },
        }),
        run: (command) =>
          Effect.gen(function* () {
            expect(command.options.cwd).toBe(workingDirectory);
            expect(command.options.shell).not.toBe(true);
            expect(command.options.stdout).toBe("ignore");
            expect(command.options.stderr).toBe("ignore");
            expect(command.args).not.toContain("--skip-large-indexes-check");
            for (const argument of command.args) {
              expect(typeof argument).toBe("string");
              if (typeof argument === "string") {
                expect(String.includes("mock-key-private")(argument)).toBe(
                  false,
                );
              }
            }
            expect(command.args.at(-2)).toBe("--env-file");
            const path = command.args.at(-1);
            if (typeof path !== "string") {
              return yield* Effect.die("Missing mock CLI env file");
            }
            paths.push(path);
            const stat = yield* fileSystem.stat(path);
            expect(privateWrites).toEqual([path]);
            if (process.platform !== "win32") {
              expect(stat.mode & 0o777).toBe(0o600);
            }
            const file = yield* fileSystem.readFileString(path);
            expect(file).toBe(`CONVEX_DEPLOY_KEY=${deployKey}\n`);
            return 13;
          }),
      });
      const code = Convex.Code("Push", {
        deployment,
        cwd: workingDirectory,
        deployKey: Redacted.make(deployKey),
      }).pipe(Effect.asVoid);
      yield* fixture.plan(code);
      expect(paths).toEqual([]);
      const diagnostic = yield* renderStackFailure(fixture.deploy(code));
      expect(paths).toHaveLength(1);
      expect(diagnostic).toContain("deploy command exited with status 13");
      expect(diagnostic).not.toContain(deployKey);
      const stillExists = yield* fileSystem.exists(paths[0]);
      expect(stillExists).toBe(false);
    }),
);

it.effect(
  "rejects a different region selected by a mock CLI before it pushes",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const name = "sample-731";
      const expected = `https://${name}.eu-west-1.convex.cloud`;
      let actual = `https://${name}.convex.cloud`;
      let pushed = 0;
      const fixture = stackFixture({
        fetch: canonicalUrls(expected, `prod:${name}|mock`),
        run: (command) =>
          Effect.gen(function* () {
            expect(command.options.extendEnv).toBe(false);
            expect(command.options.env?.HOME).toBe(
              command.options.env?.USERPROFILE,
            );
            for (const denied of [
              "CONVEX_DEPLOY_KEY",
              "CONVEX_ACCESS_TOKEN",
              "NODE_OPTIONS",
              "NODE_DEBUG",
              "CONVEX_PROVISION_HOST",
            ]) {
              expect(command.options.env).not.toHaveProperty(denied);
            }
            const status = yield* runGuard(spawner, command, actual);
            if (status === 0) {
              pushed++;
            }
            return status;
          }),
      });
      const stack = Convex.Code("Push", {
        deployment: { name, url: expected },
        cwd: import.meta.dirname,
        deployKey: Redacted.make(`prod:${name}|mock`),
      }).pipe(Effect.asVoid);
      const refused = yield* renderStackFailure(fixture.deploy(stack));
      expect(refused).toContain("deploy command exited with status 1");
      expect(pushed).toBe(0);
      actual = expected;
      yield* fixture.deploy(stack);
      expect(pushed).toBe(1);
    }),
);

it.effect(
  "pushes through the caller's proxy to a deployment whose canonical URL is a custom domain",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const name = "custom-733";
      const deployKey = `prod:${name}|mock`;
      const custom = "https://api.example.com";
      const proxy = "http://proxy.example:3128";
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubEnv("HTTPS_PROXY", proxy)),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      let pushed = 0;
      const fixture = stackFixture({
        fetch: canonicalUrls(custom, deployKey),
        run: (command) =>
          Effect.gen(function* () {
            expect(command.options.env?.HTTPS_PROXY).toBe(proxy);
            const status = yield* runGuard(spawner, command, custom);
            if (status === 0) {
              pushed++;
            }
            return status;
          }),
      });
      yield* fixture.deploy(
        Convex.Code("Push", {
          deployment: { name, url: `https://${name}.convex.cloud` },
          cwd: import.meta.dirname,
          deployKey: Redacted.make(deployKey),
        }).pipe(Effect.asVoid),
      );
      expect(pushed).toBe(1);
    }),
);

it.effect(
  "turns a key wiped during preparation into a typed failure without launching deploy",
  () =>
    Effect.gen(function* () {
      const deployKey = Redacted.make("prod:mock-13|private-value");
      const fixture = stackFixture({
        run: (command) =>
          Effect.sync(() => {
            expect(command.args).not.toContain("deploy");
            Redacted.wipeUnsafe(deployKey);
            return 0;
          }),
      });
      const code = Convex.Code("Push", {
        deployment: { name: "mock-13", url: "https://mock-13.convex.cloud" },
        deployKey,
        prepare: { command: "mock", args: [] },
      }).pipe(Effect.asVoid);
      const message = yield* renderStackFailure(fixture.deploy(code));
      expect(message).toContain("InvalidTarget");
      expect(message).not.toContain("private-value");
    }),
);

it.effect(
  "rejects a mismatched deploy key before running even the prepare command",
  () =>
    Effect.gen(function* () {
      const rawKey = "dev:unexpected-17|must-not-leak";
      let runs = 0;
      const fixture = stackFixture({ run: () => Effect.sync(() => ++runs) });
      const code = Convex.Code("Push", {
        deployment: {
          name: "expected-17",
          url: "https://expected-17.convex.cloud",
        },
        deployKey: Redacted.make(rawKey),
        prepare: { command: "prepare", args: ["--flag"] },
      });
      const diagnostic = yield* renderStackFailure(fixture.deploy(code));
      expect(diagnostic).toContain("InvalidTarget");
      expect(diagnostic).not.toContain(rawKey);
      expect(runs).toBe(0);
    }),
);

const phases =
  (log: Array<string>) => (command: ChildProcess.StandardCommand) =>
    Effect.sync(() => {
      log.push(command.args.includes("deploy") ? "deploy" : "prepare");
      return 0;
    });

it.effect(
  "prepares and pushes on every deploy of unchanged props and leaves Convex alone on destroy",
  () =>
    Effect.gen(function* () {
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: phases(log),
      });
      const code = Convex.Code("Push", {
        deployment,
        deployKey,
        cwd: import.meta.dirname,
        prepare: { command: "generate", args: [] },
      }).pipe(Effect.asVoid);
      yield* fixture.deploy(code);
      yield* fixture.deploy(code);
      expect(log).toEqual(["prepare", "deploy", "prepare", "deploy"]);
      yield* fixture.deploy(Effect.void);
      expect(log).toHaveLength(4);
      expect(fake.calls).toEqual(["getCanonicalUrls", "getCanonicalUrls"]);
    }),
);

it.effect(
  "rejects provisioning, unscoped, or smuggling deploy keys before running any command",
  () =>
    Effect.gen(function* () {
      const { fake, deployment } = CodeStack.hostedTarget();
      let runs = 0;
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: () => Effect.sync(() => ++runs),
      });
      for (const rawKey of [
        "prod:other-17|private-material",
        "preview:team:project|private-material",
        "project:example|private-material",
        "private-material",
        `prod:${deployment.name}|private-material\nCONVEX_DEPLOYMENT=prod:other-17`,
      ]) {
        const diagnostic = yield* renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              deployment,
              deployKey: Redacted.make(rawKey),
              cwd: import.meta.dirname,
              prepare: { command: "generate", args: [] },
            }).pipe(Effect.asVoid),
          ),
        );
        expect(diagnostic).toContain("InvalidTarget");
        expect(diagnostic).not.toContain("private-material");
      }
      expect(runs).toBe(0);
      expect(fake.calls).toEqual([]);
    }),
);

it.effect(
  "rejects a URL that is not the deployment's Convex cloud origin and pushes to a regional one with a custom key",
  () =>
    Effect.gen(function* () {
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: phases(log),
      });
      const push = (
        deploymentUrl: string,
        pushDeployKey: Redacted.Redacted<string>,
      ) =>
        Convex.Code("Push", {
          deployment: { name: deployment.name, url: deploymentUrl },
          deployKey: pushDeployKey,
          cwd: import.meta.dirname,
        }).pipe(Effect.map((code) => code.url));
      for (const rejectedUrl of [
        "http://localhost:3210",
        "https://other-17.convex.cloud",
        `${deployment.url}.evil.test`,
        `${deployment.url}/path`,
      ]) {
        const diagnostic = yield* renderStackFailure(
          fixture.deploy(push(rejectedUrl, deployKey)),
        );
        expect(diagnostic).toContain("InvalidTarget");
      }
      expect(log).toEqual([]);
      expect(fake.calls).toEqual([]);
      const regional = `https://${deployment.name}.eu-west-1.convex.cloud`;
      fake.on("getCanonicalUrls", (_proceed, deploymentUrl) =>
        Effect.succeed({
          convexCloudUrl: deploymentUrl,
          convexSiteUrl: deploymentUrl,
        }),
      );
      const pushed = yield* fixture.deploy(
        push(regional, Redacted.make(`custom:${deployment.name}|private`)),
      );
      expect(pushed).toBe(regional);
      expect(log).toEqual(["deploy"]);
    }),
);

it.effect(
  "does not push until Convex confirms the deployment's canonical URL",
  () =>
    Effect.gen(function* () {
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: phases(log),
      });
      const code = Convex.Code("Push", {
        deployment,
        deployKey,
        cwd: import.meta.dirname,
      }).pipe(Effect.asVoid);
      fake.on("getCanonicalUrls", () => Effect.fail(ConvexFake.httpError(503)));
      const unavailable = yield* renderStackFailure(fixture.deploy(code));
      expect(unavailable).toContain("ServiceUnavailable");
      expect(log).toEqual([]);
      fake.on("getCanonicalUrls", undefined);
      yield* fixture.deploy(code);
      expect(log).toEqual(["deploy"]);
    }),
);

it.effect(
  "outputs the canonical URLs Convex reported before the push, including a custom-domain override, and keeps url on the Convex cloud origin",
  () =>
    Effect.gen(function* () {
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const fixture = stackFixture({
        fetch: fake.fetch,
        run: () => Effect.succeed(0),
      });
      const code = Convex.Code("Push", {
        deployment,
        deployKey,
        cwd: import.meta.dirname,
      }).pipe(
        Effect.map((pushed) => [
          pushed.url,
          pushed.convexCloudUrl,
          pushed.convexSiteUrl,
        ]),
      );
      const defaults = yield* fixture.deploy(code);
      expect(defaults).toEqual([
        deployment.url,
        deployment.url,
        `https://${deployment.name}.convex.site`,
      ]);
      fake.on("getCanonicalUrls", (proceed) =>
        proceed.pipe(
          Effect.as({
            convexCloudUrl: "https://api.example.com",
            convexSiteUrl: "https://hooks.example.com",
          }),
        ),
      );
      const overridden = yield* fixture.deploy(code);
      expect(overridden).toEqual([
        deployment.url,
        "https://api.example.com",
        "https://hooks.example.com",
      ]);
    }),
);

it.effect(
  "forwards the Windows process prerequisites whatever their casing",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      for (const name of ["PATH", "Path", "SYSTEMROOT", "SystemRoot"]) {
        vi.stubEnv(name, processEnv[name]);
      }
      for (const [path, root] of [
        ["PATH", "SYSTEMROOT"],
        ["Path", "SystemRoot"],
      ] as const) {
        for (const name of ["PATH", "Path", "SYSTEMROOT", "SystemRoot"]) {
          vi.stubEnv(name, undefined);
        }
        vi.stubEnv(path, "windows-node-directory");
        vi.stubEnv(root, "windows-system-root");
        const { fake, deployment, deployKey } = CodeStack.hostedTarget();
        const commandEnvironments: Array<ChildProcess.CommandOptions["env"]> =
          [];
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
          run: (command) =>
            Effect.sync(() => {
              commandEnvironments.push(command.options.env);
              return 0;
            }),
        });
        yield* fixture.deploy(
          Convex.Code("Push", {
            deployment,
            deployKey,
            cwd: import.meta.dirname,
            prepare: { command: "generate", args: [] },
          }).pipe(Effect.asVoid),
        );
        expect(commandEnvironments).toHaveLength(2);
        for (const commandEnvironment of commandEnvironments) {
          expect(commandEnvironment?.PATH).toMatch(/windows-node-directory$/u);
          expect(commandEnvironment?.SYSTEMROOT).toBe("windows-system-root");
        }
      }
    }),
);

it.effect(
  "runs real commands without keeping their output and reports only the phase and status",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: (command) => spawner.exitCode(command),
      });
      const prepared = (command: string, ...commandArguments: Array<string>) =>
        renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              deployment,
              deployKey,
              cwd: import.meta.dirname,
              prepare: { command, args: commandArguments },
            }).pipe(Effect.asVoid),
          ),
        );
      const exited = yield* prepared(
        process.execPath,
        "-e",
        "process.stdout.write('private-output'); process.stderr.write('private-output'); process.exit(6)",
      );
      expect(exited).toContain("The prepare command exited with status 6.");
      expect(exited).not.toContain("private-output");
      const terminated = yield* prepared(
        process.execPath,
        "-e",
        "process.kill(process.pid, 'SIGTERM')",
      );
      expect(terminated).toContain("CommandFailure");
      expect(terminated).toContain("prepare");
      const missing = yield* prepared(
        `${import.meta.dirname}/missing-private-binary`,
      );
      expect(missing).toContain("Could not run the prepare command.");
      expect(missing).not.toContain("missing-private-binary");
      expect(fake.calls).toEqual([]);
    }),
);

it.effect(
  "runs the workspace's installed CLIs with a private home and without the caller's credentials",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const fileSystem = Context.get(services, FileSystem);
      const path = Context.get(services, Path);
      const { cwd: workingDirectory, scripts } = yield* CodeStack.workspace;
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      for (const name of [
        "CONVEX_DEPLOY_KEY",
        "CONVEX_ACCESS_TOKEN",
        "CONVEX_DEPLOYMENT",
        "NODE_OPTIONS",
      ]) {
        vi.stubEnv(name, "caller-private-value");
      }
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      const runs: Array<ChildProcess.StandardCommand> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: (command) =>
          Effect.sync(() => {
            runs.push(command);
            return 0;
          }),
      });
      yield* fixture.deploy(
        Convex.Code("Push", {
          deployment,
          deployKey,
          cwd: workingDirectory,
          prepare: { command: "confect", args: ["codegen"] },
        }).pipe(Effect.asVoid),
      );
      const [codegen, push] = runs;
      expect(runs).toHaveLength(2);
      expect(codegen.command).toBe(process.execPath);
      expect(codegen.args).toEqual([scripts.confect, "codegen"]);
      expect(push.command).toBe(process.execPath);
      expect(push.args.slice(0, 2)).toEqual([scripts.convex, "deploy"]);
      const envFile = push.args.at(-1);
      if (typeof envFile !== "string") {
        return yield* Effect.die("Missing mock CLI env file");
      }
      for (const command of runs) {
        expect(command.options.cwd).toBe(workingDirectory);
        expect(command.options.extendEnv).toBe(false);
        for (const name of ["HOME", "USERPROFILE"]) {
          const home = command.options.env?.[name];
          expect(typeof home === "string" ? path.normalize(home) : home).toBe(
            path.dirname(envFile),
          );
        }
        for (const values of [
          command.args,
          Rec.values(command.options.env ?? {}),
        ]) {
          for (const secret of [
            "caller-private-value",
            Redacted.value(deployKey),
          ]) {
            expect(values).not.toContainEqual(expect.stringContaining(secret));
          }
        }
      }
      const leftover = yield* fileSystem.exists(envFile);
      expect(leftover).toBe(false);
    }),
);

it.effect("removes the private key file when the push is interrupted", () =>
  Effect.gen(function* () {
    const services = yield* Layer.build(NodeFileSystem.layer);
    const fileSystem = Context.get(services, FileSystem);
    const { fake, deployment, deployKey } = CodeStack.hostedTarget();
    const started = yield* Deferred.make<string>();
    const fixture = stackFixture({
      fetch: fake.fetch,
      config: fake.config,
      run: (command) =>
        Effect.gen(function* () {
          const envFile = command.args.at(-1);
          if (typeof envFile === "string") {
            yield* Deferred.succeed(started, envFile);
          }
          return yield* Effect.never;
        }),
    });
    const push = yield* fixture
      .deploy(
        Convex.Code("Push", {
          deployment,
          deployKey,
          cwd: import.meta.dirname,
        }).pipe(Effect.asVoid),
      )
      .pipe(Effect.forkChild);
    const envFile = yield* Deferred.await(started);
    const during = yield* fileSystem.exists(envFile);
    expect(during).toBe(true);
    yield* Fiber.interrupt(push);
    const after = yield* fileSystem.exists(envFile);
    expect(after).toBe(false);
  }),
);

it.effect(
  "fails without spawning anything when the workspace has no installed Convex CLI",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeFileSystem.layer);
      const fileSystem = Context.get(services, FileSystem);
      const workingDirectory = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "confect-empty-",
      });
      const { fake, deployment, deployKey } = CodeStack.hostedTarget();
      let runs = 0;
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: () => Effect.sync(() => ++runs),
      });
      const diagnostic = yield* renderStackFailure(
        fixture.deploy(
          Convex.Code("Push", {
            deployment,
            deployKey,
            cwd: workingDirectory,
          }).pipe(Effect.asVoid),
        ),
      );
      expect(diagnostic).toContain("Could not run the deploy command.");
      expect(runs).toBe(0);
    }),
);
