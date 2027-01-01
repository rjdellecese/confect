import type { Artifact } from "@confect/bundle";
import * as Convex from "@distilled.cloud/convex";
import * as Functions from "@distilled.cloud/convex/unstable/functions";
import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Telemetry from "@distilled.cloud/core/telemetry";
import * as Array from "effect/Array";
import * as Brand from "effect/Brand";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as Deployment from "../Deployment";
import * as PushError from "./PushError";
import * as PushRequest from "./PushRequest";

/**
 * @internal
 */
export type AdminKey = Redacted.Redacted<string> &
  Brand.Brand<"@confect/deploy/AdminKey">;

/**
 * @internal
 */
export const AdminKey = Brand.nominal<AdminKey>();

interface Target {
  readonly url: Deployment.Origin;
  readonly adminKey: AdminKey;
}

const onDeployment =
  (target: Target) =>
  <A, E>(operation: Effect.Effect<A, E, Functions.ConvexOpContext>) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const context = yield* Layer.build(
        Layer.mergeAll(
          ResponseValidation.additionalProperties,
          Convex.fromDeployment({ url: target.url }),
          FetchHttpClient.layer,
        ),
      );
      return yield* operation.pipe(
        Convex.Retry.none,
        Effect.updateService(HttpClient.HttpClient, (client) =>
          client.pipe(
            HttpClient.withScope,
            HttpClient.transformResponse(Scope.provide(scope)),
            HttpClient.filterStatus(
              (status) => status === 200 || status === 400 || status === 409,
            ),
          ),
        ),
        Effect.provideContext(context),
      );
    }).pipe(
      Effect.scoped,
      Effect.provideService(Telemetry.Debug, undefined),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.withTracerEnabled(false),
    );

const rejectionStatus = (error: unknown) =>
  HttpClientError.isHttpClientError(error) &&
  error.reason._tag === "StatusCodeError"
    ? error.reason.response.status
    : Match.value(error).pipe(
        Match.when({ _tag: "Conflict" }, () => 409),
        Match.whenOr(
          { _tag: "BadRequest" },
          { _tag: "BadAdminKey" },
          { _tag: "MalformedAccessToken" },
          { _tag: "OperationNotPermitted" },
          { _tag: "InvalidConfig" },
          { _tag: "BadJsonBody" },
          { _tag: "AuthConfigMissingEnvironmentVariable" },
          { _tag: "PushMessageTooLong" },
          () => 400,
        ),
        Match.orElse(() => undefined),
      );

const beforeCommit =
  (stage: PushError.TransportError["stage"]) => (error: unknown) => {
    const status = rejectionStatus(error);
    if (status !== undefined && status >= 400) {
      return PushError.RequestRejectedError.make({ stage, status });
    }
    return HttpClientError.isHttpClientError(error) && status === undefined
      ? PushError.TransportError.make({ stage })
      : PushError.InvalidResponseError.make({ stage });
  };

const timeout = (stage: PushError.TimeoutError["stage"]) =>
  Effect.timeoutOrElse({
    duration: stage === "schema" ? "10 minutes" : "2 minutes",
    orElse: () => Effect.fail(PushError.TimeoutError.make({ stage })),
  });

/**
 * @internal
 */
export const evaluate = Effect.fnUntraced(function* (
  target: Target,
  artifact: Artifact.Artifact,
) {
  const request = yield* Effect.fromResult(
    PushRequest.fromArtifact(artifact, target.adminKey),
  );
  const { schemaChange } = yield* Functions.evaluatePush(request).pipe(
    Effect.mapError(beforeCommit("evaluate")),
    timeout("evaluate"),
    onDeployment(target),
  );
  if (!PushRequest.matchesSchemaChange(artifact.contents, schemaChange)) {
    return yield* PushError.InvalidResponseError.make({ stage: "evaluate" });
  }
  const { indexDiffs } = schemaChange;
  const indexChanges =
    indexDiffs === undefined
      ? null
      : Array.reduce(
          Record.values(indexDiffs),
          { added: 0, removed: 0 },
          (total, diff) => ({
            added: total.added + (diff?.addedIndexes.length ?? 0),
            removed: total.removed + (diff?.removedIndexes.length ?? 0),
          }),
        );
  return { digest: artifact.digest, indexChanges };
});

type State = Data.TaggedEnum<{
  Staged: { readonly startPush: Functions.StartPushResponse };
  Validated: { readonly startPush: Functions.StartPushResponse };
}>;
const State = Data.taggedEnum<State>();

const checkStartBody = HttpClient.tap((response) =>
  response.status !== 200
    ? Effect.void
    : response.text.pipe(
        Effect.filterOrFail(
          PushRequest.canForwardEnvironment,
          () =>
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.DecodeError({
                request: response.request,
                response,
                cause: PushError.InvalidResponseError.make({ stage: "start" }),
              }),
            }),
        ),
        Effect.asVoid,
      ),
);

const stage = Effect.fnUntraced(function* (
  request: Functions.StartPushRequest,
  contents: Artifact.Contents,
) {
  const startPush = yield* Functions.startPush(request).pipe(
    Effect.updateService(HttpClient.HttpClient, checkStartBody),
    Effect.mapError((error) =>
      HttpClientError.isHttpClientError(error) &&
      error.reason._tag === "DecodeError" &&
      PushError.InvalidResponseError.is(error.reason.cause)
        ? error.reason.cause
        : beforeCommit("start")(error),
    ),
    timeout("start"),
  );
  if (!PushRequest.matchesStart(contents, startPush)) {
    return yield* PushError.InvalidResponseError.make({ stage: "start" });
  }
  return State.Staged({ startPush });
});

const validate = Effect.fnUntraced(function* (
  adminKey: AdminKey,
  { startPush }: Data.TaggedEnum.Value<State, "Staged">,
) {
  const status = yield* Functions.waitForSchema({
    adminKey,
    schemaChange: startPush.schemaChange,
    timeoutMs: 10_000,
  }).pipe(
    Effect.mapError((error) =>
      Match.value(error).pipe(
        Match.when({ _tag: "Conflict", body: { code: "RaceDetected" } }, () =>
          PushError.InvalidatedError.make({ stage: "schema" }),
        ),
        Match.orElse(beforeCommit("schema")),
      ),
    ),
    Effect.filterOrFail(
      (response) =>
        PushRequest.matchesSchemaStatus(startPush.schemaChange, response),
      () => PushError.InvalidResponseError.make({ stage: "schema" }),
    ),
    Effect.repeat({
      schedule: Schedule.spaced("250 millis"),
      while: (response) => response.type === "inProgress",
    }),
    timeout("schema"),
  );
  return yield* Match.value(status.type).pipe(
    Match.when("complete", () =>
      Effect.succeed(State.Validated({ startPush })),
    ),
    Match.when("failed", () =>
      Effect.fail(PushError.SchemaValidationError.make({})),
    ),
    Match.when("raceDetected", () =>
      Effect.fail(PushError.InvalidatedError.make({ stage: "schema" })),
    ),
    Match.when("inProgress", () =>
      Effect.fail(PushError.TimeoutError.make({ stage: "schema" })),
    ),
    Match.exhaustive,
  );
});

const finish = Effect.fnUntraced(function* (
  adminKey: AdminKey,
  { contents, digest }: Artifact.Artifact,
  { startPush }: Data.TaggedEnum.Value<State, "Validated">,
) {
  const unknownOutcome = () =>
    PushError.UnknownCommitOutcomeError.make({ digest });
  const confirmation = yield* Functions.finishPush({
    adminKey,
    startPush,
    dryRun: false,
  }).pipe(
    Effect.mapError((error) => {
      if (
        error._tag === "RaceDetected" ||
        error._tag === "SchemaAlreadyOverwritten"
      ) {
        return PushError.InvalidatedError.make({ stage: "finish" });
      }
      const status = rejectionStatus(error);
      return status !== undefined &&
        status >= 400 &&
        status < 500 &&
        status !== 408
        ? PushError.RequestRejectedError.make({ stage: "finish", status })
        : unknownOutcome();
    }),
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.fail(unknownOutcome()),
    }),
    Effect.uninterruptible,
  );
  if (!PushRequest.matchesFinish(contents, startPush, confirmation)) {
    return yield* unknownOutcome();
  }
  return { digest };
});

/**
 * @internal
 */
export const commit = Effect.fnUntraced(function* (
  target: Target,
  artifact: Artifact.Artifact,
) {
  const request = yield* Effect.fromResult(
    PushRequest.fromArtifact(artifact, target.adminKey),
  );
  return yield* Effect.gen(function* () {
    const staged = yield* stage(request, artifact.contents);
    const validated = yield* validate(target.adminKey, staged);
    return yield* finish(target.adminKey, artifact, validated);
  }).pipe(
    Effect.retry({
      while: (error) => PushError.InvalidatedError.is(error),
      times: 1,
    }),
    onDeployment(target),
  );
});
