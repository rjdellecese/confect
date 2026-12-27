import * as NodeAssert from "node:assert/strict";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import { FileSystem } from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as String from "effect/String";

export const url = "http://127.0.0.1:3210";

export const isolatedProcessOptions = (workingDirectory: string, path: Path) =>
  ({
    cwd: workingDirectory,
    env: {
      HOME: workingDirectory,
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    },
    stdin: "ignore",
    forceKillAfter: "2 seconds",
  }) as const;

export const start = Effect.fn("DisposableBackend.start")(function* (
  executablePath: string,
) {
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const childProcessSpawner = yield* ChildProcessSpawner;
  const random = yield* SecureRandom.SecureRandom;
  const backendExecutablePath = path.resolve(executablePath);
  const backendDirectory = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-backend-",
  });
  const instanceNameSuffix = yield* random.randomBytes(8);
  const instanceName = `proof-${Hex.encode(instanceNameSuffix)}`;
  const instanceSecret = yield* random.randomBytes(32);
  const credentialArguments = [
    "--instance-name",
    instanceName,
    "--instance-secret",
    Redacted.make(Hex.encode(instanceSecret)),
  ];
  const processOptions = {
    ...isolatedProcessOptions(backendDirectory, path),
    extendEnv: false,
    env: { HOME: backendDirectory, PATH: yield* Config.String("PATH") },
    stderr: "ignore",
  } as const;
  const keyGenerator = yield* childProcessSpawner.spawn(
    ChildProcess.make(
      backendExecutablePath,
      ["keygen", "admin-key", ...credentialArguments],
      processOptions,
    ),
  );
  const adminKey = yield* keyGenerator.stdout.pipe(
    Stream.decodeText(),
    Stream.mkString,
    Effect.map(String.trim),
    Effect.map(Redacted.make),
  );
  const exitCode = yield* keyGenerator.exitCode;
  NodeAssert.equal(exitCode, 0, "Local key generation failed");
  yield* childProcessSpawner.spawn(
    ChildProcess.make(
      backendExecutablePath,
      ["--interface", "127.0.0.1", "--disable-beacon", ...credentialArguments],
      { ...processOptions, stdout: "ignore" },
    ),
  );
  const reportedInstanceName = yield* HttpClient.get(
    `${url}/instance_name`,
  ).pipe(
    Effect.flatMap((response) => response.text),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout("20 seconds"),
  );
  NodeAssert.ok(
    reportedInstanceName === instanceName,
    "Port 3210 is not our backend",
  );
  return adminKey;
});

export const layer = Layer.mergeAll(
  NodeServices.layer,
  SecureRandom.layerWebCrypto,
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.RequestInit, { redirect: "error" }),
    ),
  ),
);
