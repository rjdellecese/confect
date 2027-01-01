import * as TimestampMillis from "@confect/platform/TimestampMillis";
import * as Api from "../src/internal/_generated/DeploymentApi";
import { SyncCursor } from "@confect/platform";
import type { DeploymentApi } from "@confect/platform";
import * as DeploymentClient from "@confect/platform/DeploymentClient";
import * as PlatformError from "@confect/platform/PlatformError";
import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as LogStreamId from "@confect/platform/LogStreamId";
import type * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as SyncId from "@confect/platform/SyncId";
import * as UsageLimitId from "@confect/platform/UsageLimitId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import { vi } from "vitest";
import * as ClockStub from "./ClockStub";
import * as ConvexCodes from "./ConvexCodes";
import * as FetchStub from "./FetchStub";

type Fetch = FetchStub.Fetch;

const token = Redacted.make("test-deployment-key");

const connect = (
  fetch: FetchStub.Fetch,
  address = "test-123",
  credential = token,
  options?: DeploymentClient.Options,
) =>
  DeploymentClient.make(address, credential, options).pipe(
    Effect.provideServiceEffect(HttpClient.HttpClient, FetchStub.make(fetch)),
  );

it.effect.each([
  { address: "http-otter-123", base: "https://http-otter-123.convex.cloud" },
  {
    address: "https://test-123.eu-west-1.convex.cloud/",
    base: "https://test-123.eu-west-1.convex.cloud",
  },
  {
    address: "http://localhost:3210/prefix/",
    base: "http://localhost:3210/prefix",
  },
])("resolves the deployment base $address", ({ address, base }) =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>((_request: Request) =>
      Promise.resolve(new Response(null)),
    );
    const client = yield* connect(fetch, address);
    yield* client.pauseDeployment;
    const [[request]] = fetch.mock.calls;
    expect(request.url).toBe(`${base}/api/v1/pause_deployment`);
    expect(request.redirect).toBe("manual");
  }),
);

it.effect(
  "fails the request without sending a wiped deployment credential",
  () =>
    Effect.gen(function* () {
      const credential = Redacted.make("test-forgotten-key");
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
      const client = yield* connect(fetch, "test-123", credential);
      Redacted.wipeUnsafe(credential);
      const error = yield* Effect.flip(client.pauseDeployment);
      expect(error).toMatchObject({
        _tag: "InvalidRequest",
        operation: "pauseDeployment",
      });
      expect(fetch).not.toHaveBeenCalled();
    }),
);
const Json = Schema.fromJsonString(Schema.Unknown);

it.effect("keeps a redirected write and echoed body out of diagnostics", () =>
  Effect.gen(function* () {
    const secret = "synthetic-value";
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(
        Response.json(
          { code: secret, message: "echoed " + secret },
          { status: 307, headers: { location: "https://other.example.test" } },
        ),
      ),
    );
    const client = yield* connect(fetch);
    const error = yield* Effect.flip(
      client.updateEnvironmentVariables({ TOKEN: Redacted.make(secret) }),
    );
    expect(error).toMatchObject({ _tag: "HttpError", status: 307 });
    const serialized = yield* Schema.encodeEffect(Json)(error);
    expect(`${serialized} ${error.message} ${error.stack}`).not.toContain(
      secret,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0].redirect).toBe("manual");
  }),
);

it.effect(
  "rejects a missing environment lookup before dispatching any changes",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(Response.json({ environmentVariables: {} })),
      );
      const client = yield* connect(fetch);
      const { environmentVariables } = yield* client.listEnvironmentVariables;
      const failure = yield* Effect.flip(
        client.updateEnvironmentVariables({
          OTHER: null,
          TOKEN: environmentVariables.TOKEN,
        }),
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(PlatformError.InvalidRequest.is(failure)).toBe(true);
    }),
);

it.effect.each([200, 204])(
  "accepts an empty %i after an environment write without replaying it",
  (status) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(null, { status })),
      );
      const client = yield* connect(fetch);
      const updated = yield* client.updateEnvironmentVariables({
        TOKEN: "synthetic-value",
      });
      expect(updated).toBeUndefined();
      expect(fetch).toHaveBeenCalledTimes(1);
    }),
);

it.effect.each(["null", "{}", "bad json"])(
  "rejects malformed nonempty environment reports: %s",
  (body) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(body)));
      const client = yield* connect(fetch);
      const failure = yield* Effect.flip(
        client.updateEnvironmentVariables({ TOKEN: "synthetic-value" }),
      );
      expect(PlatformError.InvalidResponse.is(failure)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
    }),
);

it.effect.each([[], ["OTHER"], ["TOKEN", "TOKEN"]])(
  "rejects uncorrelated environment changes: %j",
  (names) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(
          Response.json({
            changes: Array.map(names, (name) => ({
              name,
              before: null,
              after: {},
              valueChanged: true,
            })),
          }),
        ),
      );
      const client = yield* connect(fetch);
      const error = yield* Effect.flip(
        client.updateEnvironmentVariables({ TOKEN: "synthetic-value" }),
      );
      expect(PlatformError.InvalidResponse.is(error)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
    }),
);
const selection = {
  default: "included",
  components: {
    "": {
      default: "excluded",
      tables: {
        posts: { default: "excluded" },
        users: {
          default: "included",
          columns: {
            _id: "included",
            ssn: "excluded",
            ["__proto__"]: "excluded",
          },
        },
        constructor: "excluded",
      },
    },
    ["__proto__"]: "excluded",
  },
} as const;
const wireSelection = {
  _other: "included",
  "": {
    _other: "excluded",
    posts: { _other: "excluded" },
    users: {
      _other: "included",
      _id: "included",
      ssn: "excluded",
      ["__proto__"]: "excluded",
    },
    constructor: "excluded",
  },
  ["__proto__"]: "excluded",
} as const;
const exportSelection = {
  default: "included",
  components: {
    "": {
      default: "excluded",
      tables: { users: { default: "included" }, constructor: "excluded" },
    },
    ["__proto__"]: "excluded",
  },
} as const;
const wireExportSelection = {
  _other: "included",
  "": {
    _other: "excluded",
    users: { _other: "included" },
    constructor: "excluded",
  },
  ["__proto__"]: "excluded",
} as const;
const withTables = <T>(tables: T) =>
  ({
    default: "included",
    components: { "": { default: "included", tables } },
  }) as const;
const withColumns = <T>(columns: T) =>
  withTables({ users: { default: "excluded", columns } } as const);
const limit = {
  metric: "functionCalls",
  window: "day",
  limitType: "warning",
  limit: 1000,
  enabled: true,
} satisfies DeploymentApi.UsageLimitConfigRequest;

const usageLimitId = UsageLimitId.UsageLimitId.make("first");

it.effect.each([2 ** 53, 0, 1.5, Number.NaN])(
  "rejects an unreadable usage limit of %s before either write",
  (value) =>
    Effect.gen(function* () {
      const body = {
        ...limit,
        limitType: "disable",
        enabled: false,
        limit: value,
      } satisfies DeploymentApi.UsageLimitConfigRequest;
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(
          Response.json({ usageLimit: { ...body, id: usageLimitId } }),
        ),
      );
      const client = yield* connect(fetch);
      const create = yield* Effect.flip(client.createUsageLimit(body));
      const update = yield* Effect.flip(
        client.updateUsageLimit(usageLimitId, body),
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(create).toMatchObject({
        _tag: "InvalidRequest",
        operation: "createUsageLimit",
      });
      expect(update).toMatchObject({
        _tag: "InvalidRequest",
        operation: "updateUsageLimit",
      });
    }),
);

it.effect(
  "posts a usage limit to the regional deployment, not the management host",
  () =>
    Effect.gen(function* () {
      const deployment = "https://test-123.eu-west-1.convex.cloud";
      const response = { usageLimit: { ...limit, id: "first" } };
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(Response.json(response)),
      );
      const context = yield* Layer.build(
        DeploymentClient.layer(deployment, token).pipe(
          Layer.provide(FetchStub.layer(fetch)),
        ),
      );
      const client = Context.get(context, DeploymentClient.DeploymentClient);
      const options = {
        baseUrl: "https://other.example.test",
        headers: { Authorization: "unexpected" },
      };
      // @ts-expect-error Extra arguments from JavaScript cannot override the authenticated transport.
      const update = client.updateUsageLimit(usageLimitId, limit, options);
      expectTypeOf(update).toEqualTypeOf<
        Effect.Effect<
          DeploymentApi.UsageLimitResponse,
          | PlatformError.DeploymentRequestFailure
          | PlatformError.InvalidUsageLimitId
          | PlatformError.UsageLimitNotFound
          | PlatformError.DuplicateUsageLimit
          | PlatformError.InvalidUsageLimit
          | PlatformError.UsageLimitWarningNotSupported
          | PlatformError.UsageLimitBelowCurrentUsage
        >
      >();
      const result = yield* update;
      expect(result).toEqual(response);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [[request]] = fetch.mock.calls;
      expect(request.method).toBe("POST");
      expect(request.url).toBe(deployment + "/api/v1/update_usage_limit/first");
      expect(request.headers.get("Authorization")).toBe(
        "Convex test-deployment-key",
      );
      expect(request.headers.get("Content-Type")).toBe("application/json");
      const body: unknown = yield* Effect.promise(() => request.json());
      expect(body).toEqual(limit);
    }),
);

it.effect.each([200, 204])(
  "returns no value for an empty %i on a bare deployment name",
  (status) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(new Response(null, { status })),
      );
      const client = yield* connect(fetch);
      const pause = client.pauseDeployment;
      expectTypeOf<Effect.Success<typeof pause>>().not.toBeNever();
      expectTypeOf<Effect.Success<typeof pause>>().toExtend<void>();
      expect(fetch).not.toHaveBeenCalled();
      const result = yield* pause;
      expect(result).toBeUndefined();
      yield* pause;
      expect(fetch).toHaveBeenCalledTimes(2);
      const [[request]] = fetch.mock.calls;
      expect(request.url).toBe(
        "https://test-123.convex.cloud/api/v1/pause_deployment",
      );
    }),
);

it.effect("aborts an in-flight HTTP request when the owning scope closes", () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<AbortSignal>();
    const client = yield* connect((request) => {
      const pending = Promise.withResolvers<Response>();
      request.signal.addEventListener(
        "abort",
        () => pending.reject(request.signal.reason),
        { once: true },
      );
      Deferred.doneUnsafe(entered, Effect.succeed(request.signal));
      return pending.promise;
    });
    const pendingRequest = yield* Effect.gen(function* () {
      const fiber = yield* client.getCanonicalUrls.pipe(Effect.forkScoped);
      const signal = yield* Deferred.await(entered);
      expect(signal.aborted).toBe(false);
      return { fiber, signal };
    }).pipe(Effect.scoped);
    expect(pendingRequest.signal.aborted).toBe(true);
    const exit = yield* Fiber.await(pendingRequest.fiber);
    expect(Exit.hasInterrupts(exit)).toBe(true);
  }),
);

const checkDeploymentRequestTypes = (client: DeploymentClient.Service) => {
  expectTypeOf(selection).toExtend<DeploymentClient.Selection>();
  const reserved = { _other: "excluded" } as const;
  expectTypeOf({
    default: "included",
    components: reserved,
  } as const).not.toExtend<DeploymentClient.Selection>();
  expectTypeOf(withTables(reserved)).not.toExtend<DeploymentClient.Selection>();
  expectTypeOf(
    withColumns(reserved),
  ).not.toExtend<DeploymentClient.Selection>();
  expectTypeOf(
    withColumns({ _id: "excluded" } as const),
  ).not.toExtend<DeploymentClient.Selection>();
  const excludedColumns = withTables({
    users: { default: "excluded" },
  } as const);
  expectTypeOf(excludedColumns).toExtend<DeploymentClient.Selection>();
  expectTypeOf(
    excludedColumns,
  ).not.toExtend<DeploymentClient.ExportSelection>();
  // @ts-expect-error Updating a usage limit requires the replacement body.
  void client.updateUsageLimit(usageLimitId);
  const invalid = { ...limit, enabled: "yes" };
  // @ts-expect-error An update must use the endpoint's write schema.
  void client.updateUsageLimit(usageLimitId, invalid);
  // @ts-expect-error A usage limit's ID read from elsewhere is branded by its module's schema.
  void client.deleteUsageLimit("first");
  // @ts-expect-error A data sync's ID doesn't identify a usage limit.
  void client.deleteUsageLimit(SyncId.SyncId.make("first"));
  expectTypeOf(client).not.toHaveProperty("request");
  expectTypeOf(client).not.toHaveProperty("getTokenDetails");
  void (
    // @ts-expect-error Callers cannot override a client's authenticated destination.
    client.getCanonicalUrls({ baseUrl: "https://other.example.test" })
  );
  // @ts-expect-error Deployment audit queries must include their starting timestamp.
  void client.listAuditLogEvents({ limit: 4 });
  // @ts-expect-error A query string can't carry null, so the first page omits its cursor.
  void client.listAuditLogEvents({ from: 1, cursor: null });
  // @ts-expect-error A change states whether it sets or deletes the variable.
  void client.updateEnvironmentVariables({ LOST: undefined });
  const webhook = {
    logStreamType: "webhook",
    url: "https://logs.example.test",
    format: "json",
  } as const;
  void client.createIntegration({
    ...webhook,
    topics: ["console", "function_execution"],
  });
  // @ts-expect-error A log stream integration delivers at least one topic.
  void client.createIntegration({ ...webhook, topics: [] });
  // @ts-expect-error Verification events cannot be subscribed to.
  void client.createIntegration({ ...webhook, topics: ["verification"] });
  void client.updateIntegration(
    LogStreamId.LogStreamId("datadog").make("datadog"),
    {
      logStreamType: "datadog",
      service: null,
      topics: null,
    },
  );
  void client.updateIntegration(
    LogStreamId.LogStreamId("datadog").make("datadog"),
    {
      logStreamType: "datadog",
      // @ts-expect-error Convex keeps a required field it receives as null.
      ddApiKey: null,
    },
  );
  void client.updateIntegration(
    LogStreamId.LogStreamId("s3Export").make("s3"),
    {
      logStreamType: "s3Export",
      // @ts-expect-error Convex keeps the selection it receives as null.
      selection: null,
    },
  );
  const datadog = LogStreamId.LogStreamId("datadog").make("datadog");
  void client.updateIntegration(datadog, { logStreamType: "datadog" });
  // @ts-expect-error A stream's ID and its update name the same type.
  void client.updateIntegration(datadog, { logStreamType: "webhook" });
  // @ts-expect-error Only a webhook stream has a secret to rotate.
  void client.rotateWebhookSecret(datadog);
  // @ts-expect-error An integration's ID is branded by its module's schema.
  void client.deleteIntegration("datadog");
  expectTypeOf<
    Effect.Success<ReturnType<typeof client.createIntegration>>["id"]
  >().toEqualTypeOf<LogStreamId.LogStreamId>();
  expectTypeOf(client.listActiveSyncs()).toEqualTypeOf<
    Effect.Effect<
      DeploymentClient.ActiveSyncsPage,
      | PlatformError.DeploymentRequestFailure
      | PlatformError.StreamingExportNotEnabled
      | PlatformError.LimitOutOfRange
      | PlatformError.InvalidCursor
    >
  >();
};

it("checks deployment request bodies and does not expose per-request transport controls", () => {
  expectTypeOf(checkDeploymentRequestTypes).toBeFunction();
});

it.effect(
  "keeps environment values redacted until writes execute, including empty strings and deletions",
  () =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>((_request: Request) =>
          Promise.resolve(
            Response.json({
              changes: [
                { name: "SECRET", before: null, after: {}, valueChanged: true },
                { name: "EMPTY", before: {}, after: {}, valueChanged: false },
                { name: "DELETE", before: {}, after: null, valueChanged: true },
              ],
            }),
          ),
        )
        .mockResolvedValueOnce(
          Response.json({
            environmentVariables: { TOKEN: "test-secret", EMPTY: "" },
          }),
        );
      const client = yield* connect(fetch);
      const { environmentVariables } = yield* client.listEnvironmentVariables;
      expectTypeOf(environmentVariables).toEqualTypeOf<
        Record<string, Redacted.Redacted<string>>
      >();
      expect(Redacted.value(environmentVariables.TOKEN)).toBe("test-secret");
      expect(Redacted.value(environmentVariables.EMPTY)).toBe("");
      const serialized = yield* Schema.encodeEffect(Json)(environmentVariables);
      expect(serialized).not.toContain("test-secret");

      const changes = {
        SECRET: environmentVariables.TOKEN,
        EMPTY: "",
        DELETE: null,
      };
      const updated = yield* client.updateEnvironmentVariables(changes);
      expect(updated).toBeUndefined();
      const [, [write]] = fetch.mock.calls;
      expect(new URL(write.url).pathname).toBe(
        "/api/v1/update_environment_variables",
      );
      const body: unknown = yield* Effect.promise(() => write.json());
      expect(body).toEqual({
        changes: [
          { name: "SECRET", value: "test-secret" },
          { name: "EMPTY", value: "" },
          { name: "DELETE", value: null },
        ],
      });
      expect(Redacted.isRedacted(changes.SECRET)).toBe(true);
      const forgotten = Redacted.make("forgotten");
      const writeForgotten = client.updateEnvironmentVariables({
        LOST: forgotten,
      });
      Redacted.wipeUnsafe(forgotten);
      const failure = yield* Effect.flip(writeForgotten);
      expect(failure).toMatchObject({
        _tag: "InvalidRequest",
        operation: "updateEnvironmentVariables",
      });
      expect(fetch).toHaveBeenCalledTimes(2);
    }),
);

const s3Config = {
  logStreamType: "s3Export",
  id: "s3",
  status: { type: "active" },
  bucket: "bucket",
  region: "region",
  roleArn: "arn:aws:iam::123456789012:role/convex/ConvexIntegrations-ext",
  roleExternalId: "ext",
  selection: wireExportSelection,
};

it.effect(
  "reuses an S3 selection without dropping prototype-named entries and rejects an excluded document ID on read",
  () =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json(s3Config))
        .mockResolvedValueOnce(new Response(null))
        .mockResolvedValueOnce(
          Response.json(
            [
              {
                ...s3Config,
                selection: {
                  _other: "included",
                  "": {
                    _other: "included",
                    users: { _other: "excluded", _id: "excluded" },
                  },
                },
              },
            ],
            { status: 206 },
          ),
        );
      const client = yield* connect(fetch);
      const stream = yield* client.getIntegration(
        LogStreamId.LogStreamId("s3Export").make("s3"),
      );
      if (stream.logStreamType !== "s3Export") {
        return expect.unreachable();
      }
      expect(stream.selection).toStrictEqual(exportSelection);
      yield* client.updateIntegration(
        LogStreamId.LogStreamId("s3Export").make("s3"),
        {
          logStreamType: "s3Export",
          selection: stream.selection,
        },
      );
      const bodyText = yield* Effect.promise(() =>
        fetch.mock.calls[1][0].text(),
      );
      const body = yield* Schema.decodeEffect(Json)(bodyText);
      expect(body).toStrictEqual({
        logStreamType: "s3Export",
        selection: wireExportSelection,
      });
      const error = yield* Effect.flip(client.listIntegrations);
      expect(error).toMatchObject({
        _tag: "InvalidResponse",
        operation: "listIntegrations",
      });
    }),
);

const s3WithUsers = (users: Schema.JsonObject) => ({
  ...s3Config,
  selection: {
    ...wireExportSelection,
    "": { ...wireExportSelection[""], users },
  },
});

it.effect("normalizes redundant S3 column inclusions on get and list", () =>
  Effect.gen(function* () {
    const config = s3WithUsers({
      _other: "included",
      _id: "included",
      name: "included",
    });
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(Response.json([config]));
    const client = yield* connect(fetch);
    const integration = yield* client.getIntegration(
      LogStreamId.LogStreamId("s3Export").make("s3"),
    );
    const normalized = { ...s3Config, selection: exportSelection };
    expect(integration).toStrictEqual(normalized);
    const integrations = yield* client.listIntegrations;
    expect(integrations).toStrictEqual([normalized]);
  }),
);

it.effect.each([
  s3WithUsers({ _other: "excluded" }),
  s3WithUsers({ _other: "included", ssn: "excluded" }),
])("rejects S3 column filtering on read: $selection", (config) =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() => Promise.resolve(Response.json([config])));
    const client = yield* connect(fetch);
    const error = yield* Effect.flip(client.listIntegrations);
    expect(error).toMatchObject({
      _tag: "InvalidResponse",
      operation: "listIntegrations",
    });
  }),
);

it.effect(
  "rejects S3 column filtering before creating or updating an export",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
      const client = yield* connect(fetch);
      const id = LogStreamId.LogStreamId("s3Export").make("s3");
      for (const users of [
        { default: "excluded" },
        { default: "included", columns: { ssn: "excluded" } },
      ] as const) {
        const input = {
          logStreamType: "s3Export",
          selection: withTables({ users }),
        } as const;
        const createInput = { ...input, bucket: "bucket", region: "region" };
        const create = yield* Effect.flip(
          // @ts-expect-error An S3 table selection must include every column.
          client.createIntegration(createInput),
        );
        const update = yield* Effect.flip(
          // @ts-expect-error The same restriction applies to updates.
          client.updateIntegration(id, input),
        );
        expect(create).toMatchObject({
          _tag: "InvalidRequest",
          operation: "createIntegration",
        });
        expect(update).toMatchObject({
          _tag: "InvalidRequest",
          operation: "updateIntegration",
        });
      }
      expect(fetch).not.toHaveBeenCalled();
    }),
);

it.effect(
  "preserves explicit opt-in, omission and reset of webhook topics",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
      const client = yield* connect(fetch);
      const id = LogStreamId.LogStreamId("webhook").make("hook");
      const updates = [
        { logStreamType: "webhook", topics: ["custom_audit", "console"] },
        { logStreamType: "webhook", format: "json" },
        { logStreamType: "webhook", topics: null },
      ] as const;
      for (const [index, update] of updates.entries()) {
        yield* client.updateIntegration(id, update);
        const body: unknown = yield* Effect.promise(() =>
          fetch.mock.calls[index][0].json(),
        );
        expect(body).toEqual(update);
      }
    }),
);

it.effect(
  "rejects reserved dynamic names and malformed selections without broadening a data export",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
      const client = yield* connect(fetch);
      const key: string = "_other";
      const collision = { [key]: "excluded" } as const;
      for (const value of [
        { default: "included", components: collision } as const,
        withTables(collision),
        withColumns(collision),
        withColumns({ ["_id" as string]: "excluded" } as const),
      ]) {
        const error = yield* Effect.flip(client.syncData({ selection: value }));
        expect(error).toMatchObject({
          _tag: "InvalidRequest",
          operation: "syncData",
        });
      }
      for (const value of [
        wireSelection,
        { default: "included", secretComponent: "excluded" },
        {
          default: "included",
          components: { "": { default: "included", users: "excluded" } },
        },
        withTables({ users: { default: "included", ssn: "excluded" } }),
        { default: "included", components: new Map([["secret", "excluded"]]) },
      ]) {
        // @ts-expect-error JavaScript callers can pass legacy shapes and non-record maps.
        const error = yield* Effect.flip(client.syncData({ selection: value }));
        expect(error).toMatchObject({
          _tag: "InvalidRequest",
          operation: "syncData",
        });
      }
      expect(fetch).not.toHaveBeenCalled();
    }),
);

it.effect(
  "routes integrations and redacts their destinations and HMAC secrets while preserving variant fields",
  () =>
    Effect.gen(function* () {
      const webhook = {
        id: LogStreamId.LogStreamId("webhook").make("hook"),
        status: { type: "active" },
        logStreamType: "webhook",
        format: "json",
        hmacSecret: Api.WebhookSecret.make("secret-hmac"),
        url: "https://test.example/secret-path",
      } satisfies DeploymentApi.LogStreamConfig;
      const streams = [
        webhook,
        {
          id: LogStreamId.LogStreamId("s3Export").make("s3"),
          status: { type: "pending" },
          logStreamType: "s3Export",
          bucket: "bucket",
          region: "region",
          selection: { _other: "excluded" },
          roleArn:
            "arn:aws:iam::123456789012:role/convex/ConvexIntegrations-ext",
          roleExternalId: "ext",
        },
        {
          id: LogStreamId.LogStreamId("axiom").make("axiom"),
          status: { type: "pending" },
          logStreamType: "axiom",
          datasetName: "dataset",
          attributes: [],
          ingestUrl: "https://test.example/secret-axiom",
        },
        {
          id: LogStreamId.LogStreamId("postHogLogs").make("posthog"),
          status: { type: "pending" },
          logStreamType: "postHogLogs",
          host: "https://test.example/secret-posthog",
        },
        {
          id: LogStreamId.LogStreamId("postHogErrorTracking").make(
            "error-tracker",
          ),
          status: { type: "pending" },
          logStreamType: "postHogErrorTracking",
          host: null,
        },
        {
          id: LogStreamId.LogStreamId("datadog").make("datadog"),
          status: { type: "active" },
          logStreamType: "datadog",
          siteLocation: "US1",
          ddTags: ["test"],
        },
        {
          id: LogStreamId.LogStreamId("sentry").make("sentry"),
          status: { type: "active" },
          logStreamType: "sentry",
          tags: { environment: "test" },
        },
      ] satisfies Array<DeploymentApi.LogStreamConfig>;
      const fetch = vi
        .fn<Fetch>((_request: Request) => Promise.resolve(new Response(null)))
        .mockResolvedValueOnce(
          Response.json(
            Array.map(streams, (config) =>
              config.logStreamType === "sentry"
                ? { ...config, dsn: "secret-undeclared" }
                : config,
            ),
          ),
        )
        .mockResolvedValueOnce(Response.json(webhook))
        .mockResolvedValueOnce(
          Response.json({
            id: webhook.id,
            hmacSecret: webhook.hmacSecret,
            logStreamType: "webhook",
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            logStreamType: "webhook",
            hmacSecret: "secret-rotated",
          }),
        );
      const client = yield* connect(fetch);
      const listed = yield* client.listIntegrations;
      const serialized = yield* Schema.encodeEffect(Json)(listed);
      expect(serialized).not.toContain("secret-");
      const s3 = listed[1];
      if (s3.logStreamType !== "s3Export") {
        return expect.unreachable();
      }
      expectTypeOf(
        s3.selection,
      ).toEqualTypeOf<DeploymentClient.ExportSelection>();
      expect(s3.selection).toEqual({ default: "excluded" });
      expect(s3).toMatchObject({ roleExternalId: "ext" });
      expect(listed[4]).toMatchObject({ host: null });
      expect(listed[5]).toEqual(streams[5]);
      expect(listed[6]).toEqual(streams[6]);

      const stream = yield* client.getIntegration(webhook.id);
      if (stream.logStreamType !== "webhook") {
        return expect.unreachable();
      }
      expect(Redacted.value(stream.hmacSecret)).toBe(webhook.hmacSecret);
      expect(Redacted.value(stream.url)).toBe(webhook.url);

      const created = yield* client.createIntegration({
        logStreamType: "webhook",
        url: stream.url,
        format: "json",
      });
      if (created.logStreamType !== "webhook") {
        return expect.unreachable();
      }
      expect(Redacted.value(created.hmacSecret)).toBe(webhook.hmacSecret);
      const rotated = yield* client.rotateWebhookSecret(webhook.id);
      expect(Redacted.value(rotated.hmacSecret)).toBe("secret-rotated");
      const serializedSecrets = yield* Schema.encodeEffect(Json)([
        stream,
        created,
        rotated,
      ]);
      expect(serializedSecrets).not.toContain("secret-");

      yield* client.updateIntegration(
        LogStreamId.LogStreamId("datadog").make("datadog"),
        {
          logStreamType: "datadog",
          ddApiKey: Redacted.make("secret-key"),
          service: null,
        },
      );
      const createRequest = fetch.mock.calls[2][0];
      const createBody: unknown = yield* Effect.promise(() =>
        createRequest.json(),
      );
      expect(createBody).toEqual({
        logStreamType: "webhook",
        format: "json",
        url: webhook.url,
      });
      const updateRequest = fetch.mock.calls[4][0];
      const updateBody: unknown = yield* Effect.promise(() =>
        updateRequest.json(),
      );
      expect(updateBody).toEqual({
        logStreamType: "datadog",
        ddApiKey: "secret-key",
        service: null,
      });
      const routes = Array.map(fetch.mock.calls, ([request]) => [
        request.method,
        new URL(request.url).pathname,
      ]);
      expect(routes).toEqual([
        ["GET", "/api/v1/integrations"],
        ["GET", "/api/v1/integrations/hook"],
        ["POST", "/api/v1/integrations"],
        ["POST", "/api/v1/integrations/hook/rotate_webhook_secret"],
        ["PATCH", "/api/v1/integrations/datadog"],
      ]);
    }),
);

it.effect("streams the snapshot import audit actions", () =>
  Effect.gen(function* () {
    const actions = [
      "request_snapshot_import",
      "confirm_snapshot_import",
      "cancel_snapshot_import",
    ];
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(
        Response.json({
          items: Array.map(actions, (action) => ({
            action,
            actor: { kind: "system" },
            createTime: 1,
            metadata: {},
          })),
          pagination: { hasMore: false },
        }),
      ),
    );
    const client = yield* connect(fetch);
    const events = yield* Stream.runCollect(
      client.streamAuditLogEvents({ from: 0 }),
    );
    expect(Array.map(events, (event) => event.action)).toEqual(actions);
  }),
);

it.effect(
  "streams audit entries on demand and preserves the original filters and opaque cursor",
  () =>
    Effect.gen(function* () {
      const cursor = "next&after=now";
      const fetch = vi.fn<Fetch>((request: Request) => {
        const last = new URL(request.url).searchParams.get("cursor") === cursor;
        return Promise.resolve(
          Response.json({
            items: [
              {
                actor: { kind: "system" },
                action: "pause_deployment",
                createTime: last ? 16 : 14,
                metadata: {},
              },
            ],
            pagination: last
              ? { hasMore: false }
              : { hasMore: true, nextCursor: cursor },
          }),
        );
      });
      const client = yield* connect(fetch);
      const stream = client.streamAuditLogEvents({
        from: 10,
        limit: 1,
        cursor: "resume",
      });
      expect(fetch).not.toHaveBeenCalled();
      const one = yield* stream.pipe(Stream.take(1), Stream.runCollect);
      expect(Array.map(one, (entry) => entry.createTime)).toEqual([14]);
      expect(fetch).toHaveBeenCalledTimes(1);
      const all = yield* Stream.runCollect(stream);
      expect(Array.map(all, (entry) => entry.createTime)).toEqual([14, 16]);
      expect(
        Array.map(fetch.mock.calls, ([request]) =>
          Record.fromEntries(new URL(request.url).searchParams),
        ),
      ).toEqual([
        { from: "10", limit: "1", cursor: "resume" },
        { from: "10", limit: "1", cursor: "resume" },
        { from: "10", limit: "1", cursor },
      ]);
    }),
);

it("keeps data sync cursors separate from list cursors without changing wire validation", () => {
  const pagination = Api.DataSyncResponse.fields.pagination;
  expectTypeOf<
    Extract<
      DeploymentApi.DataSyncResponse["pagination"],
      { readonly hasMore: true }
    >["nextCursor"]
  >().toEqualTypeOf<DeploymentApi.SyncCursor>();
  expect(Schema.is(pagination)({ hasMore: true, nextCursor: "resume" })).toBe(
    true,
  );
  expect(Schema.is(pagination)({ hasMore: true, nextCursor: "" })).toBe(false);
  expect(Schema.is(pagination)({ hasMore: true })).toBe(false);
  expect(Schema.is(pagination)({ hasMore: false, nextCursor: null })).toBe(
    true,
  );
  expect(Schema.is(Api.DataSyncArgs)({ cursor: "" })).toBe(true);
  expectTypeOf<
    Extract<
      DeploymentApi.PaginationMetadata,
      { readonly hasMore: true }
    >["nextCursor"]
  >().toEqualTypeOf<string>();
});

it.effect(
  "follows empty active-sync pages but returns the data-sync protocol response as one step",
  () =>
    Effect.gen(function* () {
      const sync = {
        syncId: SyncId.SyncId.make("abc"),
        status: {
          type: "stale",
          totalTables: 1,
          numDocumentsSynced: 1,
          syncedTs: 20,
        },
        lastUpdated: TimestampMillis.TimestampMillis.make(21),
      } satisfies DeploymentApi.ActiveDataSync;
      const response = {
        syncId: "abc",
        status: { type: "upToDate", snapshotTs: 20 },
        truncates: [{ component: "", table: "messages" }],
        values: [
          {
            component: "",
            table: "messages",
            ts: 20,
            deleted: false,
            value: { message: "hello" },
          },
        ],
        pagination: { hasMore: true, nextCursor: "persistent-cursor" },
      };
      const fetch = vi
        .fn<Fetch>((_request: Request) => Promise.resolve(new Response(null)))
        .mockResolvedValueOnce(
          Response.json({
            syncs: [],
            pagination: { hasMore: true, nextCursor: "page-2" },
          }),
        )
        .mockResolvedValueOnce(
          Response.json({ syncs: [sync], pagination: { hasMore: false } }),
        )
        .mockResolvedValueOnce(Response.json(response));
      const client = yield* connect(fetch);
      const syncs = yield* Stream.runCollect(client.streamActiveSyncs());
      expect(syncs).toEqual([
        { ...sync, status: { ...sync.status, syncedTs: 20n } },
      ]);
      const step = yield* client.syncData({
        cursor: SyncCursor.SyncCursor.make("persistent-cursor"),
        selection,
      });
      expectTypeOf(step.values[0].value.message).toEqualTypeOf<Schema.Json>();
      expectTypeOf(
        step.pagination.nextCursor,
      ).toEqualTypeOf<DeploymentApi.SyncCursor>();
      expect(step.values[0].value.message).toBe("hello");
      expect(step).toEqual({
        ...response,
        status: { ...response.status, snapshotTs: 20n },
        values: [{ ...response.values[0], ts: 20n }],
      });
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(new URL(fetch.mock.calls[0][0].url).search).toBe("");
      expect(new URL(fetch.mock.calls[1][0].url).search).toBe("?cursor=page-2");
      const syncText = yield* Effect.promise(() =>
        fetch.mock.calls[2][0].text(),
      );
      const syncBody = yield* Schema.decodeEffect(Json)(syncText);
      expect(syncBody).toStrictEqual({
        cursor: SyncCursor.SyncCursor.make("persistent-cursor"),
        selection: wireSelection,
      });
    }),
);

const rawSyncPage = (ts: string) => `{
  "syncId":"abc","pagination":{"hasMore":true,"nextCursor":"next"},"truncates":[],
  "status":{"type":"stale","snapshotTs":1700000000000000002},
  "values":[
    {"component":"","table":"posts","ts":1700000000000000000,"deleted":false,"value":{}},
    {"component":"","table":"posts","ts":${ts},"deleted":false,"value":{
      "ts":0.5,"status":{"snapshotTs":13},"syncs":[{"status":{"syncedTs":14}}]
    }}
  ]
}`;

const rawActiveSync = `{"syncId":"abc","lastUpdated":1700000000000,
  "status":{"type":"upToDate","totalTables":1,"numDocumentsSynced":2,"syncedTs":1700000000000000001}}`;

it.effect("preserves exact wire ticks only at sync metadata paths", () =>
  Effect.gen(function* () {
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(new Response(rawSyncPage("1700000000000000001")))
      .mockResolvedValueOnce(new Response(rawActiveSync))
      .mockResolvedValueOnce(
        new Response(
          `{"syncs":[${rawActiveSync}],"pagination":{"hasMore":false}}`,
        ),
      );
    const client = yield* connect(fetch);
    const page = yield* client.syncData({});
    expectTypeOf(
      page.values[0].ts,
    ).toEqualTypeOf<DeploymentClient.SyncTimestamp>();
    expect(Array.map(page.values, ({ ts }) => ts)).toEqual([
      1_700_000_000_000_000_000n,
      1_700_000_000_000_000_001n,
    ]);
    expect(page.status).toEqual({
      type: "stale",
      snapshotTs: 1_700_000_000_000_000_002n,
    });
    expect(page.values[1].value).toEqual({
      ts: 0.5,
      status: { snapshotTs: 13 },
      syncs: [{ status: { syncedTs: 14 } }],
    });
    const active = yield* client.getActiveSync(page.syncId);
    expectTypeOf(
      active.lastUpdated,
    ).toEqualTypeOf<TimestampMillis.TimestampMillis>();
    expectTypeOf(active.lastUpdated).not.toExtend<DeploymentApi.ProjectId>();
    expect(active.lastUpdated).toBe(1_700_000_000_000);
    if (active.status.type !== "upToDate") {
      return expect.unreachable();
    }
    expectTypeOf(
      active.status.syncedTs,
    ).toEqualTypeOf<DeploymentClient.SyncTimestamp>();
    expect(active.status.syncedTs).toBe(1_700_000_000_000_000_001n);
    const listed = yield* client.listActiveSyncs();
    expect(listed.syncs).toEqual([active]);
  }),
);

it.effect.each([
  '"1700000000000000001"',
  "1700000000000000000.1",
  "9223372036854775808",
  "null",
  "{",
])("rejects malformed sync timestamps without exposing the body: %s", (ts) =>
  Effect.gen(function* () {
    const client = yield* connect(() =>
      Promise.resolve(new Response(rawSyncPage(ts))),
    );
    const error = yield* client.syncData({}).pipe(Effect.flip);
    expect(error).toMatchObject({
      _tag: "InvalidResponse",
      operation: "syncData",
    });
    expect(String(error)).not.toContain("1700000000000000000");
  }),
);

it.effect(
  "accepts S3 export selection defaults and rejects a bare included component or table before sending",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(
          Response.json({
            id: "s3",
            roleExternalId: "ext",
            logStreamType: "s3Export",
          }),
        ),
      );
      const client = yield* connect(fetch);
      const s3 = {
        logStreamType: "s3Export",
        bucket: "bucket",
        region: "region",
        selection: exportSelection,
      } satisfies DeploymentClient.CreateLogStreamInput;
      const created = yield* client.createIntegration(s3);
      expect(created).toEqual({
        id: "s3",
        roleExternalId: "ext",
        logStreamType: "s3Export",
      });
      const body: unknown = yield* Effect.promise(() =>
        fetch.mock.calls[0][0].json(),
      );
      expect(body).toEqual({
        logStreamType: "s3Export",
        bucket: "bucket",
        region: "region",
        selection: wireExportSelection,
      });
      const columns = yield* Effect.flip(
        // @ts-expect-error S3 exports can only include whole documents.
        client.createIntegration({ ...s3, selection }),
      );
      expect(PlatformError.InvalidRequest.is(columns)).toBe(true);
      const invalid = {
        default: "included",
        components: { root: "included" },
      } as const;
      const badSync = yield* Effect.flip(
        // @ts-expect-error A named component cannot be included without an object.
        client.syncData({ selection: invalid }),
      );
      const badCreate = yield* Effect.flip(
        // @ts-expect-error S3 selections use the same component rules as syncData.
        client.createIntegration({ ...s3, selection: invalid }),
      );
      const badUpdate = yield* Effect.flip(
        client.updateIntegration(
          LogStreamId.LogStreamId("s3Export").make("s3"),
          {
            logStreamType: "s3Export",
            // @ts-expect-error A named table cannot be included without an object.
            selection: withTables({ todos: "included" } as const),
          },
        ),
      );
      expect(badSync).toMatchObject({
        _tag: "InvalidRequest",
        operation: "syncData",
      });
      expect(badCreate).toMatchObject({
        _tag: "InvalidRequest",
        operation: "createIntegration",
      });
      expect(badUpdate).toMatchObject({
        _tag: "InvalidRequest",
        operation: "updateIntegration",
      });
      const wrongVariant = yield* Effect.flip(
        client.updateIntegration(
          LogStreamId.LogStreamId("webhook").make("hook"),
          {
            logStreamType: "webhook",
            // @ts-expect-error A webhook update has no data-selection field.
            selection: invalid,
          },
        ),
      );
      expect(wrongVariant).toMatchObject({
        _tag: "InvalidRequest",
        operation: "updateIntegration",
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      for (const input of [
        { logStreamType: "s3Export" },
        {
          logStreamType: "s3Export",
          roleArn:
            "arn:aws:iam::123456789012:role/convex/ConvexIntegrations-ext",
        },
      ] as const) {
        yield* client.updateIntegration(
          LogStreamId.LogStreamId("s3Export").make("s3"),
          input,
        );
        const [request] = fetch.mock.lastCall ?? expect.unreachable();
        const sentText = yield* Effect.promise(() => request.text());
        const sent = yield* Schema.decodeEffect(Json)(sentText);
        expect(sent).toStrictEqual(input);
      }
    }),
);

const sentOnce = 1;
const retriedTwice = 3;
const webhookId = LogStreamId.LogStreamId("webhook").make("hook");
const attemptsByOperation = {
  listEnvironmentVariables: {
    attempts: retriedTwice,
    run: (client) => client.listEnvironmentVariables,
  },
  updateEnvironmentVariables: {
    attempts: retriedTwice,
    run: (client) => client.updateEnvironmentVariables({ API_URL: null }),
  },
  listAuditLogEvents: {
    attempts: retriedTwice,
    run: (client) => client.listAuditLogEvents({ from: 1 }),
  },
  getDeploymentInfo: {
    attempts: retriedTwice,
    run: (client) => client.getDeploymentInfo,
  },
  getCurrentUsage: {
    attempts: retriedTwice,
    run: (client) => client.getCurrentUsage,
  },
  listUsageLimits: {
    attempts: retriedTwice,
    run: (client) => client.listUsageLimits,
  },
  createUsageLimit: {
    attempts: sentOnce,
    run: (client) => client.createUsageLimit(limit),
  },
  updateUsageLimit: {
    attempts: retriedTwice,
    run: (client) => client.updateUsageLimit(usageLimitId, limit),
  },
  deleteUsageLimit: {
    attempts: retriedTwice,
    run: (client) => client.deleteUsageLimit(usageLimitId),
  },
  updateCanonicalUrl: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateCanonicalUrl({ requestDestination: "convexSite" }),
  },
  getCanonicalUrls: {
    attempts: retriedTwice,
    run: (client) => client.getCanonicalUrls,
  },
  listIntegrations: {
    attempts: retriedTwice,
    run: (client) => client.listIntegrations,
  },
  getIntegration: {
    attempts: retriedTwice,
    run: (client) => client.getIntegration(webhookId),
  },
  createIntegration: {
    attempts: sentOnce,
    run: (client) =>
      client.createIntegration({
        logStreamType: "webhook",
        url: "https://logs.example.test",
        format: "json",
      }),
  },
  updateIntegration: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateIntegration(webhookId, {
        logStreamType: "webhook",
        format: "jsonl",
      }),
  },
  deleteIntegration: {
    attempts: retriedTwice,
    run: (client) => client.deleteIntegration(webhookId),
  },
  rotateWebhookSecret: {
    attempts: sentOnce,
    run: (client) => client.rotateWebhookSecret(webhookId),
  },
  pauseDeployment: {
    attempts: retriedTwice,
    run: (client) => client.pauseDeployment,
  },
  unpauseDeployment: {
    attempts: retriedTwice,
    run: (client) => client.unpauseDeployment,
  },
  syncData: {
    attempts: sentOnce,
    run: (client) => client.syncData({}),
  },
  listActiveSyncs: {
    attempts: retriedTwice,
    run: (client) => client.listActiveSyncs(),
  },
  getActiveSync: {
    attempts: retriedTwice,
    run: (client) => client.getActiveSync(SyncId.SyncId.make("abc")),
  },
} satisfies {
  readonly [
    Name in Exclude<keyof DeploymentClient.Service, `stream${string}`>
  ]: {
    readonly attempts: typeof sentOnce | typeof retriedTwice;
    readonly run: (
      client: DeploymentClient.Service,
    ) => Effect.Effect<unknown, PlatformError.PlatformError>;
  };
};

const operationCases: ReadonlyArray<{
  readonly name: string;
  readonly attempts: number;
  readonly run: (
    client: DeploymentClient.Service,
  ) => Effect.Effect<unknown, PlatformError.PlatformError>;
}> = Array.map(Record.toEntries(attemptsByOperation), ([name, operation]) => ({
  name,
  ...operation,
}));

type OperationName = keyof typeof attemptsByOperation;

const runs: Readonly<
  Record<
    OperationName,
    {
      readonly run: (
        client: DeploymentClient.Service,
      ) => Effect.Effect<unknown, PlatformError.PlatformError>;
    }
  >
> = attemptsByOperation;

const clientCodes: ReadonlyArray<ConvexCodes.Code> = [
  "MalformedAccessToken",
  "BadDeployKey",
  "InvalidHeaderFailure",
  "HeaderParseFailure",
  "LegacyAdminKeyDisabled",
  "LegacyAdminKeyObsolete",
  "OperationNotPermitted",
];

const codesByOperation: Readonly<
  Record<OperationName, ReadonlyArray<ConvexCodes.Code>>
> = {
  listEnvironmentVariables: [],
  updateEnvironmentVariables: [
    "EnvironmentVariableNameInvalid",
    "EnvironmentVariableValueTooLarge",
    "EnvironmentVariableNameTooLong",
    "EnvironmentVariableValueIsPlaceholder",
    "EnvVarNameForbidden",
    "EnvVarLimitMet",
    "EnvVarTotalSizeLimitMet",
    "RequiredEnvironmentVariable",
    "InvalidEnvironmentVariable",
    "AuthConfigMissingEnvironmentVariable",
  ],
  listAuditLogEvents: [
    "AuditLogsDisabled",
    "AuditLogsTooOld",
    "LimitOutOfRange",
    "InvalidCursor",
  ],
  getDeploymentInfo: [],
  getCurrentUsage: [],
  listUsageLimits: [],
  createUsageLimit: [
    "DuplicateUsageLimit",
    "InvalidUsageLimit",
    "UsageLimitWarningNotSupported",
    "UsageLimitBelowCurrentUsage",
  ],
  updateUsageLimit: [
    "InvalidId",
    "UsageLimitNotFound",
    "DuplicateUsageLimit",
    "InvalidUsageLimit",
    "UsageLimitWarningNotSupported",
    "UsageLimitBelowCurrentUsage",
  ],
  deleteUsageLimit: ["InvalidId", "UsageLimitNotFound"],
  updateCanonicalUrl: [],
  getCanonicalUrls: [],
  listIntegrations: [],
  getIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "UnsupportedLogStreamType",
  ],
  createIntegration: [
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
    "LogStreamAlreadyExists",
    "LogSinkQuotaExceeded",
    "InvalidWebhookUrl",
    "InvalidAxiomIngestUrl",
    "InvalidSentryDsn",
    "InvalidPostHogHost",
    "FieldFiltersUnsupported",
    "CustomAuditLogsInLogStreamsNotEnabled",
    "InvalidS3Bucket",
    "InvalidS3Region",
    "InvalidS3Prefix",
  ],
  updateIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
    "LogStreamTypeMismatch",
    "UnsupportedLogStreamType",
    "InvalidWebhookUrl",
    "InvalidAxiomIngestUrl",
    "InvalidSentryDsn",
    "InvalidPostHogHost",
    "FieldFiltersUnsupported",
    "CustomAuditLogsInLogStreamsNotEnabled",
    "S3ExportDestinationChanged",
  ],
  deleteIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
  ],
  rotateWebhookSecret: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "NoSecretToRotate",
  ],
  pauseDeployment: ["PauseDeploymentFailed"],
  unpauseDeployment: ["UnpauseDeploymentFailed"],
  syncData: [
    "StreamingExportNotEnabled",
    "InvalidDataSyncCursor",
    "InvalidDataSyncSelection",
    "DataSyncCursorExpired",
  ],
  listActiveSyncs: [
    "StreamingExportNotEnabled",
    "LimitOutOfRange",
    "InvalidCursor",
  ],
  getActiveSync: ["StreamingExportNotEnabled", "DataSyncNotFound"],
};

const namedCases = Array.flatMap(
  Record.toEntries(codesByOperation),
  ([operation, codes]) =>
    Array.map([...clientCodes, ...codes], (code) => ({ operation, code })),
);

it.effect.each(namedCases)(
  "fails $operation with the error that names Convex's $code code",
  ({ operation, code }) =>
    Effect.gen(function* () {
      const { is, status, tag } = ConvexCodes.named[code];
      const client = yield* connect(() =>
        Promise.resolve(
          Response.json({ code, message: "Example explanation" }, { status }),
        ),
      );
      const error = yield* runs[operation]
        .run(client)
        .pipe(Effect.asVoid, Effect.flip);
      expect(is(error)).toBe(true);
      expect(error).toMatchObject({ _tag: tag, operation, status, code });
      expect(error.message).toBe(`${operation}: ${code}`);
    }),
);

const operationNames = Record.keys(codesByOperation);

it.effect.each(operationNames)(
  "leaves on %s's status error every code the operation does not list",
  (operation) =>
    Effect.gen(function* () {
      const listed: ReadonlyArray<ConvexCodes.Code> = [
        ...clientCodes,
        ...codesByOperation[operation],
      ];
      const answer = yield* Ref.make({ code: "ExampleCode", status: 400 });
      const client = yield* connect(() =>
        Promise.resolve(
          Response.json(
            {
              code: Ref.getUnsafe(answer).code,
              message: "Example explanation",
            },
            { status: Ref.getUnsafe(answer).status },
          ),
        ),
      );
      const unlisted = [
        yield* Ref.get(answer),
        ...Array.filterMap(ConvexCodes.codes, (code) =>
          Array.contains(listed, code)
            ? Result.failVoid
            : Result.succeed({ code, status: ConvexCodes.named[code].status }),
        ),
      ];
      for (const next of unlisted) {
        yield* Ref.set(answer, next);
        const error = yield* runs[operation]
          .run(client)
          .pipe(Effect.asVoid, Effect.flip);
        expect(error).toMatchObject({
          _tag: ConvexCodes.statusTag(next.status),
          operation,
          status: next.status,
        });
        if (next.code === "ExampleCode") {
          expect(error).not.toHaveProperty("code");
        } else {
          expect(error).toMatchObject({ code: next.code });
        }
        expect(error.message).not.toContain("Example explanation");
      }
    }),
);

it.effect("names Convex's InvalidId code only for a usage limit's ID", () =>
  Effect.gen(function* () {
    const client = yield* connect(() =>
      Promise.resolve(
        Response.json(
          { code: "InvalidId", message: "Invalid ID for table _usage_limits" },
          { status: 400 },
        ),
      ),
    );
    const usageLimit = yield* client
      .deleteUsageLimit(UsageLimitId.UsageLimitId.make("nope"))
      .pipe(Effect.flip);
    expect(usageLimit).toBeInstanceOf(PlatformError.InvalidUsageLimitId);
    expect(usageLimit).toMatchObject({
      _tag: "InvalidUsageLimitId",
      code: "InvalidId",
    });
    const other = yield* Effect.flip(client.pauseDeployment);
    expect(other).toBeInstanceOf(PlatformError.BadRequest);
    expect(other).toMatchObject({ code: "InvalidId" });
  }),
);

it.effect.each(operationCases)(
  "sends $name $attempts time(s) while the deployment answers 503",
  ({ attempts, run }) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(null, { status: 503 })),
      );
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const error = yield* run(client).pipe(
        Effect.asVoid,
        skipDelays,
        Effect.flip,
      );
      expect(error).toMatchObject({ _tag: "ServiceUnavailable", status: 503 });
      expect(fetch).toHaveBeenCalledTimes(attempts);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toHaveLength(attempts - 1);
    }),
);

it.effect("takes its retry options from make and from layer", () =>
  Effect.gen(function* () {
    const fetch = vi
      .fn<Fetch>(() => Promise.resolve(new Response(null)))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    const { delays, skipDelays } = yield* ClockStub.recordDelays;
    const clientWithoutRetries = yield* connect(fetch, undefined, undefined, {
      retry: { times: 0 },
    });
    const error = yield* clientWithoutRetries.pauseDeployment.pipe(
      skipDelays,
      Effect.flip,
    );
    expect(error).toMatchObject({ _tag: "HttpError", status: 502 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const context = yield* Layer.build(
      DeploymentClient.layer("test-123", token, {
        retry: { times: 3, schedule: Schedule.spaced("2 seconds") },
      }).pipe(Layer.provide(FetchStub.layer(fetch))),
    );
    const client = Context.get(context, DeploymentClient.DeploymentClient);
    yield* client.pauseDeployment.pipe(skipDelays);
    expect(fetch).toHaveBeenCalledTimes(4);
    const recordedDelays = yield* delays;
    expect(recordedDelays).toEqual([2000, 2000]);
  }),
);

it("carries branded IDs, slugs, and references in responses", () => {
  type CloudInfo = Extract<
    DeploymentApi.DeploymentInfoResponse,
    { readonly kind: "cloud" }
  >;
  expectTypeOf<CloudInfo["projectSlug"]>().toEqualTypeOf<
    ProjectSlug.ProjectSlug | null | undefined
  >();
  expectTypeOf<CloudInfo["reference"]>().toEqualTypeOf<
    DeploymentReference.DeploymentReference | null | undefined
  >();
  expectTypeOf<
    DeploymentApi.UsageLimitConfigResponse["id"]
  >().toEqualTypeOf<UsageLimitId.UsageLimitId>();
  expectTypeOf<
    DeploymentApi.ActiveDataSync["syncId"]
  >().toEqualTypeOf<SyncId.SyncId>();
  expectTypeOf<
    Extract<
      DeploymentApi.CreateLogStreamResponse,
      { readonly logStreamType: "sentry" }
    >["id"]
  >().toEqualTypeOf<LogStreamId.LogStreamId<"sentry">>();
});
