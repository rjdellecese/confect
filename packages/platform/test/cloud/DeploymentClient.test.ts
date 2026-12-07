import * as DeploymentClient from "@confect/platform/DeploymentClient";
import * as LogStreamId from "@confect/platform/LogStreamId";
import * as SyncId from "@confect/platform/SyncId";
import * as UsageLimitId from "@confect/platform/UsageLimitId";
import type * as PlatformError from "@confect/platform/PlatformError";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as Schedule from "effect/Schedule";
import type * as ConvexCodes from "../ConvexCodes.js";
import * as Sandbox from "./Sandbox.js";

const usageLimit = {
  metric: "functionCalls",
  window: "day",
  limitType: "disable",
  limit: 1_000_000_000,
  enabled: true,
} as const;

const makeFixture = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const management = yield* Sandbox.managementClient;
  const token = yield* Sandbox.accessToken;
  const teamId = yield* Sandbox.tokenTeamId(management);
  const created = yield* Sandbox.scopedProject(management, teamId, {
    projectName: Sandbox.projectName("deployment"),
    deploymentType: "prod",
  });
  const production = yield* management.getProjectDeployment(created.projectId, {
    defaultProd: true,
  });
  const development = yield* management.createDeployment(created.projectId, {
    type: "dev",
  });
  const { deployKey } = yield* management.createDeployKey(production.name, {
    name: "confect-platform-test",
    allowedActions: ["deployment:env:view"],
  });
  const client = yield* DeploymentClient.make(production.name, token);
  const developmentClient = yield* DeploymentClient.make(
    development.name,
    token,
  );
  // A new deployment answers 404 until Convex has provisioned it.
  const whileProvisioning = {
    schedule: Schedule.spaced("2 seconds"),
    times: 30,
  };
  yield* Effect.retry(client.getDeploymentInfo, whileProvisioning);
  yield* Effect.retry(developmentClient.getDeploymentInfo, whileProvisioning);
  const { usageLimit: existingLimit } =
    yield* client.createUsageLimit(usageLimit);
  const { usageLimit: deletedLimit } = yield* client.createUsageLimit({
    ...usageLimit,
    window: "month",
  });
  yield* client.deleteUsageLimit(deletedLimit.id);
  return {
    now,
    client,
    developmentClient,
    existingLimit,
    deletedLimit,
    withViewOnlyKey: yield* DeploymentClient.make(production.name, deployKey),
    withUnparsableKey: yield* DeploymentClient.make(
      production.name,
      Redacted.make("not-a-deploy-key"),
    ),
    withUndecodableUser: yield* DeploymentClient.make(
      production.name,
      Redacted.make(`${Redacted.value(deployKey)}:!!!`),
    ),
    withEmptyKey: yield* DeploymentClient.make(
      production.name,
      Redacted.make(""),
    ),
  };
});

class Fixture extends Context.Service<
  Fixture,
  Effect.Success<typeof makeFixture>
>()("@confect/platform/test/cloud/DeploymentClient.test/Fixture") {}

const FixtureLayer = Layer.effect(Fixture, makeFixture).pipe(
  Layer.provide(FetchHttpClient.layer),
);

interface Case {
  readonly operation: string;
  readonly code: ConvexCodes.Code;
  readonly when: string;
  readonly run: (
    fixture: Fixture["Service"],
  ) => Effect.Effect<unknown, PlatformError.PlatformError>;
}

const malformedUsageLimitId = UsageLimitId.UsageLimitId.make("nope");
const malformedWebhookId = LogStreamId.LogStreamId("webhook").make("nope");
const webhook = {
  logStreamType: "webhook",
  url: "https://confect-platform-test.example.com/hook",
  format: "json",
} as const;
const s3Export = {
  logStreamType: "s3Export",
  bucket: "confect-platform-test",
  region: "us-east-1",
  roleArn: "arn:aws:iam::123456789012:role/convex/confect-platform-test",
} as const;

const cases: ReadonlyArray<Case> = [
  {
    operation: "getDeploymentInfo",
    code: "MalformedAccessToken",
    when: "the credential can't be parsed",
    run: ({ withUnparsableKey }) => withUnparsableKey.getDeploymentInfo,
  },
  {
    operation: "getDeploymentInfo",
    code: "InvalidHeaderFailure",
    when: "the credential is empty",
    run: ({ withEmptyKey }) => withEmptyKey.getDeploymentInfo,
  },
  {
    operation: "getDeploymentInfo",
    code: "HeaderParseFailure",
    when: "the credential names an undecodable user to act as",
    run: ({ withUndecodableUser }) => withUndecodableUser.getDeploymentInfo,
  },
  {
    operation: "updateEnvironmentVariables",
    code: "OperationNotPermitted",
    when: "the deploy key may only view variables",
    run: ({ withViewOnlyKey }) =>
      withViewOnlyKey.updateEnvironmentVariables({ DENIED: "value" }),
  },
  {
    operation: "pauseDeployment",
    code: "OperationNotPermitted",
    when: "the deploy key may only view variables",
    run: ({ withViewOnlyKey }) => withViewOnlyKey.pauseDeployment,
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvironmentVariableNameInvalid",
    when: "a name has a space",
    run: ({ client }) =>
      client.updateEnvironmentVariables({ "bad name!": "value" }),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvironmentVariableNameTooLong",
    when: "a name has 300 characters",
    run: ({ client }) =>
      client.updateEnvironmentVariables({ [String.repeat(300)("A")]: "value" }),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvironmentVariableValueTooLarge",
    when: "a value is 70000 bytes",
    run: ({ client }) =>
      client.updateEnvironmentVariables({ LARGE: String.repeat(70_000)("v") }),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvironmentVariableValueIsPlaceholder",
    when: "a new variable is set to a secret's placeholder",
    run: ({ client }) =>
      client.updateEnvironmentVariables({ PLACEHOLDER: "[Secret omitted]" }),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvVarNameForbidden",
    when: "the name is one Convex defines",
    run: ({ client }) =>
      client.updateEnvironmentVariables({ CONVEX_SITE_URL: "value" }),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvVarLimitMet",
    when: "the change adds 1200 variables",
    run: ({ client }) =>
      client.updateEnvironmentVariables(
        Record.fromEntries(
          Array.makeBy(1200, (index) => [`MANY_${index}`, "value"]),
        ),
      ),
  },
  {
    operation: "updateEnvironmentVariables",
    code: "EnvVarTotalSizeLimitMet",
    when: "the change adds 80 values of 8000 bytes",
    run: ({ client }) =>
      client.updateEnvironmentVariables(
        Record.fromEntries(
          Array.makeBy(80, (index) => [
            `BIG_${index}`,
            String.repeat(8000)("v"),
          ]),
        ),
      ),
  },
  {
    operation: "listAuditLogEvents",
    code: "AuditLogsTooOld",
    when: "the deployment's plan keeps no audit logs",
    run: ({ client, now }) => client.listAuditLogEvents({ from: now - 60_000 }),
  },
  {
    operation: "listAuditLogEvents",
    code: "LimitOutOfRange",
    when: "the limit is above 100",
    run: ({ client, now }) =>
      client.listAuditLogEvents({ from: now, limit: 100_000 }),
  },
  {
    operation: "listAuditLogEvents",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, now }) =>
      client.listAuditLogEvents({ from: now, cursor: "garbage" }),
  },
  {
    operation: "createUsageLimit",
    code: "DuplicateUsageLimit",
    when: "a limit has the same metric, window, and type",
    run: ({ client }) => client.createUsageLimit(usageLimit),
  },
  {
    operation: "createUsageLimit",
    code: "InvalidUsageLimit",
    when: "the limit is zero",
    run: ({ client }) =>
      client.createUsageLimit({ ...usageLimit, window: "month", limit: 0 }),
  },
  {
    operation: "createUsageLimit",
    code: "UsageLimitWarningNotSupported",
    when: "a warning limit is for a development deployment",
    run: ({ developmentClient }) =>
      developmentClient.createUsageLimit({
        ...usageLimit,
        limitType: "warning",
      }),
  },
  {
    operation: "updateUsageLimit",
    code: "InvalidId",
    when: "the ID is malformed",
    run: ({ client }) =>
      client.updateUsageLimit(malformedUsageLimitId, usageLimit),
  },
  {
    operation: "updateUsageLimit",
    code: "UsageLimitNotFound",
    when: "the limit was deleted",
    run: ({ client, deletedLimit }) =>
      client.updateUsageLimit(deletedLimit.id, usageLimit),
  },
  {
    operation: "updateUsageLimit",
    code: "InvalidUsageLimit",
    when: "the limit is zero",
    run: ({ client, existingLimit }) =>
      client.updateUsageLimit(existingLimit.id, { ...usageLimit, limit: 0 }),
  },
  {
    operation: "deleteUsageLimit",
    code: "InvalidId",
    when: "the ID is malformed",
    run: ({ client }) => client.deleteUsageLimit(malformedUsageLimitId),
  },
  {
    operation: "deleteUsageLimit",
    code: "UsageLimitNotFound",
    when: "the limit was deleted",
    run: ({ client, deletedLimit }) => client.deleteUsageLimit(deletedLimit.id),
  },
  {
    operation: "unpauseDeployment",
    code: "UnpauseDeploymentFailed",
    when: "the deployment is running",
    run: ({ client }) => client.unpauseDeployment,
  },
  {
    operation: "getIntegration",
    code: "InvalidLogStreamId",
    when: "the ID is malformed",
    run: ({ client }) => client.getIntegration(malformedWebhookId),
  },
  {
    operation: "getIntegration",
    code: "LogStreamDoesntExist",
    when: "the ID is another record's",
    run: ({ client, existingLimit }) =>
      client.getIntegration(
        LogStreamId.LogStreamId("webhook").make(existingLimit.id),
      ),
  },
  {
    operation: "updateIntegration",
    code: "InvalidLogStreamId",
    when: "the ID is malformed",
    run: ({ client }) =>
      client.updateIntegration(malformedWebhookId, {
        logStreamType: "webhook",
        url: webhook.url,
      }),
  },
  {
    operation: "deleteIntegration",
    code: "InvalidLogStreamId",
    when: "the ID is malformed",
    run: ({ client }) => client.deleteIntegration(malformedWebhookId),
  },
  {
    operation: "createIntegration",
    code: "LogStreamingNotEnabled",
    when: "the deployment is on the free plan",
    run: ({ client }) => client.createIntegration(webhook),
  },
  {
    operation: "createIntegration",
    code: "StreamingExportNotEnabled",
    when: "an S3 export is for a deployment on the free plan",
    run: ({ client }) => client.createIntegration(s3Export),
  },
  {
    operation: "rotateWebhookSecret",
    code: "LogStreamingNotEnabled",
    when: "the deployment is on the free plan",
    run: ({ client }) => client.rotateWebhookSecret(malformedWebhookId),
  },
  {
    operation: "syncData",
    code: "StreamingExportNotEnabled",
    when: "the deployment is on the free plan",
    run: ({ client }) => client.syncData({}),
  },
  {
    operation: "listActiveSyncs",
    code: "StreamingExportNotEnabled",
    when: "the deployment is on the free plan",
    run: ({ client }) => client.listActiveSyncs(),
  },
  {
    operation: "getActiveSync",
    code: "StreamingExportNotEnabled",
    when: "the deployment is on the free plan",
    run: ({ client }) => client.getActiveSync(SyncId.SyncId.make("missing")),
  },
];

layer(FixtureLayer, { timeout: "3 minutes", excludeTestServices: true })(
  "DeploymentClient",
  (it) => {
    it.effect.each(cases)(
      "fails $operation with $code when $when",
      ({ operation, code, run }) =>
        Effect.gen(function* () {
          const fixture = yield* Fixture;
          yield* run(fixture).pipe(Sandbox.failsWith(operation, code));
        }),
    );

    it.effect("fails updateUsageLimit with DuplicateUsageLimit", () =>
      Effect.gen(function* () {
        const { client } = yield* Fixture;
        const { usageLimit: monthly } = yield* client
          .createUsageLimit({ ...usageLimit, window: "month" })
          .pipe(Sandbox.named("createUsageLimit"));
        yield* client
          .updateUsageLimit(monthly.id, usageLimit)
          .pipe(Sandbox.failsWith("updateUsageLimit", "DuplicateUsageLimit"));
      }),
    );

    it.effect("names every code of the operations that succeed", () =>
      Effect.gen(function* () {
        const { client } = yield* Fixture;
        yield* client.getDeploymentInfo.pipe(
          Sandbox.named("getDeploymentInfo"),
        );
        yield* client.getCurrentUsage.pipe(Sandbox.named("getCurrentUsage"));
        yield* client.listUsageLimits.pipe(Sandbox.named("listUsageLimits"));
        yield* client.getCanonicalUrls.pipe(Sandbox.named("getCanonicalUrls"));
        yield* client.listIntegrations.pipe(Sandbox.named("listIntegrations"));
        yield* client.listEnvironmentVariables.pipe(
          Sandbox.named("listEnvironmentVariables"),
        );
        yield* client
          .updateEnvironmentVariables({ CONFECT_PLATFORM_TEST: "value" })
          .pipe(Sandbox.named("updateEnvironmentVariables"));
        yield* client.pauseDeployment.pipe(Sandbox.named("pauseDeployment"));
        yield* client.unpauseDeployment.pipe(
          Sandbox.named("unpauseDeployment"),
        );
      }),
    );
  },
);
