import { Convex } from "@confect/alchemy";
import type * as Code from "@confect/alchemy/Code";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as CodeModule from "../src/Code";
import * as RuntimeMarker from "./RuntimeMarker";
import * as Offline from "./fixtures/Offline";
import { renderStackFailure, stackFixture } from "./fixtures/StackFixture";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";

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
        fields: { phase: "deploy", exitStatus: 1 },
        wire: {
          _tag: "CommandFailure",
          phase: "deploy",
          exitStatus: 1,
        },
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
          kind: "cloud",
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
      expect(cloudPush.args.slice(0, 1)).toEqual(["deploy"]);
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
          { kind: "selfHosted", url: selfHostedUrl, credential },
          "deployment.env",
          "https://api.example.com",
        ),
      ).toEqual({ args: ["deploy", "--env-file", "deployment.env"], env: {} });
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
            }).pipe(Effect.asVoid),
          ),
        );
        expect(message).toContain(`Invalid Convex ${field}`);
        expect(message).not.toContain("private-value");
        expect(offline.requests).toEqual([]);
      }
    }),
);

it.effect(
  "runs real commands without keeping their output and reports only the phase and status",
  () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(NodeServices.layer);
      const spawner = Context.get(services, ChildProcessSpawner);
      const offline = Offline.make();
      const fixture = stackFixture({
        httpClient: offline.layer,
        run: (command) => spawner.exitCode(command),
      });
      const prepared = (command: string, ...commandArguments: Array<string>) =>
        renderStackFailure(
          fixture.deploy(
            Convex.Code("Push", {
              selfHostedUrl,
              adminKey: Redacted.make("convex-self-hosted|admin"),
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
      expect(offline.requests).toEqual([]);
    }),
);
