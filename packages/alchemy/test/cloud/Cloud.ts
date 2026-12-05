import { Convex } from "@confect/alchemy";
import type * as ProjectId from "@confect/platform/ProjectId";
import * as Test from "@alchemy.run/test/Vitest";
import * as Drift from "alchemy/Drift";
import type { Input } from "alchemy/Input";
import type * as Plan from "alchemy/Plan";
import { State } from "alchemy/State";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import { beforeEach, inject } from "vitest";
import * as Network from "../fixtures/Network.js";
import * as OutOfBand from "./OutOfBand.js";

declare module "vitest" {
  export interface ProvidedContext {
    readonly cloudRunId: string;
  }
}

/**
 * The project IDs that a scratch stack's state records for its `Convex.Project`
 * resources.
 */
const stackProjectIds = (stack: Pick<Stack, "name" | "stage">) =>
  Effect.gen(function* () {
    const state = yield* yield* State;
    const fullyQualifiedNames = yield* state.list({
      stack: stack.name,
      stage: stack.stage,
    });
    const resourceStates = yield* Effect.forEach(
      fullyQualifiedNames,
      (fullyQualifiedName) =>
        state.get({
          stack: stack.name,
          stage: stack.stage,
          fqn: fullyQualifiedName,
        }),
      { concurrency: 1 },
    );
    return Array.filterMap(resourceStates, (resourceState) =>
      Predicate.hasProperty(resourceState, "resourceType") &&
      resourceState.resourceType === Convex.Project.Type &&
      Predicate.hasProperty(resourceState, "attr") &&
      Predicate.hasProperty(resourceState.attr, "projectId")
        ? Result.succeed(resourceState.attr.projectId as ProjectId.ProjectId)
        : Result.failVoid,
    );
  });

/**
 * A test's view of Convex outside its scratch stack: a management client that
 * bypasses `network`, the access token's team, and project names unique to the
 * test. When the test's scope closes, the sandbox deletes every project named
 * with the test's prefix and every project that the scratch stack's state still
 * records, even when the test failed.
 */
const makeSandbox = (stack: Stack, network: Network.Network) =>
  Effect.gen(function* () {
    const managementClient = yield* OutOfBand.managementClient;
    const httpClient = yield* HttpClient.HttpClient;
    const interceptedManagementClient = yield* OutOfBand.managementClient.pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        network.intercept(httpClient),
      ),
    );
    const teamId = yield* OutOfBand.tokenTeamId(managementClient);
    const namePrefix = `${OutOfBand.projectNamePrefix}-${inject("cloudRunId")}-${stack.stage}-${OutOfBand.randomId(6)}`;
    yield* Effect.addFinalizer(() =>
      stackProjectIds(stack).pipe(
        Effect.flatMap((projectIds) =>
          Effect.forEach(
            projectIds,
            (projectId) => OutOfBand.deleteProject(managementClient, projectId),
            { concurrency: 1, discard: true },
          ),
        ),
        Effect.andThen(
          OutOfBand.deleteProjectsNamed(managementClient, teamId, namePrefix),
        ),
        OutOfBand.retryInternalServerError,
        Effect.orDie,
      ),
    );
    return {
      teamId,
      network,
      /**
       * A management client for changes and checks outside the stack. Its
       * requests bypass `network`.
       */
      managementClient,
      /**
       * A management client whose requests go through `network`, as the
       * providers' requests do.
       */
      interceptedManagementClient,
      /**
       * A project name unique to this test.
       */
      projectName: (label: string) => `${namePrefix}-${label}`,
    };
  });

/**
 * A test's view of Convex outside its scratch stack.
 */
export type Sandbox = Effect.Success<ReturnType<typeof makeSandbox>>;

/**
 * The requests among `calls` that change something in Convex.
 */
export const mutations = (calls: ReadonlyArray<Network.Operation>) =>
  Array.filter(calls, (operation) =>
    /^(create|update|delete)/u.test(operation),
  );

/**
 * How many of `calls` are `operation`.
 */
export const countCalls = (
  calls: ReadonlyArray<Network.Operation>,
  operation: Network.Operation,
) =>
  Array.filter(calls, (calledOperation) => calledOperation === operation)
    .length;

/**
 * The planned action of each resource in `plan`, by logical ID.
 */
export const plannedActions = (plan: {
  readonly resources: Readonly<Record<string, { readonly action: string }>>;
}) => Record.map(plan.resources, (plannedResource) => plannedResource.action);

/**
 * The state that a scratch stack persists for `fullyQualifiedName`.
 */
export const persisted = (
  stack: Pick<Stack, "name" | "stage">,
  fullyQualifiedName: string,
) =>
  Effect.gen(function* () {
    const state = yield* yield* State;
    return yield* state.get({
      stack: stack.name,
      stage: stack.stage,
      fqn: fullyQualifiedName,
    });
  });

/**
 * Calls a provider's optional `read`, which every Convex provider with a remote
 * identity implements.
 */
export const readThrough =
  <ReadInput, A, R>(provider: {
    readonly read?:
      | ((input: ReadInput) => Effect.Effect<A, Error, R>)
      | undefined;
  }) =>
  (input: ReadInput) =>
    provider.read === undefined
      ? Effect.die("The provider implements no read")
      : provider.read(input);

/**
 * Calls a provider's optional `diff`, which every Convex provider implements.
 */
export const diffThrough =
  <DiffInput, A, R>(provider: {
    readonly diff?:
      | ((input: DiffInput) => Effect.Effect<A, Error, R>)
      | undefined;
  }) =>
  (input: DiffInput) =>
    provider.diff === undefined
      ? Effect.die("The provider implements no diff")
      : provider.diff(input);

/**
 * Calls a provider's `reconcile`, which fails with an `Error` that Alchemy
 * types as `any`.
 */
export const reconcileThrough =
  <ReconcileInput, A, R>(provider: {
    readonly reconcile: (input: ReconcileInput) => Effect.Effect<A, Error, R>;
  }) =>
  (input: ReconcileInput) =>
    provider.reconcile(input);

/**
 * Calls a provider's `delete`, which fails with an `Error` that Alchemy types
 * as `any`.
 */
export const deleteThrough =
  <DeleteInput, R>(provider: {
    readonly delete: (input: DeleteInput) => Effect.Effect<void, Error, R>;
  }) =>
  (input: DeleteInput) =>
    provider.delete(input);

/**
 * A test's scratch stack. Alchemy fails a deploy, plan, or destroy with an
 * `Error`, which `@alchemy.run/test` types as `any`, and a deploy of a stack
 * without outputs succeeds with `undefined`, which it types as `never`.
 */
export interface Stack {
  readonly name: string;
  readonly stage: string;
  readonly deploy: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<[A] extends [void] ? void : Input.Resolve<A>, Error>;
  readonly plan: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<Plan.Plan<A>, Error>;
  readonly destroy: (options?: {
    readonly include?: never;
    readonly exclude?: never;
  }) => Effect.Effect<void, Error>;
}

interface DriftApi {
  readonly detect: (
    stack: Pick<Stack, "name" | "stage">,
  ) => Effect.Effect<Drift.DriftResult, Error, State>;
  readonly repair: (
    stack: Pick<Stack, "name" | "stage">,
  ) => Effect.Effect<Drift.DriftResult, Error, State>;
}

/**
 * Alchemy's drift detection and repair, which fail with an `Error` that
 * `alchemy/Drift` types as `any`.
 */
export const drift: DriftApi = Drift;

/**
 * The real responses that Convex sometimes gives a request and not the same
 * request a moment later: a 500 from `updateProject`, and a 503 from a deleted
 * deployment, which otherwise answers 404.
 */
const transientStatuses: Partial<Record<Network.Operation, number>> = {
  updateProject: 500,
  updateEnvironmentVariables: 503,
};

type ConvexResponse = Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError
>;

const sendUntilSettled = (
  send: ConvexResponse,
  transientStatus: number,
  retriesLeft: number,
): ConvexResponse =>
  send.pipe(
    Effect.filterOrElse(
      (response) => response.status !== transientStatus || retriesLeft === 0,
      () =>
        Effect.sleep("2 seconds").pipe(
          Effect.andThen(
            sendUntilSettled(send, transientStatus, retriesLeft - 1),
          ),
        ),
    ),
  );

/**
 * Sends a request whose response has one of the {@link transientStatuses} again,
 * up to five times two seconds apart, so that the providers and a test's
 * network handlers see Convex's settled answer. A handler that answers without
 * sending the request is unaffected.
 */
const settleTransientResponses = HttpClient.transform(
  (send: ConvexResponse, request: HttpClientRequest.HttpClientRequest) =>
    Option.match(
      Option.flatMap(Network.identifyOperation(request), (operation) =>
        Option.fromNullishOr(transientStatuses[operation]),
      ),
      {
        onNone: () => send,
        onSome: (transientStatus) => sendUntilSettled(send, transientStatus, 5),
      },
    ),
);

/**
 * Makes a test file's Alchemy test API, whose scratch stacks reach Convex
 * through one {@link Network.Network}, and a `sandbox` for out-of-band calls.
 * The network forgets its calls and handlers before each test.
 */
export const make = () => {
  const network = Network.make();
  const { test } = Test.make({
    providers: Convex.providers().pipe(
      Layer.provide(
        Layer.effect(
          HttpClient.HttpClient,
          Effect.map(HttpClient.HttpClient, (httpClient) =>
            network.intercept(settleTransientResponses(httpClient)),
          ),
        ),
      ),
    ),
  });
  beforeEach(() => network.reset());
  return {
    test: {
      /**
       * Registers a test that gets its own scratch stack.
       */
      provider: <E, R>(
        name: string,
        body: (stack: Stack) => Effect.Effect<void, E, R>,
        timeout?: number,
      ) =>
        test.provider(
          name,
          (scratchStack) => body(scratchStack as Stack),
          timeout,
        ),
    },
    sandbox: (stack: Stack) => makeSandbox(stack, network),
  };
};
