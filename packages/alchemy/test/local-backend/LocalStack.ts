import { DeploymentClient } from "@confect/platform";
import { assert } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import type { StandardCommand } from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { makeFunctionReference } from "convex/server";
import * as Network from "../fixtures/Network.js";
import { stackFixture } from "../fixtures/StackFixture.js";

/**
 * The services every local-backend test runs with: the shared local backend, a
 * fetch-backed `HttpClient`, and no loggers, so the stack engine's progress
 * events stay out of the output.
 */
export const layer = Layer.mergeAll(
  LocalBackend.layer,
  FetchHttpClient.layer,
  Logger.layer([]),
);

const EnvironmentChanges = Schema.fromJsonString(
  Schema.Struct({
    changes: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        value: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);

/**
 * Reads the variable changes that an `updateEnvironmentVariables` request
 * carries.
 */
export const environmentChanges = (
  request: HttpClientRequest.HttpClientRequest,
) =>
  request.body._tag === "Uint8Array"
    ? Schema.decodeEffect(EnvironmentChanges)(
        new TextDecoder().decode(request.body.body),
      ).pipe(
        Effect.map(({ changes }) => changes),
        Effect.orDie,
      )
    : Effect.die("Expected a JSON environment update");

/**
 * The phase of a `Convex.Code` command: `"deploy"` for `convex deploy`,
 * `"typecheck"` for `convex typecheck`, and `"prepare"` for anything else.
 */
const readEnvironmentVariable = makeFunctionReference<
  "query",
  { readonly name: string },
  string | null
>("groups/environment:read");

export const commandPhase = (command: StandardCommand) =>
  command.args.includes("deploy")
    ? "deploy"
    : command.args.includes("typecheck")
      ? "typecheck"
      : "prepare";

/**
 * A test's view of the shared local backend. Its variables have names unique to
 * the test, which every helper takes by label, and they are unset when the
 * test's scope closes.
 */
export const sandbox = Effect.gen(function* () {
  const localBackend = yield* LocalBackend.LocalBackend;
  const httpClient = yield* HttpClient.HttpClient;
  const nodeServices = yield* Layer.build(NodeServices.layer);
  const childProcessSpawner = Context.get(nodeServices, ChildProcessSpawner);
  const network = Network.make();
  const deploymentClient = yield* DeploymentClient.make(
    localBackend.url,
    localBackend.adminKey,
  );
  const variablePrefix = `ALCHEMY_TEST_${String.toUpperCase(
    String.slice(0, 8)(SecureRandom.uuidV4Unsafe()),
  )}_`;
  const variableName = (label: string) => `${variablePrefix}${label}`;
  const variableLabel = (name: string) =>
    String.startsWith(variablePrefix)(name)
      ? String.slice(variablePrefix.length)(name)
      : name;
  const variables = deploymentClient.listEnvironmentVariables.pipe(
    Effect.map(({ environmentVariables }) =>
      pipe(
        environmentVariables,
        Record.filterMap((value, name) =>
          String.startsWith(variablePrefix)(name)
            ? value.pipe(Redacted.value, Result.succeed)
            : Result.failVoid,
        ),
        Record.mapKeys(variableLabel),
      ),
    ),
  );
  const setVariables = (
    changes: Readonly<globalThis.Record<string, string | null>>,
  ) =>
    deploymentClient.updateEnvironmentVariables(
      Record.mapKeys(changes, variableName),
    );
  yield* Effect.addFinalizer(() =>
    variables.pipe(
      Effect.flatMap((testVariables) =>
        Record.isEmptyRecord(testVariables)
          ? Effect.void
          : setVariables(Record.map(testVariables, () => null)),
      ),
      Effect.orDie,
    ),
  );
  return {
    ...localBackend,
    network,
    /**
     * The local backend as a resource's self-hosted target.
     */
    target: {
      selfHostedUrl: localBackend.url,
      adminKey: localBackend.adminKey,
    },
    /**
     * A deployment client for changes and checks outside the stack. Its
     * requests bypass `network`.
     */
    deploymentClient,
    variableName,
    /**
     * The values of the test's variables, by label.
     */
    variables,
    /**
     * Checks that the test's variables, by label, have exactly the expected
     * values.
     */
    expectVariables: (expected: Readonly<globalThis.Record<string, string>>) =>
      variables.pipe(
        Effect.map((actual) => assert.deepStrictEqual(actual, expected)),
      ),
    /**
     * Sets or, with `null`, unsets the test's variables, by label.
     */
    setVariables,
    /**
     * Reads one of the test's variables, by label, through the fixture's
     * `groups/environment:read` query, as the deployed functions see it.
     */
    readFromFunctions: (label: string) =>
      Effect.promise(() =>
        localBackend.client.query(readEnvironmentVariable, {
          name: variableName(label),
        }),
      ),
    /**
     * Records each environment write that Convex accepted, as `write LABEL` or
     * `unset LABEL`.
     */
    recordVariableWrites: (log: Array<string>) =>
      network.on("updateEnvironmentVariables", (forward, request) =>
        forward.pipe(
          Effect.tap((response) =>
            response.status === 200
              ? environmentChanges(request).pipe(
                  Effect.map((changes) =>
                    log.push(
                      ...Array.map(
                        changes,
                        (change) =>
                          `${change.value === null ? "unset" : "write"} ${variableLabel(change.name)}`,
                      ),
                    ),
                  ),
                )
              : Effect.void,
          ),
        ),
      ),
    /**
     * Spawns each command for real after recording its phase in `log`.
     */
    runCommands: (log: Array<string>) => (command: StandardCommand) =>
      Effect.sync(() => log.push(commandPhase(command))).pipe(
        Effect.andThen(childProcessSpawner.spawn(command)),
      ),
    /**
     * A stack fixture that reaches the local backend through `network`.
     */
    stackFixture: (
      options: Omit<
        NonNullable<Parameters<typeof stackFixture>[0]>,
        "httpClient"
      > = {},
    ) =>
      stackFixture({
        ...options,
        httpClient: Layer.succeed(
          HttpClient.HttpClient,
          network.intercept(httpClient),
        ),
      }),
  };
});

/**
 * A test's view of the shared local backend.
 */
export type Sandbox = Effect.Success<typeof sandbox>;
