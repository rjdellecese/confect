import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import * as Convex from "@confect/alchemy/Convex";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { apply } from "alchemy/Apply";
import { onEvent } from "alchemy/Events";
import { provideFreshArtifactStore } from "alchemy/Artifacts";
import * as Drift from "alchemy/Drift";
import * as Plan from "alchemy/Plan";
import { Stack } from "alchemy/Stack";
import type { StackServices } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { inMemoryState } from "alchemy/State";
import type { ResourceState, State } from "alchemy/State";
import type * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as HttpClient from "effect/http/HttpClient";
import type { FileSystem } from "effect/FileSystem";
import type { StandardCommand } from "effect/process/ChildProcess";
import {
  ChildProcessSpawner,
  ExitCode,
  makeHandle,
  ProcessId,
} from "effect/process/ChildProcessSpawner";
import type { ChildProcessHandle } from "effect/process/ChildProcessSpawner";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Digest from "effect/crypto/Digest";
import type { PlatformError } from "effect/PlatformError";

import { httpClient, serve } from "./Fetch.js";

/**
 * A child process that writes nothing and exits with the status that `exitCode`
 * produces, which runs until the process's scope closes.
 */
const silentProcess = (exitCode: Effect.Effect<number, PlatformError>) =>
  Effect.gen(function* () {
    const exitFiber = yield* Effect.forkScoped(exitCode);
    const exited = Fiber.join(exitFiber).pipe(Effect.map(ExitCode));
    return makeHandle({
      pid: ProcessId(0),
      exitCode: exited,
      exitStatus: Effect.map(exited, (code) => ({
        _tag: "Exited" as const,
        code,
      })),
      isRunning: Effect.succeed(true),
      kill: () => Fiber.interrupt(exitFiber),
      stdin: Sink.drain,
      stdout: Stream.empty,
      stderr: Stream.empty,
      all: Stream.empty,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
      unref: Effect.succeed(Effect.void),
    });
  });

export const stackFixture = (
  options: {
    readonly fetch?: (request: Request) => Effect.Effect<Response, unknown>;
    readonly httpClient?: Layer.Layer<HttpClient.HttpClient>;
    readonly run?: (
      command: StandardCommand,
    ) => Effect.Effect<number, PlatformError>;
    readonly spawn?: (
      command: StandardCommand,
    ) => Effect.Effect<ChildProcessHandle, PlatformError, Scope.Scope>;
    readonly config?: Readonly<Record<string, string>>;
    readonly state?: Layer.Layer<State, never, StackServices>;
    readonly fileSystem?: Layer.Layer<FileSystem>;
  } = {},
) => {
  const rows: Record<
    string,
    Record<string, Record<string, ResourceState>>
  > = {};
  const state = options.state ?? inMemoryState(rows);
  const runtime = Layer.mergeAll(
    options.fileSystem ?? NodeFileSystem.layer,
    NodePath.layer,
    SecureRandom.layerWebCrypto,
    Digest.layerWebCrypto,
    ConfigProvider.layer(ConfigProvider.fromUnknown(options.config ?? {})),
    Layer.succeed(Stage, "test"),
    options.httpClient ??
      (options.fetch === undefined
        ? httpClient(() =>
            Promise.reject(new Error("Unexpected HTTP request in test")),
          )
        : serve(options.fetch)),
    Layer.mock(ChildProcessSpawner)({
      spawn: (command) => {
        if (command._tag !== "StandardCommand") {
          return Effect.die("Unexpected child process in test");
        }
        if (options.spawn !== undefined) {
          return options.spawn(command);
        }
        if (options.run !== undefined) {
          return silentProcess(options.run(command));
        }
        return Effect.die("Unexpected child process in test");
      },
    }),
  );
  const compile = <A>(
    body: Effect.Effect<A, Config.ConfigError, Convex.Providers>,
  ) =>
    Stack(
      "Fixture",
      {
        state,
        providers: Convex.providers(),
      },
      body,
    );
  const runInStackRuntime = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const services = yield* Layer.build(runtime);
        return yield* effect.pipe(
          provideFreshArtifactStore,
          Effect.provide(services),
        );
      }),
    );
  const plan = <A>(
    body: Effect.Effect<A, Config.ConfigError, Convex.Providers>,
  ) =>
    compile(body).pipe(
      Effect.flatMap((compiledStack) =>
        Plan.make(compiledStack).pipe(Effect.provide(compiledStack.services)),
      ),
      runInStackRuntime,
    );
  const deploy = <A>(
    body: Effect.Effect<A, Config.ConfigError, Convex.Providers>,
  ) =>
    compile(body).pipe(
      Effect.flatMap((compiledStack) =>
        Plan.make(compiledStack).pipe(
          Effect.flatMap(apply),
          Effect.map((result: unknown) => result),
          Effect.provide(compiledStack.services),
        ),
      ),
      runInStackRuntime,
    );
  const drift = compile(Effect.void).pipe(
    Effect.flatMap((compiledStack) =>
      Effect.succeed(compiledStack).pipe(
        Effect.flatMap(Drift.detect),
        Effect.orDie,
        Effect.provide(compiledStack.services),
      ),
    ),
    runInStackRuntime,
  );
  return { plan, deploy, drift, rows };
};

export const renderStackFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.exit,
    Effect.flatMap((exit) =>
      Exit.isFailure(exit)
        ? exit.cause.pipe(Cause.pretty, Effect.succeed)
        : Effect.die("Expected a failing stack"),
    ),
  );

/**
 * Runs `effect`, recording the output lines that resources note while it
 * applies them.
 */
export const recordOutputNotes =
  (notes: Array<string>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      onEvent((event) =>
        event.type === "apply.resource.note" && event.kind === "output"
          ? Effect.sync(() => {
              notes.push(event.message);
            })
          : Effect.void,
      ),
    );
