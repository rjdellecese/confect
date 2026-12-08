import * as Convex from "@confect/alchemy/Convex";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import { env as processEnv } from "node:process";
import * as CodeStack from "../fixtures/CodeStack.js";
import * as Network from "../fixtures/Network.js";
import {
  recordOutputNotes,
  renderStackFailure,
} from "../fixtures/StackFixture.js";
import * as LocalStack from "./LocalStack.js";

const nodeServices = Layer.build(NodeServices.layer);

const pushed = (sandbox: LocalStack.Sandbox, cwd = sandbox.fixturesDirectory) =>
  Convex.Code("Push", { ...sandbox.target, cwd }).pipe(Effect.asVoid);

layer(LocalStack.layer, { excludeTestServices: true })(
  "Convex.Code on a self-hosted backend",
  (it) => {
    it.effect(
      "prepares, type-checks, and pushes on every deploy of unchanged props and leaves Convex alone on destroy",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const log: Array<string> = [];
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const code = Convex.Code("Push", {
            ...sandbox.target,
            cwd: sandbox.fixturesDirectory,
            prepare: { command: "confect", args: ["codegen"] },
          }).pipe(Effect.asVoid);
          yield* fixture.deploy(code);
          yield* fixture.deploy(code);
          expect(log).toEqual([
            "prepare",
            "typecheck",
            "deploy",
            "prepare",
            "typecheck",
            "deploy",
          ]);
          yield* fixture.deploy(Effect.void);
          expect(log).toHaveLength(6);
          expect(sandbox.network.calls).toEqual([
            "getCanonicalUrls",
            "getCanonicalUrls",
          ]);
        }),
    );

    it.effect(
      "streams the CLIs' output to the deploy's progress without the admin key, and with memo skips an unchanged push until a declared input changes",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* nodeServices;
          const fileSystem = Context.get(services, FileSystem);
          const path = Context.get(services, Path);
          const outsideDirectory = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "confect-memo-",
          });
          const outsideInput = path.join(outsideDirectory, "shared.ts");
          yield* fileSystem.writeFileString(
            outsideInput,
            "export const version = 1;\n",
          );
          const log: Array<string> = [];
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const memoizedPush = (issuer: string, notes: Array<string> = []) =>
            fixture
              .deploy(
                Convex.Code("Push", {
                  ...sandbox.target,
                  cwd: sandbox.fixturesDirectory,
                  prepare: { command: "confect", args: ["codegen"] },
                  timeout: "5 minutes",
                  memo: {
                    include: ["**/*", outsideInput],
                    lockfile: true,
                    environment: { ISSUER: Redacted.make(issuer) },
                  },
                }).pipe(Effect.asVoid),
              )
              .pipe(recordOutputNotes(notes));
          const notes: Array<string> = [];
          yield* memoizedPush("issuer-one", notes);
          expect(log).toEqual(["prepare", "typecheck", "deploy"]);
          expect(
            Array.some(notes, String.includes("Deployed Convex functions")),
          ).toBe(true);
          expect(
            Array.some(
              notes,
              String.includes(Redacted.value(sandbox.adminKey)),
            ),
          ).toBe(false);
          const skippedNotes: Array<string> = [];
          yield* memoizedPush("issuer-one", skippedNotes);
          expect(log).toHaveLength(3);
          expect(skippedNotes).toEqual([]);
          yield* fileSystem.writeFileString(
            outsideInput,
            "export const version = 2;\n",
          );
          yield* memoizedPush("issuer-one");
          expect(log).toHaveLength(6);
          yield* memoizedPush("issuer-two");
          expect(log).toHaveLength(9);
          yield* memoizedPush("issuer-two");
          expect(log).toHaveLength(9);
          expect(sandbox.network.calls).toEqual([
            "getCanonicalUrls",
            "getCanonicalUrls",
            "getCanonicalUrls",
          ]);
        }),
    );

    it.effect(
      "reports the end of a failed CLI's output with the phase and status, and does not push",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const log: Array<string> = [];
          const diagnostic = yield* renderStackFailure(
            sandbox.stackFixture({ spawn: sandbox.runCommands(log) }).deploy(
              Convex.Code("Push", {
                ...sandbox.target,
                cwd: sandbox.fixturesDirectory,
                prepare: { command: "confect", args: ["no-such-subcommand"] },
              }).pipe(Effect.asVoid),
            ),
          );
          expect(log).toEqual(["prepare"]);
          expect(diagnostic).toContain(
            "The prepare command exited with status 1.",
          );
          expect(diagnostic).toContain(
            'Unknown subcommand "no-such-subcommand"',
          );
          expect(diagnostic).not.toContain(Redacted.value(sandbox.adminKey));
          expect(sandbox.network.calls).toEqual([]);
        }),
    );

    it.effect(
      "pushes to the self-hosted URL even from a workspace whose own env file selects another deployment",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* nodeServices;
          const path = Context.get(services, Path);
          const fileSystem = Context.get(services, FileSystem);
          const home = yield* fileSystem.makeTempDirectoryScoped();
          const selectionFromWorkspace = yield* Context.get(
            services,
            ChildProcessSpawner,
          ).string(
            ChildProcess.make(
              process.execPath,
              [
                path.join(
                  sandbox.fixturesDirectory,
                  "node_modules/convex/bin/main.js",
                ),
                "deploy",
              ],
              {
                cwd: sandbox.fixturesDirectory,
                extendEnv: false,
                env: {
                  PATH: path.dirname(process.execPath),
                  HOME: home,
                  CI: "1",
                  CONVEX_SELF_HOSTED_URL: sandbox.url,
                  CONVEX_SELF_HOSTED_ADMIN_KEY: Redacted.value(
                    sandbox.adminKey,
                  ),
                },
              },
            ),
            { includeStderr: true },
          );
          expect(selectionFromWorkspace).toContain(
            "CONVEX_DEPLOYMENT must not be set",
          );
          const log: Array<string> = [];
          yield* sandbox
            .stackFixture({ spawn: sandbox.runCommands(log) })
            .deploy(pushed(sandbox));
          expect(log).toEqual(["typecheck", "deploy"]);
        }),
    );

    it.effect(
      "does not push until Convex confirms the deployment's canonical URL",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const log: Array<string> = [];
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          sandbox.network.on("getCanonicalUrls", Network.respond(503));
          const unavailable = yield* renderStackFailure(
            fixture.deploy(pushed(sandbox)),
          );
          expect(unavailable).toContain("ServiceUnavailable");
          expect(log).toEqual(["typecheck"]);
          sandbox.network.on("getCanonicalUrls", undefined);
          yield* fixture.deploy(pushed(sandbox));
          expect(log).toEqual(["typecheck", "typecheck", "deploy"]);
        }),
    );

    it.effect(
      "outputs the canonical URLs Convex reported before the push, including a custom-domain override, keeps url on the self-hosted URL, and has no name",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* Effect.addFinalizer(() =>
            Effect.forEach(
              ["convexCloud", "convexSite"] as const,
              (requestDestination) =>
                sandbox.deploymentClient.updateCanonicalUrl({
                  requestDestination,
                }),
              { concurrency: 1, discard: true },
            ).pipe(Effect.orDie),
          );
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands([]),
          });
          const selfHostedUrl = String.replace(
            "127.0.0.1",
            "localhost",
          )(sandbox.url);
          const code = Convex.Code("Push", {
            selfHostedUrl: `${selfHostedUrl}/`,
            adminKey: sandbox.adminKey,
            cwd: sandbox.fixturesDirectory,
          }).pipe(
            Effect.map((pushedCode) => [
              pushedCode.name,
              pushedCode.url,
              pushedCode.convexCloudUrl,
              pushedCode.convexSiteUrl,
            ]),
          );
          const defaults = yield* fixture.deploy(code);
          expect(defaults).toEqual([
            undefined,
            selfHostedUrl,
            sandbox.url,
            sandbox.siteUrl,
          ]);
          yield* sandbox.deploymentClient.updateCanonicalUrl({
            requestDestination: "convexCloud",
            url: "https://api.example.com",
          });
          yield* sandbox.deploymentClient.updateCanonicalUrl({
            requestDestination: "convexSite",
            url: "https://hooks.example.com",
          });
          const overridden = yield* fixture.deploy(code);
          expect(overridden).toEqual([
            undefined,
            selfHostedUrl,
            "https://api.example.com",
            "https://hooks.example.com",
          ]);
        }),
    );

    it.effect(
      "writes a variable before pushing code that depends on it, without writing unrelated names or rewriting an unchanged value",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* sandbox.setVariables({ OTHER: "not owned" });
          const log: Array<string> = [];
          sandbox.recordVariableWrites(log);
          const fixture = sandbox.stackFixture({
            spawn: sandbox.runCommands(log),
          });
          const declared = Effect.gen(function* () {
            const variable = yield* Convex.EnvironmentVariable("Managed", {
              ...sandbox.target,
              name: sandbox.variableName("MANAGED"),
              value: "desired",
            });
            yield* Convex.Code("Push", {
              selfHostedUrl: variable.url,
              adminKey: sandbox.adminKey,
              cwd: sandbox.fixturesDirectory,
            });
          });
          yield* fixture.deploy(declared);
          yield* sandbox.setVariables({ MANAGED: "managed drift" });
          yield* fixture.deploy(declared);
          expect(log).toEqual([
            "write MANAGED",
            "typecheck",
            "deploy",
            "typecheck",
            "deploy",
          ]);
          yield* sandbox.expectVariables({
            MANAGED: "managed drift",
            OTHER: "not owned",
          });
        }),
    );

    it.effect(
      "isolates the backend's URL and admin key in a private temporary file and removes it when the CLI fails",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* nodeServices;
          const fileSystem = Context.get(services, FileSystem);
          const envFiles: Array<string> = [];
          const privateWrites: Array<string> = [];
          const fixture = sandbox.stackFixture({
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
                expect(command.options.cwd).toBe(sandbox.fixturesDirectory);
                expect(command.options.shell).not.toBe(true);
                expect(command.options.stdin).toBe("ignore");
                expect(command.options.stdout).toBe("pipe");
                expect(command.options.stderr).toBe("pipe");
                expect(command.args.slice(1, -1)).toEqual([
                  "deploy",
                  "--typecheck=disable",
                  "--env-file",
                ]);
                const envFile = command.args.at(-1);
                if (typeof envFile !== "string") {
                  return yield* Effect.die("Missing CLI env file");
                }
                envFiles.push(envFile);
                expect(privateWrites).toEqual([envFile]);
                const stat = yield* fileSystem.stat(envFile);
                if (process.platform !== "win32") {
                  expect(stat.mode & 0o777).toBe(0o600);
                }
                const contents = yield* fileSystem.readFileString(envFile);
                expect(
                  contents ===
                    `CONVEX_SELF_HOSTED_URL=${sandbox.url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${Redacted.value(sandbox.adminKey)}\n`,
                ).toBe(true);
                return 13;
              }),
          });
          const code = Convex.Code("Push", {
            selfHostedUrl: `${sandbox.url}/`,
            adminKey: sandbox.adminKey,
            cwd: sandbox.fixturesDirectory,
            typeCheck: "disable",
          }).pipe(Effect.asVoid);
          yield* fixture.plan(code);
          expect(envFiles).toEqual([]);
          const diagnostic = yield* renderStackFailure(fixture.deploy(code));
          expect(envFiles).toHaveLength(1);
          expect(diagnostic).toContain("deploy command exited with status 13");
          expect(diagnostic).not.toContain(Redacted.value(sandbox.adminKey));
          const stillExists = yield* fileSystem.exists(envFiles[0]);
          expect(stillExists).toBe(false);
        }),
    );

    it.effect("forwards the caller's proxy settings to the CLI", () =>
      Effect.gen(function* () {
        const sandbox = yield* LocalStack.sandbox;
        const proxySettings = {
          HTTPS_PROXY: "http://proxy.example:3128",
          HTTP_PROXY: "http://proxy.example:3128",
          NO_PROXY: "internal.example",
          NODE_EXTRA_CA_CERTS: "/etc/ssl/proxy.pem",
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            for (const [name, value] of Record.toEntries(proxySettings)) {
              vi.stubEnv(name, value);
            }
          }),
          () => Effect.sync(() => vi.unstubAllEnvs()),
        );
        const commandEnvironments: Array<ChildProcess.CommandOptions["env"]> =
          [];
        yield* sandbox
          .stackFixture({
            run: (command) =>
              Effect.sync(() => {
                commandEnvironments.push(command.options.env);
                return 0;
              }),
          })
          .deploy(pushed(sandbox));
        expect(commandEnvironments).toHaveLength(2);
        for (const commandEnvironment of commandEnvironments) {
          expect(commandEnvironment).toMatchObject(proxySettings);
        }
      }),
    );

    it.effect(
      "forwards the Windows process prerequisites whatever their casing",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => vi.unstubAllEnvs()),
          );
          for (const name of ["PATH", "Path", "SYSTEMROOT", "SystemRoot"]) {
            vi.stubEnv(name, processEnv[name]);
          }
          for (const [pathName, rootName] of [
            ["PATH", "SYSTEMROOT"],
            ["Path", "SystemRoot"],
          ] as const) {
            for (const name of ["PATH", "Path", "SYSTEMROOT", "SystemRoot"]) {
              vi.stubEnv(name, undefined);
            }
            vi.stubEnv(pathName, "windows-node-directory");
            vi.stubEnv(rootName, "windows-system-root");
            const commandEnvironments: Array<
              ChildProcess.CommandOptions["env"]
            > = [];
            yield* sandbox
              .stackFixture({
                run: (command) =>
                  Effect.sync(() => {
                    commandEnvironments.push(command.options.env);
                    return 0;
                  }),
              })
              .deploy(
                Convex.Code("Push", {
                  ...sandbox.target,
                  cwd: sandbox.fixturesDirectory,
                  prepare: { command: "generate", args: [] },
                }).pipe(Effect.asVoid),
              );
            expect(commandEnvironments).toHaveLength(3);
            for (const commandEnvironment of commandEnvironments) {
              expect(commandEnvironment?.PATH).toMatch(
                /windows-node-directory$/u,
              );
              expect(commandEnvironment?.SYSTEMROOT).toBe(
                "windows-system-root",
              );
            }
          }
        }),
    );

    it.effect(
      "runs the workspace's installed CLIs with a private home and without the caller's credentials",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* nodeServices;
          const fileSystem = Context.get(services, FileSystem);
          const path = Context.get(services, Path);
          const { cwd: workingDirectory, scripts } = yield* CodeStack.workspace;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => vi.unstubAllEnvs()),
          );
          for (const name of [
            "CONVEX_DEPLOY_KEY",
            "CONVEX_ACCESS_TOKEN",
            "CONVEX_DEPLOYMENT",
            "CONVEX_SELF_HOSTED_URL",
            "CONVEX_SELF_HOSTED_ADMIN_KEY",
            "NODE_OPTIONS",
          ]) {
            vi.stubEnv(name, "caller-private-value");
          }
          const runs: Array<ChildProcess.StandardCommand> = [];
          yield* sandbox
            .stackFixture({
              run: (command) =>
                Effect.sync(() => {
                  runs.push(command);
                  return 0;
                }),
            })
            .deploy(
              Convex.Code("Push", {
                ...sandbox.target,
                cwd: workingDirectory,
                prepare: { command: "confect", args: ["codegen"] },
              }).pipe(Effect.asVoid),
            );
          const [codegen, check, push] = runs;
          expect(runs).toHaveLength(3);
          expect(codegen.command).toBe(process.execPath);
          expect(codegen.args).toEqual([scripts.confect, "codegen"]);
          expect(check.command).toBe(process.execPath);
          expect(check.args).toEqual([scripts.convex, "typecheck"]);
          expect(push.command).toBe(process.execPath);
          expect(push.args.slice(0, 2)).toEqual([scripts.convex, "deploy"]);
          const envFile = push.args.at(-1);
          if (typeof envFile !== "string") {
            return yield* Effect.die("Missing CLI env file");
          }
          for (const command of runs) {
            expect(command.options.cwd).toBe(workingDirectory);
            expect(command.options.extendEnv).toBe(false);
            for (const name of ["HOME", "USERPROFILE"]) {
              const home = command.options.env?.[name];
              expect(
                typeof home === "string" ? path.normalize(home) : home,
              ).toBe(path.dirname(envFile));
            }
            for (const name of [
              "CONVEX_DEPLOY_KEY",
              "CONVEX_ACCESS_TOKEN",
              "CONVEX_DEPLOYMENT",
              "CONVEX_SELF_HOSTED_URL",
              "CONVEX_SELF_HOSTED_ADMIN_KEY",
              "NODE_OPTIONS",
              "NODE_DEBUG",
              "CONVEX_PROVISION_HOST",
            ]) {
              expect(command.options.env).not.toHaveProperty(name);
            }
            for (const values of [
              command.args,
              Record.values(command.options.env ?? {}),
            ]) {
              for (const secret of [
                "caller-private-value",
                Redacted.value(sandbox.adminKey),
              ]) {
                expect(
                  Array.some(
                    values,
                    (value) =>
                      typeof value === "string" &&
                      String.includes(secret)(value),
                  ),
                ).toBe(false);
              }
            }
          }
          const leftover = yield* fileSystem.exists(envFile);
          expect(leftover).toBe(false);
        }),
    );

    it.effect("removes the private key file when the push is interrupted", () =>
      Effect.gen(function* () {
        const sandbox = yield* LocalStack.sandbox;
        const services = yield* nodeServices;
        const fileSystem = Context.get(services, FileSystem);
        const started = yield* Deferred.make<string>();
        const push = yield* sandbox
          .stackFixture({
            run: (command) =>
              Effect.gen(function* () {
                if (!command.args.includes("deploy")) {
                  return 0;
                }
                const envFile = command.args.at(-1);
                if (typeof envFile === "string") {
                  yield* Deferred.succeed(started, envFile);
                }
                return yield* Effect.never;
              }),
          })
          .deploy(pushed(sandbox))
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
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* nodeServices;
          const fileSystem = Context.get(services, FileSystem);
          const workingDirectory = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "confect-empty-",
          });
          let runs = 0;
          const diagnostic = yield* renderStackFailure(
            sandbox
              .stackFixture({ run: () => Effect.sync(() => ++runs) })
              .deploy(pushed(sandbox, workingDirectory)),
          );
          expect(diagnostic).toContain("Could not run the typecheck command.");
          expect(runs).toBe(0);
        }),
    );
  },
);
