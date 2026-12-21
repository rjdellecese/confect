import * as NodeAssert from "node:assert/strict";
import * as NodeServices from "@effect/platform-node/NodeServices";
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
  const binary = path.resolve(executablePath);
  const directory = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-backend-",
  });
  const suffix = yield* random.randomBytes(8);
  const instanceName = `proof-${Hex.encode(suffix)}`;
  const secret = yield* random.randomBytes(32);
  const credentials = [
    "--instance-name",
    instanceName,
    "--instance-secret",
    Redacted.make(Hex.encode(secret)),
  ];
  const options = {
    ...isolatedProcessOptions(directory, path),
    stderr: "ignore",
  } as const;
  const keyGenerator = yield* childProcessSpawner.spawn(
    ChildProcess.make(binary, ["keygen", "admin-key", ...credentials], options),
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
      binary,
      ["--interface", "127.0.0.1", "--disable-beacon", ...credentials],
      { ...options, stdout: "ignore" },
    ),
  );
  const name = yield* HttpClient.get(`${url}/instance_name`).pipe(
    Effect.flatMap((response) => response.text),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout("20 seconds"),
  );
  NodeAssert.ok(name === instanceName, "Port 3210 is not our backend");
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
