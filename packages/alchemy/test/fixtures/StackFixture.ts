import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import { Convex } from "@confect/alchemy";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { apply } from "alchemy/Apply";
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
} from "effect/process/ChildProcessSpawner";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Digest from "effect/crypto/Digest";
import type { PlatformError } from "effect/PlatformError";

import { httpClient, serve } from "./Fetch.js";

export const stackFixture = (
  options: {
    readonly fetch?: (request: Request) => Effect.Effect<Response, unknown>;
    readonly httpClient?: Layer.Layer<HttpClient.HttpClient>;
    readonly run?: (
      command: StandardCommand,
    ) => Effect.Effect<number, PlatformError>;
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
      exitCode: (command) => {
        if (command._tag !== "StandardCommand" || options.run === undefined) {
          return Effect.die("Unexpected child process in test");
        }
        return options.run(command).pipe(Effect.map(ExitCode));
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
