import * as Convex from "@confect/alchemy/Convex";
import type * as Code from "@confect/alchemy/Code";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as CodeModule from "../src/Code";
import * as RuntimeMarker from "./RuntimeMarker";
import * as CodeStack from "./fixtures/CodeStack";
import * as Offline from "./fixtures/Offline";
import {
  recordOutputNotes,
  renderStackFailure,
  stackFixture,
} from "./fixtures/StackFixture";
import { expect, expectTypeOf, it } from "@effect/vitest";
import { onEvent } from "alchemy/Events";
import type * as Input from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { createConnection } from "node:net";

const deploymentName = "happy-rabbit-17";
const deployment = {
  name: deploymentName,
  url: `https://${deploymentName}.convex.cloud`,
};
const selfHostedUrl = "http://127.0.0.1:3210";

it("accepts reusable preparation commands from either public entry point", () => {
  const prepare = {
    command: "node",
    args: ["scripts/generate.mjs"],
  } as const satisfies Convex.PrepareCommand;
  expectTypeOf<Convex.PrepareCommand>().toEqualTypeOf<Code.PrepareCommand>();
  expectTypeOf(prepare).toExtend<NonNullable<Code.CodeProps["prepare"]>>();
});

it("accepts either a cloud deployment with a deploy key or a self-hosted backend with an admin key, but not a mix", () => {
  const key = Redacted.make("value");
  expectTypeOf({ deployment, deployKey: key }).toExtend<Code.CodeProps>();
  expectTypeOf({
    selfHostedUrl,
    adminKey: key,
  }).toExtend<Code.CodeProps>();
  expectTypeOf({
    deployment,
    deployKey: key,
    adminKey: key,
  }).not.toExtend<Code.CodeProps>();
  expectTypeOf({
    selfHostedUrl,
    deployKey: key,
  }).not.toExtend<Code.CodeProps>();
  expectTypeOf<Code.CodeAttributes["name"]>().toEqualTypeOf<
    string | undefined
  >();
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Code"));
      yield* RuntimeMarker.verify({
        original: CodeModule.CommandFailure,
        copy: copy.CommandFailure,
        typeId: "~@confect/alchemy/Code/CommandFailure",
        fields: { phase: "deploy", exitStatus: 1, output: "✖ Failed" },
        wire: {
          _tag: "CommandFailure",
          phase: "deploy",
          exitStatus: 1,
          output: "✖ Failed",
        },
      });
      yield* RuntimeMarker.verify({
        original: CodeModule.CommandTimeout,
        copy: copy.CommandTimeout,
        typeId: "~@confect/alchemy/Code/CommandTimeout",
        fields: { phase: "prepare", timeout: "5m" },
        wire: { _tag: "CommandTimeout", phase: "prepare", timeout: "5m" },
      });
      yield* RuntimeMarker.verify({
        original: CodeModule.InvalidTimeout,
        copy: copy.InvalidTimeout,
        typeId: "~@confect/alchemy/Code/InvalidTimeout",
        fields: {},
        wire: { _tag: "InvalidTimeout" },
      });
    }),
);

it.live(
  "checks before a cloud push that the CLI selected the deployment that reported the canonical URL, and pushes to a self-hosted URL without a check",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const credential = Redacted.make("value");
      const cloudPush = CodeModule.deployInvocation(
        {
          _tag: "Cloud",
          name: deploymentName,
          url: deployment.url,
          credential,
        },
        "deployment.env",
        "https://api.example.com",
      );
      const checkIndex = cloudPush.args.indexOf("--cmd");
      const check = cloudPush.args[checkIndex + 1];
      const selectionVariable =
        cloudPush.args[cloudPush.args.indexOf("--cmd-url-env-var-name") + 1];
      expect(cloudPush.args.slice(0, 2)).toEqual([
        "deploy",
        "--typecheck=disable",
      ]);
      expect(cloudPush.args.slice(-2)).toEqual([
        "--env-file",
        "deployment.env",
      ]);
      const runCheck = (selectedConvexCloudUrl: string) =>
        spawner.exitCode(
          ChildProcess.make(check, {
            shell: true,
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
            env: {
              ...cloudPush.env,
              [selectionVariable]: selectedConvexCloudUrl,
            },
          }),
        );
      const statuses = yield* Effect.forEach(
        [
          "https://api.example.com",
          `https://${deploymentName}.eu-west-1.convex.cloud`,
          deployment.url,
        ],
        runCheck,
        { concurrency: 1 },
      );
      expect(statuses).toEqual([0, 1, 1]);
      expect(
        CodeModule.deployInvocation(
          { _tag: "SelfHosted", url: selfHostedUrl, credential },
          "deployment.env",
          "https://api.example.com",
        ),
      ).toEqual({
        args: ["deploy", "--typecheck=disable", "--env-file", "deployment.env"],
        env: {},
      });
    }),
);

it.effect(
  "rejects a mismatched deploy key before running even the prepare command",
  () =>
    Effect.gen(function* () {
      const rawKey = "dev:unexpected-17|must-not-leak";
      let runs = 0;
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: () => Effect.sync(() => ++runs),
      });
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
      expect(offline.requests).toEqual([]);
    }),
);

it.effect(
  "rejects provisioning, unscoped, or smuggling deploy keys, and unusable self-hosted URLs or admin keys, before running any command",
  () =>
    Effect.gen(function* () {
      let runs = 0;
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: () => Effect.sync(() => ++runs),
      });
      const prepare = { command: "generate", args: [] };
      const refuse = (code: Code.CodeProps, field: string) =>
        Effect.gen(function* () {
          const diagnostic = yield* renderStackFailure(
            fixture.deploy(
              Convex.Code("Push", { ...code, prepare }).pipe(Effect.asVoid),
            ),
          );
          expect(diagnostic).toContain(`Invalid Convex ${field}`);
          expect(diagnostic).not.toContain("private-material");
        });
      for (const rawKey of [
        "prod:other-17|private-material",
        "preview:team:project|private-material",
        "project:example|private-material",
        "private-material",
        `prod:${deploymentName}|private-material\nCONVEX_DEPLOYMENT=prod:other-17`,
      ]) {
        yield* refuse(
          { deployment, deployKey: Redacted.make(rawKey) },
          "deployKey",
        );
      }
      for (const rawKey of [
        "",
        "private-material spaced",
        "private-material#comment",
        "'private-material'",
        "private-material\nCONVEX_DEPLOYMENT=prod:other-17",
      ]) {
        yield* refuse(
          { selfHostedUrl, adminKey: Redacted.make(rawKey) },
          "adminKey",
        );
      }
      for (const location of [
        "127.0.0.1:3210",
        "ftp://127.0.0.1:3210",
        "http://user:private-material@127.0.0.1:3210",
        "http://127.0.0.1:3210/?token=private-material",
        "http://127.0.0.1:3210/#private-material",
      ]) {
        yield* refuse(
          {
            selfHostedUrl: location,
            adminKey: Redacted.make("convex-self-hosted|admin"),
          },
          "selfHostedUrl",
        );
      }
      expect(runs).toBe(0);
      expect(offline.requests).toEqual([]);
    }),
);

it.effect(
  "rejects a URL that is not the deployment's Convex cloud origin and sends a regional one with a custom key to that origin",
  () =>
    Effect.gen(function* () {
      let runs = 0;
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: () => Effect.sync(() => ++runs),
      });
      const push = (
        deploymentUrl: string,
        deployKey: Redacted.Redacted<string>,
      ) =>
        Convex.Code("Push", {
          deployment: { name: deploymentName, url: deploymentUrl },
          deployKey,
          cwd: import.meta.dirname,
          typeCheck: "disable",
        }).pipe(Effect.asVoid);
      for (const rejectedUrl of [
        "http://localhost:3210",
        "https://other-17.convex.cloud",
        `${deployment.url}.evil.test`,
        `${deployment.url}/path`,
      ]) {
        const diagnostic = yield* renderStackFailure(
          fixture.deploy(
            push(rejectedUrl, Redacted.make(`prod:${deploymentName}|private`)),
          ),
        );
        expect(diagnostic).toContain("InvalidTarget");
      }
      expect(offline.requests).toEqual([]);
      const regional = `https://${deploymentName}.eu-west-1.convex.cloud`;
      const customKey = `custom:${deploymentName}|private`;
      yield* renderStackFailure(
        fixture.deploy(push(`${regional}/`, Redacted.make(customKey))),
      );
      expect(
        Array.map(offline.requests, (request) => [
          request.method,
          request.url,
          request.headers.authorization,
        ]),
      ).toEqual([
        ["GET", `${regional}/api/v1/get_canonical_urls`, `Convex ${customKey}`],
      ]);
      expect(runs).toBe(0);
    }),
);

it.effect(
  "writes a cloud deploy key to a private temporary file and removes it when the push stops",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeFileSystem.layer);
      const fileSystem = Context.get(services, FileSystem);
      const deployKey = `prod:${deploymentName}|private-key-for-tests`;
      const privateWrites: Array<readonly [string, string]> = [];
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        fileSystem: Layer.succeed(FileSystem, {
          ...fileSystem,
          writeFileString: (path, data, options) => {
            if (options?.mode === 0o600 && options.flag === "wx") {
              privateWrites.push([path, data]);
            }
            return fileSystem.writeFileString(path, data, options);
          },
        }),
      });
      const diagnostic = yield* renderStackFailure(
        fixture.deploy(
          Convex.Code("Push", {
            deployment,
            deployKey: Redacted.make(deployKey),
            cwd: import.meta.dirname,
            typeCheck: "disable",
          }).pipe(Effect.asVoid),
        ),
      );
      expect(diagnostic).not.toContain(deployKey);
      expect(offline.requests).toHaveLength(1);
      expect(privateWrites).toHaveLength(1);
      const [[envFile, contents]] = privateWrites;
      expect(contents === `CONVEX_DEPLOY_KEY=${deployKey}\n`).toBe(true);
      const stillExists = yield* fileSystem.exists(envFile);
      expect(stillExists).toBe(false);
    }),
);

it.effect(
  "turns a key wiped during preparation into a typed failure without launching deploy",
  () =>
    Effect.gen(function* () {
      for (const [field, target] of [
        [
          "deployKey",
          {
            deployment: {
              name: "mock-13",
              url: "https://mock-13.convex.cloud",
            },
            deployKey: Redacted.make("prod:mock-13|private-value"),
          },
        ],
        [
          "adminKey",
          {
            selfHostedUrl,
            adminKey: Redacted.make("convex-self-hosted|private-value"),
          },
        ],
      ] as const) {
        const offline = Offline.make();
        const fixture = stackFixture({
          httpClient: offline.layer,
          run: (command) =>
            Effect.sync(() => {
              expect(command.args).not.toContain("deploy");
              Redacted.wipeUnsafe(
                "deployKey" in target ? target.deployKey : target.adminKey,
              );
              return 0;
            }),
        });
        const message = yield* renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              ...target,
              prepare: { command: "mock", args: [] },
              typeCheck: "disable",
            }).pipe(Effect.asVoid),
          ),
        );
        expect(message).toContain(`Invalid Convex ${field}`);
        expect(message).not.toContain("private-value");
        expect(offline.requests).toEqual([]);
      }
    }),
);

it.live(
  "streams real commands' output with the key redacted, and reports its end with the phase and status",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        spawn: (command) => spawner.spawn(command),
      });
      const adminKey = "convex-self-hosted|private-admin-secret";
      const prepared = (
        notes: Array<string>,
        command: string,
        ...commandArguments: Array<string>
      ) =>
        renderStackFailure(
          fixture
            .deploy(
              Convex.Code("Push", {
                selfHostedUrl,
                adminKey: Redacted.make(adminKey),
                cwd: import.meta.dirname,
                prepare: { command, args: commandArguments },
              }).pipe(Effect.asVoid),
            )
            .pipe(recordOutputNotes(notes)),
        );
      const notes: Array<string> = [];
      const exited = yield* prepared(
        notes,
        process.execPath,
        "-e",
        Array.join(
          [
            "const key = process.argv[1];",
            "console.log('starting');",
            "console.log(`key ${key}`);",
            "console.error(`secret ${key.split('|')[1]}`);",
            "console.error(`encoded ${Buffer.from(key).toString('base64')}`);",
            "process.exit(6);",
          ],
          "\n",
        ),
        adminKey,
      );
      expect(exited).toContain("The prepare command exited with status 6.");
      expect(notes).toContain("starting");
      expect(notes).toContain("key [REDACTED]");
      expect(notes).toContain("secret [REDACTED]");
      expect(notes).toContain("encoded [REDACTED]");
      for (const reported of [exited, ...notes]) {
        expect(reported).not.toContain("private-admin-secret");
        expect(reported).not.toContain(
          Buffer.from(adminKey).toString("base64"),
        );
      }
      expect(exited).toContain("starting");
      expect(exited).toContain("key [REDACTED]");
      const terminated = yield* prepared(
        [],
        process.execPath,
        "-e",
        "process.kill(process.pid, 'SIGTERM')",
      );
      expect(terminated).toContain("CommandFailure");
      expect(terminated).toContain("prepare");
      const missing = yield* prepared(
        [],
        `${import.meta.dirname}/missing-private-binary`,
      );
      expect(missing).toContain("Could not run the prepare command.");
      expect(missing).not.toContain("missing-private-binary");
      expect(offline.requests).toEqual([]);
    }),
);

/**
 * A prepare script that starts a descendant in its process group, which listens
 * on a local port and prints it, and then waits until it is stopped.
 */
const listeningDescendant = Array.join(
  [
    "const { spawn } = require('node:child_process');",
    "spawn(process.execPath, ['-e', `",
    "  const server = require('node:net').createServer();",
    "  server.listen(0, '127.0.0.1', () => console.log('listening ' + server.address().port));",
    "`], { stdio: 'inherit' });",
    "setInterval(() => {}, 1000);",
  ],
  "\n",
);

const listeningPort = (notes: ReadonlyArray<string>) => {
  const listening = Array.findFirst(notes, String.startsWith("listening "));
  return listening._tag === "Some"
    ? Number(String.slice("listening ".length)(listening.value))
    : undefined;
};

const acceptsConnections = (port: number) =>
  Effect.callback<boolean>((resume) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resume(Effect.succeed(true));
    });
    socket.once("error", () => resume(Effect.succeed(false)));
  });

it.live(
  "stops a command's whole process group when it exceeds the timeout, and reports what it wrote",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const offline = Offline.make();
      const notes: Array<string> = [];
      const diagnostic = yield* renderStackFailure(
        stackFixture({
          httpClient: offline.layer,
          spawn: (command) => spawner.spawn(command),
        })
          .deploy(
            Convex.Code("Push", {
              selfHostedUrl,
              adminKey: Redacted.make("convex-self-hosted|admin"),
              cwd: import.meta.dirname,
              timeout: "2 seconds",
              prepare: {
                command: process.execPath,
                args: ["-e", listeningDescendant],
              },
            }).pipe(Effect.asVoid),
          )
          .pipe(recordOutputNotes(notes)),
      );
      expect(diagnostic).toContain("CommandTimeout");
      expect(diagnostic).toContain(
        "The prepare command did not finish within 2s, so its processes were stopped.",
      );
      expect(diagnostic).toContain("listening ");
      const port = listeningPort(notes);
      expect(port).toBeTypeOf("number");
      if (port !== undefined) {
        const reachable = yield* acceptsConnections(port);
        expect(reachable).toBe(false);
      }
      expect(offline.requests).toEqual([]);
    }),
);

it.live(
  "stops a command's whole process group when the push is interrupted",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const listening = yield* Deferred.make<number>();
      const push = yield* stackFixture({
        httpClient: Offline.make().layer,
        spawn: (command) => spawner.spawn(command),
      })
        .deploy(
          Convex.Code("Push", {
            selfHostedUrl,
            adminKey: Redacted.make("convex-self-hosted|admin"),
            cwd: import.meta.dirname,
            prepare: {
              command: process.execPath,
              args: ["-e", listeningDescendant],
            },
          }).pipe(Effect.asVoid),
        )
        .pipe(
          onEvent((event) => {
            const port =
              event.type === "apply.resource.note"
                ? listeningPort([event.message])
                : undefined;
            return port === undefined
              ? Effect.void
              : Deferred.succeed(listening, port).pipe(Effect.asVoid);
          }),
          Effect.forkChild,
        );
      const port = yield* Deferred.await(listening);
      const reachableWhileRunning = yield* acceptsConnections(port);
      expect(reachableWhileRunning).toBe(true);
      yield* Fiber.interrupt(push);
      const reachableAfterInterruption = yield* acceptsConnections(port);
      expect(reachableAfterInterruption).toBe(false);
    }),
);

it.effect(
  "rejects a timeout that is not a positive, finite duration before running anything",
  () =>
    Effect.gen(function* () {
      let runs = 0;
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: () => Effect.sync(() => ++runs),
      });
      for (const timeout of [0, -5, "Infinity", "0 seconds"] as const) {
        const diagnostic = yield* renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              selfHostedUrl,
              adminKey: Redacted.make("convex-self-hosted|admin"),
              cwd: import.meta.dirname,
              timeout,
              prepare: { command: "generate", args: [] },
            }).pipe(Effect.asVoid),
          ),
        );
        expect(diagnostic).toContain(
          "Invalid Convex.Code timeout: use a positive, finite duration.",
        );
      }
      expect(runs).toBe(0);
      expect(offline.requests).toEqual([]);
    }),
);

/**
 * Answers a self-hosted backend's canonical URL request with its own origin,
 * recording each request.
 */
const canonicalUrls = (requests: Array<string>) => (request: Request) =>
  Effect.sync(() => {
    const requestUrl = new URL(request.url);
    requests.push(`${request.method} ${requestUrl.pathname}`);
    return requestUrl.pathname === "/api/v1/get_canonical_urls"
      ? Response.json({
          convexCloudUrl: requestUrl.origin,
          convexSiteUrl: `${requestUrl.origin}/site`,
        })
      : new Response(null, { status: 200 });
  });

const PushedOutputs = Schema.Struct({
  convexCloudUrl: Schema.String,
  inputHash: Schema.optional(Schema.String),
});

it.effect(
  "with memo, skips an unchanged push and keeps its outputs, and pushes when a hashed file, the target, the key, or a declared environment value changes, or a hashed file was edited while the last push ran",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const fileSystem = Context.get(services, FileSystem);
      const path = Context.get(services, Path);
      const { cwd: workingDirectory } = yield* CodeStack.workspace;
      const source = path.join(workingDirectory, "convex", "notes.ts");
      yield* fileSystem.makeDirectory(path.dirname(source), {
        recursive: true,
      });
      yield* fileSystem.writeFileString(source, "export const version = 1;\n");
      const requests: Array<string> = [];
      const runs: Array<string> = [];
      const editedDuringPush = {
        source: Option.none<string>(),
      };
      const fixture = stackFixture({
        fetch: canonicalUrls(requests),
        run: (command) =>
          Effect.gen(function* () {
            const phase = command.args.includes("deploy")
              ? "deploy"
              : command.args.includes("typecheck")
                ? "typecheck"
                : "prepare";
            runs.push(phase);
            if (phase === "deploy" && Option.isSome(editedDuringPush.source)) {
              yield* fileSystem
                .writeFileString(source, editedDuringPush.source.value)
                .pipe(Effect.orDie);
              editedDuringPush.source = Option.none();
            }
            return 0;
          }),
      });
      const adminKey = "convex-self-hosted|private-admin-secret";
      const pushed = (
        options: {
          readonly url?: string;
          readonly key?: string;
          readonly issuer?: string;
          readonly memo?: false;
        } = {},
      ) =>
        fixture
          .deploy(
            Convex.Code("Push", {
              selfHostedUrl: options.url ?? selfHostedUrl,
              adminKey: Redacted.make(options.key ?? adminKey),
              cwd: workingDirectory,
              prepare: { command: "confect", args: ["codegen"] },
              memo:
                options.memo ??
                ({
                  include: ["convex/**"],
                  environment: {
                    ISSUER: Redacted.make(options.issuer ?? "issuer-one"),
                  },
                } as const),
            }).pipe(
              Effect.map((code) => ({
                convexCloudUrl: code.convexCloudUrl,
                inputHash: code.inputHash,
              })),
            ),
          )
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(PushedOutputs)));
      const pushes = () =>
        Array.filter(runs, (phase) => phase === "deploy").length;
      const first = yield* pushed();
      expect(runs).toEqual(["prepare", "typecheck", "deploy"]);
      expect(first.inputHash).toMatch(/^[0-9a-f]{64}$/u);
      const unchanged = yield* pushed();
      expect(unchanged).toEqual(first);
      expect(runs).toEqual(["prepare", "typecheck", "deploy"]);
      expect(requests).toEqual(["GET /api/v1/get_canonical_urls"]);
      yield* fileSystem.writeFileString(
        path.join(workingDirectory, "README.md"),
        "Not a declared input.\n",
      );
      yield* pushed();
      expect(pushes()).toBe(1);
      yield* fileSystem.writeFileString(source, "export const version = 2;\n");
      yield* pushed();
      expect(pushes()).toBe(2);
      yield* pushed();
      expect(pushes()).toBe(2);
      yield* pushed({ key: "convex-self-hosted|rotated-admin-secret" });
      expect(pushes()).toBe(3);
      yield* pushed({ key: "convex-self-hosted|rotated-admin-secret" });
      expect(pushes()).toBe(3);
      yield* pushed({
        key: "convex-self-hosted|rotated-admin-secret",
        issuer: "issuer-two",
      });
      expect(pushes()).toBe(4);
      const moved = yield* pushed({
        url: "http://localhost:3210",
        key: "convex-self-hosted|rotated-admin-secret",
        issuer: "issuer-two",
      });
      expect(pushes()).toBe(5);
      expect(moved.convexCloudUrl).toBe("http://localhost:3210");
      expect(requests).toHaveLength(5);
      const withoutMemo = yield* pushed({ memo: false });
      yield* pushed({ memo: false });
      expect(pushes()).toBe(7);
      expect(withoutMemo.inputHash).toBeUndefined();
      yield* pushed();
      expect(pushes()).toBe(8);
      yield* fileSystem.writeFileString(source, "export const version = 3;\n");
      editedDuringPush.source = Option.some("export const version = 4;\n");
      yield* pushed();
      expect(pushes()).toBe(9);
      yield* pushed();
      expect(pushes()).toBe(10);
      yield* pushed();
      expect(pushes()).toBe(10);
    }),
);

it("always has the push skip Convex's own type check, because the check is a step of its own", () => {
  expect(
    CodeModule.deployInvocation(
      {
        _tag: "SelfHosted",
        url: selfHostedUrl,
        credential: Redacted.make("value"),
      },
      "deployment.env",
      "",
    ).args,
  ).toEqual(["deploy", "--typecheck=disable", "--env-file", "deployment.env"]);
  expect(
    CodeModule.deployInvocation(
      {
        _tag: "Cloud",
        name: deploymentName,
        url: deployment.url,
        credential: Redacted.make("value"),
      },
      "deployment.env",
      "",
    ).args.slice(0, 2),
  ).toEqual(["deploy", "--typecheck=disable"]);
  expectTypeOf<Convex.TypeCheck>().toEqualTypeOf<Code.TypeCheck>();
});

it.effect(
  "runs a type-check command through the shell after prepare and before the push, which then skips Convex's own check",
  () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const commands: Array<ReadonlyArray<unknown>> = [];
      const fixture = stackFixture({
        fetch: canonicalUrls(requests),
        run: (command) =>
          Effect.sync(() => {
            commands.push([
              command.command,
              command.args,
              command.options.shell === true,
            ]);
            return 0;
          }),
      });
      yield* fixture.deploy(
        Convex.Code("Push", {
          selfHostedUrl,
          adminKey: Redacted.make("convex-self-hosted|admin"),
          cwd: import.meta.dirname,
          prepare: { command: "generate", args: ["--all"] },
          typeCheck: { command: "pnpm exec tsgo --noEmit -p convex" },
        }).pipe(Effect.asVoid),
      );
      expect(commands.slice(0, 2)).toEqual([
        ["generate", ["--all"], false],
        ["pnpm exec tsgo --noEmit -p convex", [], true],
      ]);
      expect(commands).toHaveLength(3);
      expect(commands[2]?.[1]).toEqual(
        expect.arrayContaining(["deploy", "--typecheck=disable"]),
      );
      expect(commands[2]?.[2]).toBe(false);
      expect(requests).toEqual(["GET /api/v1/get_canonical_urls"]);
    }),
);

it.live(
  "fails with TypeCheckFailedError when the type-check command exits with another status or cannot run, before reaching Convex",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const fileSystem = Context.get(services, FileSystem);
      const path = Context.get(services, Path);
      const temporaryDirectory = yield* fileSystem.makeTempDirectoryScoped();
      const workingDirectory = path.resolve(temporaryDirectory);
      const windows = process.platform === "win32";
      const script = path.join(
        workingDirectory,
        windows ? "check.cmd" : "check",
      );
      yield* fileSystem.writeFileString(
        script,
        windows
          ? "@echo off\r\necho checked %~1\r\nexit /b 3\r\n"
          : '#!/bin/sh\necho "checked $1"\nexit 3\n',
      );
      yield* fileSystem.chmod(script, 0o755);
      const adminKey = "convex-self-hosted|private-admin-secret";
      const offline = Offline.make();
      const commands: Array<string> = [];
      const fixture = stackFixture({
        httpClient: offline.layer,
        spawn: (command) =>
          Effect.sync(() => commands.push(command.command)).pipe(
            Effect.andThen(spawner.spawn(command)),
          ),
      });
      const checked = (command: string) =>
        renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              selfHostedUrl,
              adminKey: Redacted.make(adminKey),
              cwd: workingDirectory,
              typeCheck: { command },
            }).pipe(Effect.asVoid),
          ),
        );
      const failed = yield* checked(
        `${windows ? "check" : "./check"} "the functions"`,
      );
      expect(failed).toContain("TypeCheckFailedError");
      expect(failed).toContain(
        `The Convex functions in ${workingDirectory} did not pass the type check, so they were not pushed.`,
      );
      expect(failed).toContain("checked the functions");
      const leaked = yield* checked(
        `node -e "console.log(process.env.CONVEX_SELF_HOSTED_ADMIN_KEY ?? 'no key'); process.exit(1)"`,
      );
      expect(leaked).toContain("TypeCheckFailedError");
      expect(leaked).toContain("no key");
      expect(leaked).not.toContain("private-admin-secret");
      expect(commands).toHaveLength(2);
      expect(offline.requests).toEqual([]);
      const passed = yield* checked("node --version");
      expect(passed).not.toContain("TypeCheckFailedError");
      expect(passed).toContain("get_canonical_urls");
      expect(offline.requests).toHaveLength(1);
    }),
);

it.live(
  "checks with the installed `convex typecheck` before any request to Convex, stops on a failed check, and pushes unchecked functions only when `try` cannot check them",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const fileSystem = Context.get(services, FileSystem);
      const path = Context.get(services, Path);
      const workspace = yield* CodeStack.workspace;
      yield* fileSystem.makeDirectory(path.dirname(workspace.scripts.convex), {
        recursive: true,
      });
      const invocations = path.join(workspace.cwd, "invocations.log");
      // What `convex typecheck` writes for each outcome.
      const outcomes = {
        passes: [],
        fails: [
          "console.error(\"convex/example.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\");",
          "console.error('Typecheck failed');",
          "process.exit(1);",
        ],
        cannotCheck: [
          "console.error('Found no convex/tsconfig.json to use to typecheck Convex functions, so skipping typecheck.');",
          "console.error('Unable to typecheck; is TypeScript installed?');",
          "process.exit(1);",
        ],
      };
      const target = {
        selfHostedUrl,
        adminKey: Redacted.make("convex-self-hosted|admin"),
        cwd: workspace.cwd,
        env: { MODE: "live" },
      };
      const checked = (
        outcome: keyof typeof outcomes,
        typeCheck: Code.TypeCheck | undefined,
      ) =>
        Effect.gen(function* () {
          yield* fileSystem.writeFileString(invocations, "");
          yield* fileSystem.writeFileString(
            workspace.scripts.convex,
            Array.join(
              [
                'require("node:fs").appendFileSync("invocations.log", process.argv.slice(2).join(" ") + require("node:os").EOL);',
                ...outcomes[outcome],
              ],
              "\n",
            ),
          );
          const offline = Offline.make();
          const failure = yield* renderStackFailure(
            stackFixture({
              httpClient: offline.layer,
              spawn: (command) => spawner.spawn(command),
            }).deploy(
              Convex.Code(
                "Push",
                typeCheck === undefined ? target : { ...target, typeCheck },
              ).pipe(Effect.asVoid),
            ),
          );
          const ran = yield* fileSystem.readFileString(invocations);
          return {
            failure,
            ran: Array.filter(
              Array.map(String.split(ran, "\n"), String.trim),
              String.isNonEmpty,
            ),
            requests: Array.map(
              offline.requests,
              (request) => new URL(request.url).pathname,
            ),
          };
        });
      for (const mode of ["enable", "try", undefined] as const) {
        const stopped = yield* checked("fails", mode);
        expect(stopped.failure).toContain("TypeCheckFailedError");
        expect(stopped.failure).toContain("error TS2322");
        expect(stopped.failure).not.toContain("CommandFailure");
        expect(stopped.ran).toEqual(["typecheck"]);
        expect(stopped.requests).toEqual([]);
      }
      const uncheckable = yield* checked("cannotCheck", "enable");
      expect(uncheckable.failure).toContain("TypeCheckFailedError");
      expect(uncheckable.failure).toContain("Unable to typecheck");
      expect(uncheckable.requests).toEqual([]);
      for (const [outcome, mode] of [
        ["cannotCheck", "try"],
        ["cannotCheck", undefined],
        ["passes", "enable"],
        ["passes", undefined],
      ] as const) {
        const reached = yield* checked(outcome, mode);
        expect(reached.failure).not.toContain("TypeCheckFailedError");
        expect(reached.ran).toEqual(["typecheck"]);
        expect(reached.requests).toEqual(["/api/v1/get_canonical_urls"]);
      }
      const unchecked = yield* checked("fails", "disable");
      expect(unchecked.failure).not.toContain("TypeCheckFailedError");
      expect(unchecked.ran).toEqual([]);
      expect(unchecked.requests).toEqual(["/api/v1/get_canonical_urls"]);
    }),
);

const cloudDeployment = (name: string) => ({
  name,
  url: `https://${name}.convex.cloud`,
});

const EnvironmentUpdate = Schema.fromJsonString(
  Schema.Struct({
    changes: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);

it.effect(
  "sets env after the type check and before the push, puts the previous values back when the push fails, unsets a removed name only after a push succeeds, and unsets every name when the push is removed",
  () =>
    Effect.gen(function* () {
      const workspace = yield* CodeStack.workspace;
      const log: Array<string> = [];
      const failing = { phase: "none" };
      const fixture = stackFixture({
        fetch: (request) =>
          Effect.gen(function* () {
            const requestUrl = new URL(request.url);
            if (requestUrl.pathname === "/api/v1/get_canonical_urls") {
              return Response.json({
                convexCloudUrl: requestUrl.origin,
                convexSiteUrl: `${requestUrl.origin}/site`,
              });
            }
            const body = yield* Effect.promise(() => request.text());
            const update = yield* Schema.decodeEffect(EnvironmentUpdate)(body);
            log.push(
              ...Array.map(update.changes, (change) =>
                change.value === null
                  ? `unset ${change.name}`
                  : `set ${change.name}=${change.value}`,
              ),
            );
            return new Response(null, { status: 200 });
          }),
        run: (command) =>
          Effect.sync(() => {
            const phase = command.args.includes("deploy")
              ? "deploy"
              : command.args.includes("typecheck")
                ? "typecheck"
                : "prepare";
            log.push(phase);
            return phase === failing.phase ? 1 : 0;
          }),
      });
      const pushed = (env: NonNullable<Code.CodeProps["env"]>) =>
        Convex.Code("Push", {
          selfHostedUrl,
          adminKey: Redacted.make("convex-self-hosted|admin"),
          cwd: workspace.cwd,
          prepare: { command: "confect", args: ["codegen"] },
          env,
        }).pipe(Effect.asVoid);
      const logged = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.sync(() => {
          log.length = 0;
        }).pipe(
          Effect.andThen(effect),
          Effect.map(() => Array.copy(log)),
        );
      const first = yield* logged(
        fixture.deploy(pushed({ KEPT: "1", DROPPED: Redacted.make("2") })),
      );
      expect(first).toEqual([
        "prepare",
        "typecheck",
        "set KEPT=1",
        "set DROPPED=2",
        "deploy",
      ]);
      failing.phase = "typecheck";
      const unchecked = yield* fixture
        .deploy(pushed({ KEPT: "changed" }))
        .pipe(renderStackFailure, logged);
      expect(unchecked).toEqual(["prepare", "typecheck"]);
      failing.phase = "deploy";
      const failure = yield* Effect.sync(() => {
        log.length = 0;
      }).pipe(
        Effect.andThen(fixture.deploy(pushed({ KEPT: "changed", ADDED: "3" }))),
        renderStackFailure,
      );
      expect(failure).toContain("The deploy command exited with status 1.");
      expect(failure).not.toContain("EnvironmentRestoreFailure");
      expect(log).toEqual([
        "prepare",
        "typecheck",
        "set KEPT=changed",
        "set ADDED=3",
        "deploy",
        "set KEPT=1",
        "unset ADDED",
      ]);
      failing.phase = "none";
      const second = yield* logged(fixture.deploy(pushed({ KEPT: "1" })));
      expect(second).toEqual([
        "prepare",
        "typecheck",
        "set KEPT=1",
        "deploy",
        "unset DROPPED",
      ]);
      const removed = yield* logged(fixture.deploy(Effect.void));
      expect(removed).toEqual(["unset KEPT"]);
    }),
);

it.effect(
  "fails with EnvironmentRestoreFailure when the previous values cannot be put back, and unsets what a first push set when it is interrupted",
  () =>
    Effect.gen(function* () {
      const workspace = yield* CodeStack.workspace;
      const log: Array<string> = [];
      const pushing = yield* Deferred.make<void>();
      const behaviour = { refuseRestore: true, hang: false };
      let updates = 0;
      const fixture = stackFixture({
        fetch: (request) =>
          Effect.gen(function* () {
            const requestUrl = new URL(request.url);
            if (requestUrl.pathname === "/api/v1/get_canonical_urls") {
              return Response.json({
                convexCloudUrl: requestUrl.origin,
                convexSiteUrl: `${requestUrl.origin}/site`,
              });
            }
            updates += 1;
            if (behaviour.refuseRestore && updates === 2) {
              return Response.json(
                { code: "BadRequest", message: "Refused for the test" },
                { status: 400 },
              );
            }
            const body = yield* Effect.promise(() => request.text());
            const update = yield* Schema.decodeEffect(EnvironmentUpdate)(body);
            log.push(
              ...Array.map(update.changes, (change) =>
                change.value === null
                  ? `unset ${change.name}`
                  : `set ${change.name}=${change.value}`,
              ),
            );
            return new Response(null, { status: 200 });
          }),
        run: (command) =>
          command.args.includes("deploy")
            ? behaviour.hang
              ? Deferred.succeed(pushing, undefined).pipe(
                  Effect.andThen(Effect.never),
                )
              : Effect.succeed(1)
            : Effect.succeed(0),
      });
      const pushed = Convex.Code("Push", {
        selfHostedUrl,
        adminKey: Redacted.make("convex-self-hosted|private-admin-secret"),
        cwd: workspace.cwd,
        env: { FIRST: "1", SECOND: Redacted.make("2") },
      }).pipe(Effect.asVoid);
      const failure = yield* renderStackFailure(fixture.deploy(pushed));
      expect(failure).toContain("EnvironmentRestoreFailure");
      expect(failure).toContain(
        "FIRST, SECOND still hold the values of the failed push",
      );
      expect(failure).toContain("The deploy command exited with status 1.");
      expect(failure).toContain("Refused for the test");
      expect(failure).not.toContain("private-admin-secret");
      expect(log).toEqual(["set FIRST=1", "set SECOND=2"]);
      behaviour.refuseRestore = false;
      behaviour.hang = true;
      log.length = 0;
      const push = yield* fixture.deploy(pushed).pipe(Effect.forkChild);
      yield* Deferred.await(pushing);
      yield* Fiber.interrupt(push);
      expect(log).toEqual([
        "set FIRST=1",
        "set SECOND=2",
        "unset FIRST",
        "unset SECOND",
      ]);
    }),
);

it.effect(
  "recognizes its environment restore failure by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Code"));
      yield* RuntimeMarker.verify({
        original: CodeModule.EnvironmentRestoreFailure,
        copy: copy.EnvironmentRestoreFailure,
        typeId: "~@confect/alchemy/Code/EnvironmentRestoreFailure",
        fields: {
          variableNames: ["TOKEN"],
          pushFailure: "push",
          restoreFailure: "restore",
        },
        wire: {
          _tag: "EnvironmentRestoreFailure",
          variableNames: ["TOKEN"],
          pushFailure: "push",
          restoreFailure: "restore",
        },
      });
      expectTypeOf<typeof Convex.EnvironmentRestoreFailure>().toEqualTypeOf<
        typeof CodeModule.EnvironmentRestoreFailure
      >();
    }),
);

it.effect(
  "unsets a removed env name only on the deployment where it was set when the push moves to another deployment",
  () =>
    Effect.gen(function* () {
      const workspace = yield* CodeStack.workspace;
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: (request) =>
          Effect.gen(function* () {
            const requestUrl = new URL(request.url);
            if (requestUrl.pathname === "/api/v1/get_canonical_urls") {
              return Response.json({
                convexCloudUrl: requestUrl.origin,
                convexSiteUrl: `${requestUrl.origin}/site`,
              });
            }
            const [name] = String.split(requestUrl.hostname, ".");
            const body = yield* Effect.promise(() => request.text());
            const update = yield* Schema.decodeEffect(EnvironmentUpdate)(body);
            log.push(
              ...Array.map(update.changes, (change) =>
                change.value === null
                  ? `${name}: unset ${change.name}`
                  : `${name}: set ${change.name}=${change.value}`,
              ),
            );
            return new Response(null, { status: 200 });
          }),
        run: () => Effect.succeed(0),
      });
      const code = (
        id: string,
        pushedDeployment: Input.Input<{
          readonly name: string;
          readonly url: string;
        }>,
        name: string,
        env: NonNullable<Code.CodeProps["env"]>,
      ) =>
        Convex.Code(id, {
          deployment: pushedDeployment,
          deployKey: Redacted.make(`prod:${name}|private`),
          cwd: workspace.cwd,
          typeCheck: "disable",
          env,
        });
      const logged = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.sync(() => {
          log.length = 0;
        }).pipe(
          Effect.andThen(effect),
          Effect.map(() => Array.copy(log)),
        );
      const planned = (name: string, env: NonNullable<Code.CodeProps["env"]>) =>
        fixture.deploy(
          code("Planned", cloudDeployment(name), name, env).pipe(Effect.asVoid),
        );
      yield* planned("first-1", { KEPT: "1", DROPPED: "2" });
      const moved = yield* logged(planned("second-2", { KEPT: "1" }));
      expect(moved).toEqual([
        "second-2: set KEPT=1",
        "first-1: unset KEPT",
        "first-1: unset DROPPED",
      ]);
      const late = (name: string, env: NonNullable<Code.CodeProps["env"]>) =>
        fixture.deploy(
          Effect.gen(function* () {
            const upstream = yield* code(
              "Upstream",
              cloudDeployment(name),
              name,
              {},
            );
            yield* code(
              "Late",
              {
                name: upstream.name.pipe(
                  Output.map((upstreamName) => upstreamName ?? ""),
                ),
                url: upstream.url,
              },
              name,
              env,
            );
          }),
        );
      yield* late("third-3", { KEPT: "1", DROPPED: "2" });
      const movedLate = yield* logged(late("fourth-4", { KEPT: "1" }));
      expect(movedLate).toEqual(["fourth-4: set KEPT=1"]);
    }),
);

it.effect(
  "recognizes a failed type check by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Code"));
      yield* RuntimeMarker.verify({
        original: CodeModule.TypeCheckFailedError,
        copy: copy.TypeCheckFailedError,
        typeId: "~@confect/alchemy/Code/TypeCheckFailedError",
        fields: { cwd: "apps/backend", output: "error TS2322" },
        wire: {
          _tag: "TypeCheckFailedError",
          cwd: "apps/backend",
          output: "error TS2322",
        },
      });
      expect(
        CodeModule.TypeCheckFailedError.make({ cwd: "apps/backend" }).message,
      ).toBe(
        "The Convex functions in apps/backend did not pass the type check, so they were not pushed.",
      );
    }),
);
