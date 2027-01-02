import * as TimestampMillis from "@confect/platform/TimestampMillis";
import {
  ProjectName,
  PreviewDeploymentIdentifier,
  DeploymentUrl,
  DeployKeyName,
  DeviceName,
  ProposedTeamName,
} from "@confect/platform";
import type { ManagementApi } from "@confect/platform";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as PlatformError from "@confect/platform/PlatformError";
import * as CustomRoleId from "@confect/platform/CustomRoleId";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as MemberId from "@confect/platform/MemberId";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Inspectable from "effect/Inspectable";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as HttpClient from "effect/http/HttpClient";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";
import * as ClockStub from "./ClockStub";
import * as ConvexCodes from "./ConvexCodes";
import * as FetchStub from "./FetchStub";
import type * as Generated from "../src/internal/_generated/ManagementApi.js";

type Fetch = FetchStub.Fetch;

const JsonBody = Schema.fromJsonString(Schema.Json);

const token = Redacted.make("test-management-token");

const withoutRetries = {
  retry: { times: 0 },
} satisfies ManagementClient.Options;

const connect = (
  fetch: FetchStub.Fetch,
  options?: ManagementClient.Options,
  credential = token,
) =>
  ManagementClient.make(credential, options).pipe(
    Effect.provideServiceEffect(HttpClient.HttpClient, FetchStub.make(fetch)),
  );

it.effect("sends a typed team audit query with management credentials", () =>
  Effect.gen(function* () {
    const page = { items: [], pagination: { hasMore: false } };
    const fetch = vi.fn<Fetch>((_request: Request) =>
      Promise.resolve(Response.json(page)),
    );
    const context = yield* Layer.build(
      ManagementClient.layer(token, {
        baseUrl: "https://management.example.test/v1",
      }).pipe(Layer.provide(FetchStub.layer(fetch))),
    );
    const client = Context.get(context, ManagementClient.ManagementClient);
    const audit = client.listAuditLogEvents(TeamId.TeamId.make(17), {
      from: 1,
      to: 2,
      cursor: "a&b=c",
    });
    expect(fetch).not.toHaveBeenCalled();
    expectTypeOf(audit).toEqualTypeOf<
      Effect.Effect<
        ManagementApi.ListAuditLogEventsResponse,
        | PlatformError.ManagementRequestFailure
        | PlatformError.TeamNotFound
        | PlatformError.AuditLogsDisabled
      >
    >();
    const result = yield* audit;
    expect(result).toEqual(page);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [[request]] = fetch.mock.calls;
    const url = new URL(request.url);
    expect(url.origin + url.pathname).toBe(
      "https://management.example.test/v1/teams/17/list_audit_log_events",
    );
    expect(Record.fromEntries(url.searchParams)).toEqual({
      from: "1",
      to: "2",
      cursor: "a&b=c",
    });
    expect(request.method).toBe("GET");
    expect(request.redirect).toBe("manual");
    expect(request.headers.get("Authorization")).toBe(
      "Bearer test-management-token",
    );
  }),
);

const privateDetail = "synthetic-private-detail";

it.effect.each([
  "",
  "not-a-url",
  "http://untrusted.test/v1",
  "https://host.test/#",
  "https://@example.test/",
  "https://example.test/v1?token=private",
])(
  "never falls back to another host for an invalid explicit base URL: %s",
  (baseUrl) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
      const client = yield* connect(fetch, { baseUrl });
      const error = yield* Effect.flip(client.getTokenDetails);
      expect(error).toMatchObject({
        _tag: "InvalidRequest",
        operation: "getTokenDetails",
      });
      expect(fetch).not.toHaveBeenCalled();
    }),
);

it.effect("keeps a wiped access token in the request error channel", () =>
  Effect.gen(function* () {
    const credential = Redacted.make("test-forgotten-token");
    Redacted.wipeUnsafe(credential);
    const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
    const client = yield* connect(fetch, undefined, credential);
    const error = yield* Effect.flip(client.getTokenDetails);
    expect(error).toMatchObject({
      _tag: "InvalidRequest",
      operation: "getTokenDetails",
    });
    expect(fetch).not.toHaveBeenCalled();
  }),
);

it.effect.each([
  {
    name: "empty 404",
    fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    failure: PlatformError.NotFound,
    status: 404,
  },
  {
    name: "non-JSON 429",
    fetch: () => Promise.resolve(new Response(privateDetail, { status: 429 })),
    failure: PlatformError.TooManyRequests,
    status: 429,
  },
  {
    name: "503 with an unreadable body",
    fetch: () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start: (controller) =>
              controller.error(new TypeError(privateDetail)),
          }),
          { status: 503 },
        ),
      ),
    failure: PlatformError.ServiceUnavailable,
    status: 503,
  },
  {
    name: "malformed success",
    fetch: () => Promise.resolve(new Response(privateDetail, { status: 200 })),
    failure: PlatformError.InvalidResponse,
    status: undefined,
  },
  {
    name: "well-formed JSON with an invalid page shape",
    fetch: () =>
      Promise.resolve(
        Response.json({
          items: [{ action: privateDetail }],
          pagination: { hasMore: false },
        }),
      ),
    failure: PlatformError.InvalidResponse,
    status: undefined,
  },
  {
    name: "transport rejection",
    fetch: () => Promise.reject(new TypeError(privateDetail)),
    failure: PlatformError.TransportError,
    status: undefined,
  },
] as const)(
  "classifies $name without exposing private data",
  ({ fetch, failure, status }) =>
    Effect.gen(function* () {
      const client = yield* connect(fetch, withoutRetries);
      const error = yield* client
        .listAuditLogEvents(TeamId.TeamId.make(17), {
          from: 1,
          to: 2,
          cursor: privateDetail,
        })
        .pipe(Effect.flip);
      expect(error).toBeInstanceOf(failure);
      expect(error.operation).toBe("listAuditLogEvents");
      expect("status" in error ? error.status : undefined).toBe(status);
      const json = yield* Schema.encodeEffect(
        Schema.fromJsonString(Schema.Unknown),
      )(error);
      const diagnostic = `${json} ${error.message} ${error.stack} ${globalThis.String(error.cause)}`;
      expect(diagnostic).not.toContain(privateDetail);
      expect(diagnostic).not.toContain(Redacted.value(token));
    }),
);

it.effect(
  "returns the HTTP status without reading a stalled body, then aborts the request",
  () =>
    Effect.gen(function* () {
      const stalled = Promise.withResolvers<void>().promise;
      const pull = vi.fn<() => Promise<void>>(() => stalled);
      const body = new ReadableStream<Uint8Array>(
        { pull },
        { highWaterMark: 0 },
      );
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(new Response(body, { status: 504 })),
      );
      const client = yield* connect(fetch, withoutRetries);
      const error = yield* client.getTokenDetails.pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "HttpError", status: 504 });
      expect(pull).not.toHaveBeenCalled();
      const [[request]] = fetch.mock.calls;
      expect(request.signal.aborted).toBe(true);
    }),
);

it.effect(
  "does not send a request when its credential cannot form a header",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() => Promise.resolve(Response.json({})));
      const client = yield* connect(
        fetch,
        undefined,
        Redacted.make("invalid\n" + privateDetail),
      );
      const error = yield* client.getTokenDetails.pipe(Effect.flip);
      expect(fetch).not.toHaveBeenCalled();
      expect(error).toBeInstanceOf(PlatformError.InvalidRequest);
      expect(error).not.toHaveProperty("status");
      expect(globalThis.String(error)).not.toContain(privateDetail);
    }),
);

const project = {
  id: ProjectId.ProjectId.make(7),
  slug: ProjectSlug.ProjectSlug.make("project-a"),
  name: ProjectName.ProjectName.make("Project A"),
  teamId: TeamId.TeamId.make(17),
  teamSlug: TeamSlug.TeamSlug.make("team-a"),
  createTime: TimestampMillis.TimestampMillis.make(100),
  tags: ["billing"],
} satisfies ManagementApi.ProjectResponse;

const previewIdentifier =
  PreviewDeploymentIdentifier.PreviewDeploymentIdentifier.make(
    "confect-0123456789abcdef0123456789abcdef",
  );
const previewDeployment = {
  kind: "cloud",
  id: DeploymentId.DeploymentId.make(32),
  projectId: project.id,
  name: DeploymentName.DeploymentName.make("happy-otter-123"),
  previewIdentifier,
  reference: DeploymentReference.DeploymentReference.make(
    `preview/${previewIdentifier}`,
  ),
  deploymentType: "preview",
  region: "aws-eu-west-1",
  deploymentUrl: DeploymentUrl.DeploymentUrl.make(
    "https://happy-otter-123.eu-west-1.convex.cloud",
  ),
  class: "s16",
  createTime: TimestampMillis.TimestampMillis.make(100),
  isDefault: false,
} satisfies ManagementClient.CloudDeployment;

it.effect(
  "provisions a project and regional preview before issuing and revoking a key",
  () =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(
          Response.json({
            id: project.id,
            projectId: project.id,
            slug: project.slug,
          }),
        )
        .mockResolvedValueOnce(Response.json(previewDeployment))
        .mockResolvedValueOnce(Response.json({ deployKey: privateDetail }))
        .mockResolvedValueOnce(new Response(null));
      const client = yield* connect(fetch);
      const created = yield* client.createProject(project.teamId, {
        projectName: project.name,
      });
      const deployment = yield* client.createDeployment(created.id, {
        type: "preview",
        region: previewDeployment.region,
        reference: previewIdentifier,
      });
      const createBody: unknown = yield* Effect.promise(() =>
        fetch.mock.calls[1][0].json(),
      );
      expect(createBody).toEqual({
        type: "preview",
        region: previewDeployment.region,
        reference: previewIdentifier,
      });
      expect(deployment.reference).toBe(`preview/${previewIdentifier}`);
      expect(deployment.deploymentUrl).toBe(previewDeployment.deploymentUrl);
      const { deployKey } = yield* client.createDeployKey(deployment.name, {
        name: DeployKeyName.DeployKeyName.make("test-release"),
        allowedActions: ["deployment:deploy"],
      });
      expect(Redacted.value(deployKey)).toBe(privateDetail);
      yield* client.deleteDeployKey(deployment.name, { id: deployKey });
      expect(
        Array.map(fetch.mock.calls, ([request]) => [
          request.method,
          new URL(request.url).pathname,
        ]),
      ).toEqual([
        ["POST", "/v1/teams/17/create_project"],
        ["POST", "/v1/projects/7/create_deployment"],
        ["POST", "/v1/deployments/happy-otter-123/create_deploy_key"],
        ["POST", "/v1/deployments/happy-otter-123/delete_deploy_key"],
      ]);
    }),
);

it.effect.each([
  { projectId: 9 },
  { deploymentType: "prod" },
  { reference: "unrelated" },
  { reference: previewIdentifier },
  { reference: "preview/unrelated" },
  { previewIdentifier: "unrelated" },
  { isDefault: true },
  { region: "aws-us-east-1" },
  { deploymentUrl: "https://another-123.eu-west-1.convex.cloud" },
  {
    deploymentUrl:
      "https://happy-otter-123.eu-west-1.convex.cloud.example.test",
  },
])("rejects a preview response that disagrees with the request: %j", (fields) =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(Response.json({ ...previewDeployment, ...fields })),
    );
    const client = yield* connect(fetch);
    const error = yield* client
      .createDeployment(project.id, {
        type: "preview",
        region: previewDeployment.region,
        reference: previewIdentifier,
      })
      .pipe(Effect.flip);
    expect(PlatformError.InvalidResponse.is(error)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  }),
);

it.effect.each(["preview/change-19", "Mixed_case", "", String.repeat("a", 93)])(
  "does not send ambiguous preview identifiers: %s",
  (reference) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>();
      const client = yield* connect(fetch);
      const error = yield* Effect.flip(
        client.createDeployment(project.id, { type: "preview", reference }),
      );
      expect(PlatformError.InvalidRequest.is(error)).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
    }),
);

it.effect.each(["prod", "dev"] as const)(
  "checks implicit and explicit defaults for %s deployments",
  (type) =>
    Effect.gen(function* () {
      const nonDefault = {
        ...previewDeployment,
        previewIdentifier: null,
        deploymentType: type,
        reference: "named",
      };
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(Response.json(nonDefault)),
      );
      const client = yield* connect(fetch);
      const failure = yield* Effect.flip(
        client.createDeployment(project.id, { type }),
      );
      expect(PlatformError.InvalidResponse.is(failure)).toBe(true);
      const created = yield* client.createDeployment(project.id, {
        type,
        isDefault: false,
      });
      expect(created.isDefault).toBe(false);
    }),
);

it.effect.each([
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  0.5,
  Number.MAX_SAFE_INTEGER + 1,
])(
  "rejects invalid expiry %s before changing deployments or issuing credentials",
  (expiresAt) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(null, { status: 400 })),
      );
      const client = yield* connect(fetch);
      const options = {
        name: DeployKeyName.DeployKeyName.make("release"),
        expiresAt,
      };
      const failures = yield* Effect.all(
        [
          Effect.flip(
            client.updateDeployment(previewDeployment.name, { expiresAt }),
          ),
          Effect.flip(
            client.createDeployment(project.id, { type: "preview", expiresAt }),
          ),
          Effect.flip(client.createDeployKey(previewDeployment.name, options)),
          Effect.flip(client.createPreviewDeployKey(project.id, options)),
          Effect.flip(client.createPersonalAccessToken(options)),
          Effect.flip(client.createTeamAccessToken(project.teamId, options)),
        ],
        { concurrency: 1 },
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(
        Array.every(failures, (error) =>
          PlatformError.InvalidRequest.is(error),
        ),
      ).toBe(true);
    }),
);

it.effect("omits undefined optional fields from management writes", () =>
  Effect.gen(function* () {
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(new Response(null))
      .mockResolvedValueOnce(Response.json({ accessToken: privateDetail }));
    const client = yield* connect(fetch);
    const optional: Record<string, undefined> = { expiresAt: undefined };
    yield* client.updateDeployment(previewDeployment.name, {
      ...optional,
      sendLogsToClient: true,
    });
    yield* client.createPersonalAccessToken({ ...optional, name: "release" });
    const bodies = yield* Effect.forEach(
      fetch.mock.calls,
      ([request]) =>
        Effect.promise(() => request.text()).pipe(
          Effect.flatMap(Schema.decodeEffect(JsonBody)),
        ),
      { concurrency: 1 },
    );
    expect(bodies).toEqual([{ sendLogsToClient: true }, { name: "release" }]);
  }),
);

it.effect("only clears deployment expiry on an explicit null", () =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
    const client = yield* connect(fetch);
    yield* client.updateDeployment(previewDeployment.name, { expiresAt: null });
    const body: unknown = yield* Effect.promise(() =>
      fetch.mock.calls[0][0].json(),
    );
    expect(body).toEqual({ expiresAt: null });
  }),
);

it.effect(
  "streams newer team audit and role actions while retaining old names",
  () =>
    Effect.gen(function* () {
      const actions = [
        "deployment:backups:configurePeriodic",
        "deployment:backups:configureSchedule",
        "deployment:backups:disableSchedule",
        "team:wildcardDomain:create",
        "team:wildcardDomain:delete",
      ];
      const statements = [
        {
          effect: "allow",
          resource: "project:*",
          actions: [...actions, "team:wildcardDomain:view"],
        },
      ];
      const pagination = { hasMore: false };
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(
          Response.json({
            items: Array.map(actions, (action) => ({
              teamId: project.teamId,
              action,
              actor: { kind: "system" },
              createTime: 1,
              metadata: {},
            })),
            pagination,
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            items: [
              {
                id: 1,
                teamId: project.teamId,
                name: "reviewer",
                statements,
                createTime: 1,
              },
            ],
            pagination,
          }),
        );
      const client = yield* connect(fetch);
      const events = yield* Stream.runCollect(
        client.streamAuditLogEvents(project.teamId, { from: 0, to: 2 }),
      );
      expect(Array.map(events, (event) => event.action)).toEqual(actions);
      const roles = yield* Stream.runCollect(
        client.streamCustomRoles(project.teamId),
      );
      expect(roles[0].statements).toEqual(statements);
      expectTypeOf<"team:wildcardDomain:view">().not.toExtend<ManagementApi.RoleStatementAction>();
    }),
);

it.effect(
  "does not issue read-only action names in roles or deployment keys",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(null, { status: 400 })),
      );
      const client = yield* connect(fetch);
      const role = {
        name: "reviewer",
        statements: [
          {
            effect: "allow",
            resource: "project:*",
            actions: ["team:wildcardDomain:view"],
          },
        ],
      } as const;
      const create = yield* Effect.flip(
        // @ts-expect-error Reading an action does not grant it as a write option.
        client.createCustomRole(project.teamId, role),
      );
      const update = yield* Effect.flip(
        // @ts-expect-error Updates use the same permission set as creation.
        client.updateCustomRole(project.teamId, {
          ...role,
          id: CustomRoleId.CustomRoleId.make(1),
        }),
      );
      const key = yield* Effect.flip(
        client.createDeployKey(previewDeployment.name, {
          name: DeployKeyName.DeployKeyName.make("release"),
          // @ts-expect-error The newer backup action is only for reads.
          allowedActions: ["deployment:backups:configureSchedule"],
        }),
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(
        Array.every([create, update, key], (error) =>
          PlatformError.InvalidRequest.is(error),
        ),
      ).toBe(true);
    }),
);

it.effect.each(["prod", "dev", "custom"] as const)(
  "requires an exact stored reference for a %s deployment",
  (type) =>
    Effect.gen(function* () {
      const deployment = {
        ...previewDeployment,
        deploymentType: type,
        previewIdentifier: null,
      };
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(
          Response.json({ ...deployment, reference: previewIdentifier }),
        )
        .mockResolvedValueOnce(Response.json(deployment));
      const client = yield* connect(fetch);
      const request = client.createDeployment(project.id, {
        type,
        reference: previewIdentifier,
      });
      const created = yield* request;
      expect(created.reference).toBe(previewIdentifier);
      const failure = yield* Effect.flip(request);
      expect(PlatformError.InvalidResponse.is(failure)).toBe(true);
    }),
);

it.effect(
  "rejects a different project, team or deployment selector on a successful response",
  () =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json(project))
        .mockResolvedValueOnce(
          Response.json({ items: [project], pagination: { hasMore: false } }),
        )
        .mockResolvedValueOnce(Response.json(previewDeployment))
        .mockResolvedValueOnce(Response.json(previewDeployment))
        .mockResolvedValueOnce(
          Response.json({ id: project.id, projectId: 8, slug: project.slug }),
        );
      const client = yield* connect(fetch);
      const failures = yield* Effect.all(
        [
          Effect.flip(client.getProject(ProjectId.ProjectId.make(99))),
          Effect.flip(client.listProjects(TeamId.TeamId.make(20))),
          Effect.flip(
            client.getProjectDeployment(project.id, { defaultProd: true }),
          ),
          Effect.flip(
            client.getDeployment(
              DeploymentName.DeploymentName.make("other-123"),
            ),
          ),
          Effect.flip(
            client.createProject(project.teamId, { projectName: project.name }),
          ),
        ],
        { concurrency: 1 },
      );
      expect(
        Array.every(failures, (error) =>
          PlatformError.InvalidResponse.is(error),
        ),
      ).toBe(true);
    }),
);

it.effect(
  "accepts an active local deployment only as a default development result",
  () =>
    Effect.gen(function* () {
      const local = {
        kind: "local",
        name: DeploymentName.DeploymentName.make("local-dev"),
        projectId: project.id,
        deploymentType: "dev",
        createTime: TimestampMillis.TimestampMillis.make(1),
        creator: MemberId.MemberId.make(42),
        port: 3210,
        deviceName: DeviceName.DeviceName.make("laptop"),
        isActive: true,
      } satisfies ManagementApi.PlatformDeploymentResponse;
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json(local))
        .mockResolvedValueOnce(Response.json(local))
        .mockResolvedValueOnce(Response.json({ ...local, isActive: false }));
      const client = yield* connect(fetch);
      const active = yield* client.getProjectDeployment(project.id, {
        defaultDev: true,
      });
      expect(active).toEqual(local);
      const production = yield* Effect.flip(
        client.getProjectDeployment(project.id, { defaultProd: true }),
      );
      const inactive = yield* Effect.flip(
        client.getProjectDeploymentBySlug(project.teamSlug, project.slug, {
          defaultDev: true,
        }),
      );
      expect(PlatformError.InvalidResponse.is(production)).toBe(true);
      expect(PlatformError.InvalidResponse.is(inactive)).toBe(true);
    }),
);

it.effect(
  "rejects success bodies that disagree with management list filters",
  () =>
    Effect.gen(function* () {
      const pagination = { hasMore: false };
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json({ items: [project], pagination }))
        .mockResolvedValueOnce(Response.json([previewDeployment]))
        .mockResolvedValueOnce(
          Response.json({ items: [previewDeployment], pagination }),
        )
        .mockResolvedValueOnce(
          Response.json({
            items: [
              { name: "KEY", value: privateDetail, deploymentTypes: ["dev"] },
            ],
            pagination,
          }),
        );
      const client = yield* connect(fetch);
      const failures = yield* Effect.all(
        [
          Effect.flip(client.listProjects(project.teamId, { tag: ["other"] })),
          Effect.flip(client.listDeployments(project.id, { isDefault: true })),
          Effect.flip(
            client.listTeamDeployments(project.teamId, {
              creator: MemberId.MemberId.make(42),
            }),
          ),
          Effect.flip(
            client.listDefaultEnvironmentVariables(project.id, {
              deploymentType: "prod",
            }),
          ),
        ],
        { concurrency: 1 },
      );
      expect(
        Array.every(failures, (error) =>
          PlatformError.InvalidResponse.is(error),
        ),
      ).toBe(true);
    }),
);

it.effect.each(["", "bad token", "bad\nheader"])(
  "rejects an unusable issued deploy key",
  (deployKey) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(Response.json({ deployKey })),
      );
      const client = yield* connect(fetch);
      const failure = yield* Effect.flip(
        client.createDeployKey(previewDeployment.name, {
          name: DeployKeyName.DeployKeyName.make("release"),
        }),
      );
      expect(PlatformError.InvalidResponse.is(failure)).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
    }),
);

it.effect(
  "sends positional slug parameters and the typed project update body",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(Response.json(project)),
      );
      const client = yield* connect(fetch);
      const bySlug = yield* client.getProjectBySlug(
        project.teamSlug,
        project.slug,
      );
      expect(bySlug).toEqual(project);
      yield* client.getProjectBySlug(project.teamId, project.slug);
      const updates = { name: project.name, slug: project.slug, tags: [] };
      const updated = yield* client.updateProject(
        ProjectId.ProjectId.make(7),
        updates,
      );
      expect(updated).toEqual(project);
      const [[lookup], [lookupByTeamId], [patch]] = fetch.mock.calls;
      expect(new URL(lookup.url).pathname).toBe(
        "/v1/teams/team-a/projects/project-a",
      );
      expect(new URL(lookupByTeamId.url).pathname).toBe(
        "/v1/teams/17/projects/project-a",
      );
      expect(lookup.method).toBe("GET");
      expect(new URL(patch.url).pathname).toBe("/v1/projects/7");
      expect(patch.method).toBe("PATCH");
      const body: unknown = yield* Effect.promise(() => patch.json());
      expect(body).toEqual(updates);
    }),
);

it.effect(
  "streams one item at a time and retains filters when advancing the cursor",
  () =>
    Effect.gen(function* () {
      const second = { ...project, id: 6 };
      const query = { cursor: "initial", limit: 1, q: "a & b" };
      const fetch = vi.fn<Fetch>((request: Request) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        return Promise.resolve(
          Response.json(
            cursor === query.cursor
              ? {
                  items: [project],
                  pagination: { hasMore: true, nextCursor: "next&=page" },
                }
              : { items: [second], pagination: { hasMore: false } },
          ),
        );
      });
      const client = yield* connect(fetch);
      const stream = client.streamProjects(TeamId.TeamId.make(17), query);
      expectTypeOf(stream).toEqualTypeOf<
        Stream.Stream<
          ManagementApi.ProjectResponse,
          | PlatformError.ManagementRequestFailure
          | PlatformError.InvalidPagination
          | PlatformError.TeamNotFound
          | PlatformError.InvalidCursor
          | PlatformError.InvalidPaginationLimit
        >
      >();
      expect(fetch).not.toHaveBeenCalled();
      const firstOnly = yield* stream.pipe(Stream.take(1), Stream.runCollect);
      expect(firstOnly).toEqual([project]);
      expect(fetch).toHaveBeenCalledTimes(1);
      const all = yield* Stream.runCollect(stream);
      expect(all).toEqual([project, second]);
      expect(fetch).toHaveBeenCalledTimes(3);
      for (const [index, [request]] of fetch.mock.calls.entries()) {
        expect(Record.fromEntries(new URL(request.url).searchParams)).toEqual({
          q: query.q,
          limit: "1",
          cursor: index < 2 ? query.cursor : "next&=page",
        });
      }
      expect(query.cursor).toBe("initial");
    }),
);

it.effect(
  "lists project tags and deleted projects, recovers a project, and repeats the tag filter",
  () =>
    Effect.gen(function* () {
      const deleted = {
        id: project.id,
        name: project.name,
        slug: project.slug,
        deletedAt: TimestampMillis.TimestampMillis.make(200),
        recoverableUntil: 300,
      } satisfies ManagementApi.DeletedProject;
      const pages: Record<string, ReadonlyArray<unknown>> = {
        "/v1/teams/17/list_project_tags": [{ name: "billing" }],
        "/v1/teams/17/list_deleted_projects": [deleted],
        "/v1/teams/17/projects": [project],
      };
      const fetch = vi.fn<Fetch>((request: Request) =>
        Promise.resolve(
          Option.match(Record.get(pages, new URL(request.url).pathname), {
            onNone: () => new Response(null),
            onSome: (items) =>
              Response.json({ items, pagination: { hasMore: false } }),
          }),
        ),
      );
      const client = yield* connect(fetch);
      const teamId = TeamId.TeamId.make(17);
      const tags = yield* Stream.runCollect(
        client.streamProjectTags(teamId, { limit: 5 }),
      );
      expect(tags).toEqual([{ name: "billing" }]);
      const deletedProjects = yield* Stream.runCollect(
        client.streamDeletedProjects(teamId),
      );
      expect(deletedProjects).toEqual([deleted]);
      yield* client.recoverProject(teamId, project.id);
      const page = yield* client.listProjects(teamId, {
        tag: ["billing", "prod"],
      });
      expect(page.items).toEqual([project]);
      const requests = Array.map(fetch.mock.calls, ([request]) => {
        const url = new URL(request.url);
        return `${request.method} ${url.pathname}${url.search}`;
      });
      expect(requests).toEqual([
        "GET /v1/teams/17/list_project_tags?limit=5",
        "GET /v1/teams/17/list_deleted_projects",
        "POST /v1/teams/17/projects/7/recover",
        "GET /v1/teams/17/projects?tag=billing&tag=prod",
      ]);
    }),
);

it.effect.each([
  { metadata: { nextCursor: privateDetail }, tag: "InvalidPagination" },
  { metadata: { nextCursor: "" }, tag: "InvalidResponse" },
  { metadata: { nextCursor: null }, tag: "InvalidResponse" },
  { metadata: {}, tag: "InvalidResponse" },
] as const)(
  "rejects a continuing page that lacks a fresh cursor ($tag)",
  ({ metadata, tag }) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(
          Response.json({
            items: [],
            pagination: { hasMore: true, ...metadata },
          }),
        ),
      );
      const client = yield* connect(fetch);
      const error = yield* client
        .streamCustomRoles(TeamId.TeamId.make(17), {
          cursor: privateDetail,
        })
        .pipe(Stream.runDrain, Effect.flip);
      expect(error._tag).toBe(tag);
      expect(error.operation).toBe("listCustomRoles");
      expect(globalThis.String(error)).not.toContain(privateDetail);
      expect(fetch).toHaveBeenCalledTimes(1);
    }),
);

it.effect(
  "redacts every minted credential and revokes keys and tokens without manual unwrapping",
  () =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>(() => Promise.resolve(new Response(null)))
        .mockResolvedValueOnce(Response.json({ token: privateDetail }))
        .mockResolvedValueOnce(Response.json({ deployKey: privateDetail }))
        .mockResolvedValueOnce(
          Response.json({ previewDeployKey: privateDetail }),
        )
        .mockResolvedValueOnce(Response.json({ accessToken: privateDetail }))
        .mockResolvedValueOnce(
          Response.json(
            { accessToken: privateDetail, tokenType: "team" },
            { status: 201 },
          ),
        );
      const client = yield* connect(fetch);
      const jwt = yield* client.mintAiGatewayJwt(
        DeploymentName.DeploymentName.make("test-deployment"),
        {
          attribution: {},
        },
      );
      const key = yield* client.createDeployKey(
        DeploymentName.DeploymentName.make("test-deployment"),
        {
          name: DeployKeyName.DeployKeyName.make("ci"),
        },
      );
      const preview = yield* client.createPreviewDeployKey(
        ProjectId.ProjectId.make(7),
        {
          name: DeployKeyName.DeployKeyName.make("preview"),
        },
      );
      const personal = yield* client.createPersonalAccessToken({ name: "ci" });
      const team = yield* client.createTeamAccessToken(TeamId.TeamId.make(17));
      expect(team.tokenType).toBe("team");
      const [
        [mint],
        [create],
        [createPreview],
        [createPersonal],
        [createTeamToken],
      ] = fetch.mock.calls;
      expect(new URL(mint.url).pathname).toBe(
        "/v1/deployments/test-deployment/mint_ai_gateway_jwt",
      );
      expect(new URL(create.url).pathname).toBe(
        "/v1/deployments/test-deployment/create_deploy_key",
      );
      expect(new URL(createPreview.url).pathname).toBe(
        "/v1/projects/7/create_preview_deploy_key",
      );
      expect(new URL(createPersonal.url).pathname).toBe(
        "/v1/create_personal_access_token",
      );
      expect(new URL(createTeamToken.url).pathname).toBe(
        "/v1/teams/17/create_access_token",
      );
      const tokenBody: unknown = yield* Effect.promise(() =>
        createTeamToken.json(),
      );
      expect(tokenBody).toEqual({});
      for (const secret of [
        jwt.token,
        key.deployKey,
        preview.previewDeployKey,
        personal.accessToken,
        team.accessToken,
      ]) {
        expect(Redacted.value<string>(secret)).toBe(privateDetail);
        expect(Inspectable.toStringUnknown(secret)).not.toContain(
          privateDetail,
        );
      }
      yield* client.deleteDeployKey(
        DeploymentName.DeploymentName.make("test-deployment"),
        { id: key.deployKey },
      );
      yield* client.deletePreviewDeployKey(ProjectId.ProjectId.make(7), {
        id: preview.previewDeployKey,
      });
      yield* client.deletePersonalAccessToken({ id: personal.accessToken });
      yield* client.deleteTeamAccessToken(TeamId.TeamId.make(17), {
        id: team.accessToken,
      });
      yield* client.deleteDeployKey(
        DeploymentName.DeploymentName.make("test-deployment"),
        { id: "ci" },
      );
      expect(fetch).toHaveBeenCalledTimes(10);
      for (const [index, [request]] of fetch.mock.calls.slice(5).entries()) {
        const body: unknown = yield* Effect.promise(() => request.json());
        expect(body).toEqual({ id: index < 4 ? privateDetail : "ci" });
      }
    }),
);

it.effect("reveals revocation credentials only when the request executes", () =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() => Promise.resolve(new Response(null)));
    const client = yield* connect(fetch);
    const id = Redacted.make(privateDetail);
    const deletion = client.deleteDeployKey(
      DeploymentName.DeploymentName.make("example"),
      { id },
    );
    Redacted.wipeUnsafe(id);
    const error = yield* deletion.pipe(Effect.flip);
    expect(error).toBeInstanceOf(PlatformError.InvalidRequest);
    expect(fetch).not.toHaveBeenCalled();
  }),
);

it.effect(
  "writes redacted and plain default variables without changing the inputs or deletion semantics",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(new Response(null)),
      );
      const client = yield* connect(fetch);
      const value = Redacted.make(privateDetail);
      const changes = {
        SECRET: { prod: value },
        PLAIN: { dev: "" },
        DELETE: { custom: null, preview: null },
      };
      yield* client.updateDefaultEnvironmentVariables(
        ProjectId.ProjectId.make(7),
        changes,
      );
      yield* client.updateDefaultEnvironmentVariables(
        ProjectId.ProjectId.make(7),
        { PLAIN: { prod: "everywhere" } },
        { applyToExistingDeployments: true },
      );
      const [[request], [applied]] = fetch.mock.calls;
      const body: unknown = yield* Effect.promise(() => request.json());
      expect(body).toEqual({
        changes: [
          { name: "SECRET", deploymentType: "prod", value: privateDetail },
          { name: "PLAIN", deploymentType: "dev", value: "" },
          { name: "DELETE", deploymentType: "preview", value: null },
          { name: "DELETE", deploymentType: "custom", value: null },
        ],
      });
      const appliedBody: unknown = yield* Effect.promise(() => applied.json());
      expect(appliedBody).toEqual({
        changes: [
          {
            name: "PLAIN",
            deploymentType: "prod",
            value: "everywhere",
            applyToExistingDeployments: true,
          },
        ],
      });
      expect(changes.SECRET.prod).toBe(value);
    }),
);

it.effect(
  "reads new deploy-key permissions without relaxing permission writes",
  () =>
    Effect.gen(function* () {
      const metadata = {
        id: 4,
        name: "ci",
        creationTime: 42,
        allowedActions: ["deployment:future-read-action"],
      };
      const fetch = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json([metadata]))
        .mockResolvedValueOnce(Response.json({ items: [metadata] }))
        .mockResolvedValueOnce(
          Response.json([{ ...metadata, allowedActions: [12] }]),
        );
      const client = yield* connect(fetch);
      const keys = yield* client.listDeployKeys(
        DeploymentName.DeploymentName.make("example"),
      );
      expectTypeOf(keys[0].allowedActions).toEqualTypeOf<
        ReadonlyArray<string>
      >();
      expect(keys).toEqual([metadata]);
      const previews = yield* client.listPreviewDeployKeys(
        ProjectId.ProjectId.make(7),
      );
      expect(previews.items).toEqual(keys);
      const invalid = yield* client
        .listDeployKeys(DeploymentName.DeploymentName.make("example"))
        .pipe(Effect.flip);
      expect(invalid).toMatchObject({
        _tag: "InvalidResponse",
        operation: "listDeployKeys",
      });
    }),
);

it.effect(
  "redacts project default environment variables without inventing cursor support",
  () =>
    Effect.gen(function* () {
      const pagination = { hasMore: false };
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(
          Response.json({
            items: [
              {
                name: "API_KEY",
                value: privateDetail,
                deploymentTypes: ["prod"],
              },
            ],
            pagination,
          }),
        ),
      );
      const client = yield* connect(fetch);
      const page = yield* client.listDefaultEnvironmentVariables(
        ProjectId.ProjectId.make(7),
        {
          deploymentType: "prod",
        },
      );
      expect(page.pagination).toEqual(pagination);
      const [item] = page.items;
      expect(item.name).toBe("API_KEY");
      expect(item.deploymentTypes).toEqual(["prod"]);
      expect(Redacted.value(item.value)).toBe(privateDetail);
      expect(Inspectable.toStringUnknown(item.value)).not.toContain(
        privateDetail,
      );
      expect(client).not.toHaveProperty("streamDefaultEnvironmentVariables");
    }),
);

it.effect.each([
  { status: 400, failure: PlatformError.BadRequest },
  { status: 401, failure: PlatformError.Unauthorized },
  { status: 403, failure: PlatformError.Forbidden },
  { status: 404, failure: PlatformError.NotFound },
  { status: 408, failure: PlatformError.RequestTimeout },
  { status: 409, failure: PlatformError.Conflict },
  { status: 429, failure: PlatformError.TooManyRequests },
  { status: 500, failure: PlatformError.InternalServerError },
  { status: 503, failure: PlatformError.ServiceUnavailable },
  { status: 502, failure: PlatformError.HttpError },
] as const)(
  "names a $status response without exposing arbitrary codes and messages",
  ({ status, failure }) =>
    Effect.gen(function* () {
      const client = yield* connect(
        () =>
          Promise.resolve(
            Response.json(
              { code: "ExampleCode", message: "Example explanation" },
              { status },
            ),
          ),
        withoutRetries,
      );
      const error = yield* client
        .getProject(ProjectId.ProjectId.make(1))
        .pipe(Effect.flip);
      expect(error).toBeInstanceOf(failure);
      expect(error).toMatchObject({
        operation: "getProject",
        status,
      });
      expect(error).not.toHaveProperty("code");
      expect(error.message).not.toContain("Example explanation");
    }),
);

const fetchFailingBeforeResponse = (
  failures: ReadonlyArray<number | "transport">,
  respondAfterFailures: () => Response,
) => {
  const fetch = vi.fn<Fetch>(() => Promise.resolve(respondAfterFailures()));
  for (const failure of failures) {
    if (failure === "transport") {
      fetch.mockRejectedValueOnce(new TypeError(privateDetail));
    } else {
      fetch.mockResolvedValueOnce(new Response(null, { status: failure }));
    }
  }
  return fetch;
};

it.effect.each([
  { name: "a 500", failures: [500] },
  { name: "a 429 and then a 503", failures: [429, 503] },
  { name: "a 502 and then a 504", failures: [502, 504] },
  { name: "a transport failure", failures: ["transport"] },
] as const)(
  "retries a read after $name with growing jittered delays",
  ({ failures }) =>
    Effect.gen(function* () {
      const fetch = fetchFailingBeforeResponse(failures, () =>
        Response.json(project),
      );
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const result = yield* client.getProject(project.id).pipe(skipDelays);
      expect(result).toEqual(project);
      expect(fetch).toHaveBeenCalledTimes(failures.length + 1);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toHaveLength(failures.length);
      for (const [index, delay] of recordedDelays.entries()) {
        expect(delay).toBeGreaterThanOrEqual(200 * 2 ** index);
        expect(delay).toBeLessThanOrEqual(300 * 2 ** index);
      }
    }),
);

it.effect("gives up after two retries and fails with the last error", () =>
  Effect.gen(function* () {
    const fetch = fetchFailingBeforeResponse(
      [500, 429],
      () => new Response(null, { status: 503 }),
    );
    const client = yield* connect(fetch);
    const { delays, skipDelays } = yield* ClockStub.recordDelays;
    const error = yield* client
      .listProjects(project.teamId)
      .pipe(skipDelays, Effect.flip);
    expect(error).toBeInstanceOf(PlatformError.ServiceUnavailable);
    expect(error.operation).toBe("listProjects");
    expect(fetch).toHaveBeenCalledTimes(3);
    const recordedDelays = yield* delays;
    expect(recordedDelays).toHaveLength(2);
  }),
);

it.effect.each([
  { status: 400, body: null, tag: "BadRequest" },
  { status: 401, body: null, tag: "Unauthorized" },
  { status: 403, body: null, tag: "Forbidden" },
  { status: 404, body: null, tag: "NotFound" },
  { status: 408, body: null, tag: "RequestTimeout" },
  { status: 409, body: null, tag: "Conflict" },
  { status: 501, body: null, tag: "HttpError" },
  { status: 200, body: privateDetail, tag: "InvalidResponse" },
] as const)(
  "does not retry a $status response that fails with $tag",
  ({ status, body, tag }) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(body, { status })),
      );
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const error = yield* client
        .getProject(project.id)
        .pipe(skipDelays, Effect.flip);
      expect(error._tag).toBe(tag);
      expect(fetch).toHaveBeenCalledTimes(1);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toEqual([]);
    }),
);

it.effect.each([
  {
    name: "a 429",
    respond: () => Promise.resolve(new Response(null, { status: 429 })),
  },
  {
    name: "a 500",
    respond: () => Promise.resolve(new Response(null, { status: 500 })),
  },
  {
    name: "a transport failure",
    respond: () => Promise.reject(new TypeError(privateDetail)),
  },
])("sends each creation once after $name", ({ respond }) =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(respond);
    const client = yield* connect(fetch);
    const { delays, skipDelays } = yield* ClockStub.recordDelays;
    yield* client
      .createProject(project.teamId, {
        projectName: ProjectName.ProjectName.make("project"),
      })
      .pipe(skipDelays, Effect.flip);
    yield* client
      .createDeployment(project.id, { type: "dev" })
      .pipe(skipDelays, Effect.flip);
    yield* client
      .createDeployKey(DeploymentName.DeploymentName.make("happy-otter-123"), {
        name: DeployKeyName.DeployKeyName.make("ci"),
      })
      .pipe(skipDelays, Effect.flip);
    expect(fetch).toHaveBeenCalledTimes(3);
    const recordedDelays = yield* delays;
    expect(recordedDelays).toEqual([]);
  }),
);

const otterDeployment = DeploymentName.DeploymentName.make("happy-otter-123");
const sentOnce = 1;
const retriedTwice = 3;
const attemptsByOperation = {
  createProject: {
    attempts: sentOnce,
    run: (client) =>
      client.createProject(project.teamId, {
        projectName: ProjectName.ProjectName.make("project"),
      }),
  },
  getProject: {
    attempts: retriedTwice,
    run: (client) => client.getProject(project.id),
  },
  updateProject: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateProject(project.id, {
        name: ProjectName.ProjectName.make("renamed"),
      }),
  },
  listProjects: {
    attempts: retriedTwice,
    run: (client) => client.listProjects(project.teamId),
  },
  listProjectTags: {
    attempts: retriedTwice,
    run: (client) => client.listProjectTags(project.teamId),
  },
  listDeployments: {
    attempts: retriedTwice,
    run: (client) => client.listDeployments(project.id),
  },
  getProjectDeployment: {
    attempts: retriedTwice,
    run: (client) =>
      client.getProjectDeployment(project.id, { defaultProd: true }),
  },
  getProjectDeploymentBySlug: {
    attempts: retriedTwice,
    run: (client) =>
      client.getProjectDeploymentBySlug(project.teamSlug, project.slug, {
        defaultDev: true,
      }),
  },
  deleteProject: {
    attempts: retriedTwice,
    run: (client) => client.deleteProject(project.id),
  },
  listDeletedProjects: {
    attempts: retriedTwice,
    run: (client) => client.listDeletedProjects(project.teamId),
  },
  recoverProject: {
    attempts: retriedTwice,
    run: (client) => client.recoverProject(project.teamId, project.id),
  },
  getProjectBySlug: {
    attempts: retriedTwice,
    run: (client) => client.getProjectBySlug(project.teamSlug, project.slug),
  },
  createDeployment: {
    attempts: sentOnce,
    run: (client) => client.createDeployment(project.id, { type: "dev" }),
  },
  deleteDeployment: {
    attempts: retriedTwice,
    run: (client) => client.deleteDeployment(otterDeployment),
  },
  getDeployment: {
    attempts: retriedTwice,
    run: (client) => client.getDeployment(otterDeployment),
  },
  updateDeployment: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateDeployment(otterDeployment, { reference: "renamed" }),
  },
  transferDeployment: {
    attempts: retriedTwice,
    run: (client) =>
      client.transferDeployment(otterDeployment, {
        destinationProjectId: project.id,
      }),
  },
  listDeploymentClasses: {
    attempts: retriedTwice,
    run: (client) => client.listDeploymentClasses(project.teamId),
  },
  listDeploymentRegions: {
    attempts: retriedTwice,
    run: (client) => client.listDeploymentRegions(project.teamId),
  },
  listTeamDeployments: {
    attempts: retriedTwice,
    run: (client) => client.listTeamDeployments(project.teamId),
  },
  listLocalTeamDeployments: {
    attempts: retriedTwice,
    run: (client) => client.listLocalTeamDeployments(project.teamId),
  },
  mintAiGatewayJwt: {
    attempts: sentOnce,
    run: (client) =>
      client.mintAiGatewayJwt(otterDeployment, { attribution: {} }),
  },
  createDeployKey: {
    attempts: sentOnce,
    run: (client) =>
      client.createDeployKey(otterDeployment, {
        name: DeployKeyName.DeployKeyName.make("ci"),
      }),
  },
  listDeployKeys: {
    attempts: retriedTwice,
    run: (client) => client.listDeployKeys(otterDeployment),
  },
  deleteDeployKey: {
    attempts: retriedTwice,
    run: (client) => client.deleteDeployKey(otterDeployment, { id: "ci" }),
  },
  createPreviewDeployKey: {
    attempts: sentOnce,
    run: (client) =>
      client.createPreviewDeployKey(project.id, {
        name: DeployKeyName.DeployKeyName.make("preview"),
      }),
  },
  listPreviewDeployKeys: {
    attempts: retriedTwice,
    run: (client) => client.listPreviewDeployKeys(project.id),
  },
  deletePreviewDeployKey: {
    attempts: retriedTwice,
    run: (client) =>
      client.deletePreviewDeployKey(project.id, { id: "preview" }),
  },
  listPersonalAccessTokens: {
    attempts: retriedTwice,
    run: (client) => client.listPersonalAccessTokens(),
  },
  createPersonalAccessToken: {
    attempts: sentOnce,
    run: (client) => client.createPersonalAccessToken({ name: "ci" }),
  },
  deletePersonalAccessToken: {
    attempts: retriedTwice,
    run: (client) => client.deletePersonalAccessToken({ id: "ci" }),
  },
  listTeamAccessTokens: {
    attempts: retriedTwice,
    run: (client) => client.listTeamAccessTokens(project.teamId),
  },
  deleteTeamAccessToken: {
    attempts: retriedTwice,
    run: (client) => client.deleteTeamAccessToken(project.teamId, { id: "ci" }),
  },
  getTokenDetails: {
    attempts: retriedTwice,
    run: (client) => client.getTokenDetails,
  },
  createCustomDomain: {
    attempts: sentOnce,
    run: (client) =>
      client.createCustomDomain(otterDeployment, {
        domain: "api.example.test",
        requestDestination: "convexCloud",
      }),
  },
  deleteCustomDomain: {
    attempts: retriedTwice,
    run: (client) =>
      client.deleteCustomDomain(otterDeployment, {
        domain: "api.example.test",
        requestDestination: "convexCloud",
      }),
  },
  listCustomDomains: {
    attempts: retriedTwice,
    run: (client) => client.listCustomDomains(otterDeployment),
  },
  listTeamMembers: {
    attempts: retriedTwice,
    run: (client) => client.listTeamMembers(project.teamId),
  },
  createTeam: {
    attempts: sentOnce,
    run: (client) =>
      client.createTeam({
        name: ProposedTeamName.ProposedTeamName.make("team"),
        defaultRegion: "aws-us-east-1",
      }),
  },
  createTeamAccessToken: {
    attempts: sentOnce,
    run: (client) => client.createTeamAccessToken(project.teamId),
  },
  listAuditLogEvents: {
    attempts: retriedTwice,
    run: (client) =>
      client.listAuditLogEvents(project.teamId, { from: 1, to: 2 }),
  },
  inviteTeamMember: {
    attempts: sentOnce,
    run: (client) =>
      client.inviteTeamMember(project.teamId, {
        email: "member@example.test",
        role: "developer",
      }),
  },
  listPendingTeamInvites: {
    attempts: retriedTwice,
    run: (client) => client.listPendingTeamInvites(project.teamId),
  },
  cancelTeamMemberInvite: {
    attempts: retriedTwice,
    run: (client) =>
      client.cancelTeamMemberInvite(project.teamId, {
        email: "member@example.test",
      }),
  },
  listDefaultEnvironmentVariables: {
    attempts: retriedTwice,
    run: (client) => client.listDefaultEnvironmentVariables(project.id),
  },
  updateDefaultEnvironmentVariables: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateDefaultEnvironmentVariables(project.id, {
        API_URL: { prod: "https://api.example.test" },
      }),
  },
  createCustomRole: {
    attempts: sentOnce,
    run: (client) =>
      client.createCustomRole(project.teamId, { name: "role", statements: [] }),
  },
  listCustomRoles: {
    attempts: retriedTwice,
    run: (client) => client.listCustomRoles(project.teamId),
  },
  updateCustomRole: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateCustomRole(project.teamId, {
        id: CustomRoleId.CustomRoleId.make(41),
        name: "role",
        statements: [],
      }),
  },
  deleteCustomRole: {
    attempts: retriedTwice,
    run: (client) =>
      client.deleteCustomRole(project.teamId, {
        id: CustomRoleId.CustomRoleId.make(41),
      }),
  },
  updateTeamMemberRole: {
    attempts: retriedTwice,
    run: (client) =>
      client.updateTeamMemberRole(project.teamId, {
        memberId: MemberId.MemberId.make(7),
        role: "developer",
      }),
  },
} satisfies {
  readonly [
    Name in Exclude<keyof ManagementClient.Service, `stream${string}`>
  ]: {
    readonly attempts: typeof sentOnce | typeof retriedTwice;
    readonly run: (
      client: ManagementClient.Service,
    ) => Effect.Effect<unknown, PlatformError.PlatformError>;
  };
};

const operationCases: ReadonlyArray<{
  readonly name: string;
  readonly attempts: number;
  readonly run: (
    client: ManagementClient.Service,
  ) => Effect.Effect<unknown, PlatformError.PlatformError>;
}> = Array.map(Record.toEntries(attemptsByOperation), ([name, operation]) => ({
  name,
  ...operation,
}));

/**
 * The tag `operation` gives a response with `status` whose code it does not
 * name: the error Convex documents for the operation, or the status's own.
 */
const documentedTag = (operation: string, status: number) =>
  operation === "createTeam" && status === 400
    ? "InvalidTeamConfiguration"
    : operation === "createTeam" && status === 403
      ? "TeamCreationForbidden"
      : operation === "createTeamAccessToken" && status === 403
        ? "TeamAccessTokenForbidden"
        : ConvexCodes.statusTag(status);

type OperationName = keyof typeof attemptsByOperation;

const runs: Readonly<
  Record<
    OperationName,
    {
      readonly run: (
        client: ManagementClient.Service,
      ) => Effect.Effect<unknown, PlatformError.PlatformError>;
    }
  >
> = attemptsByOperation;

const clientCodes: ReadonlyArray<ConvexCodes.Code> = [
  "AccessTokenInvalid",
  "MissingAccessToken",
  "UnexpectedAuthHeaderFormat",
  "NotAllowed",
  "OperationNotPermitted",
];

const codesByOperation: Readonly<
  Record<OperationName, ReadonlyArray<ConvexCodes.Code>>
> = {
  createProject: [
    "TeamNotFound",
    "InvalidSlug",
    "InvalidProjectTag",
    "TooManyProjectTags",
    "InvalidDeploymentClass",
  ],
  getProject: ["ProjectNotFound"],
  updateProject: [
    "ProjectNotFound",
    "InvalidProjectName",
    "InvalidSlug",
    "SlugAlreadyTaken",
    "InvalidProjectTag",
    "TooManyProjectTags",
  ],
  listProjects: ["TeamNotFound", "InvalidCursor", "InvalidPaginationLimit"],
  listProjectTags: ["TeamNotFound", "InvalidCursor", "InvalidPaginationLimit"],
  listDeployments: ["ProjectNotFound"],
  getProjectDeployment: ["ProjectNotFound", "DeploymentNotFound"],
  getProjectDeploymentBySlug: [
    "TeamNotFound",
    "ProjectNotFound",
    "DeploymentNotFound",
  ],
  deleteProject: ["ProjectNotFound"],
  listDeletedProjects: [
    "TeamNotFound",
    "InvalidCursor",
    "InvalidPaginationLimit",
  ],
  recoverProject: ["ProjectNotFound"],
  getProjectBySlug: ["TeamNotFound", "ProjectNotFound"],
  createDeployment: [
    "ProjectNotFound",
    "DeploymentAlreadyExists",
    "DeploymentReferenceAlreadyExists",
    "InvalidDeploymentReference",
    "InvalidDeploymentClass",
    "InvalidExpiresAt",
  ],
  deleteDeployment: ["DeploymentNotFound", "InvalidDeploymentName"],
  getDeployment: ["DeploymentNotFound", "InvalidDeploymentName"],
  updateDeployment: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "DeploymentReferenceAlreadyExists",
    "InvalidDeploymentReference",
    "InvalidDeploymentClass",
    "InvalidExpiresAt",
    "InvalidIsDefault",
    "IsDefaultRequired",
  ],
  transferDeployment: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "ProjectNotFound",
  ],
  listDeploymentClasses: ["TeamNotFound", "ServiceAccountCannotManageTeam"],
  listDeploymentRegions: ["TeamNotFound"],
  listTeamDeployments: ["TeamNotFound", "InvalidCursor"],
  listLocalTeamDeployments: ["TeamNotFound"],
  mintAiGatewayJwt: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "NotALocalDeployment",
  ],
  createDeployKey: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "InvalidAllowedOperations",
  ],
  listDeployKeys: ["DeploymentNotFound", "InvalidDeploymentName"],
  deleteDeployKey: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "DeployKeyNotFound",
  ],
  createPreviewDeployKey: ["ProjectNotFound", "InvalidExpiresAt"],
  listPreviewDeployKeys: ["ProjectNotFound"],
  deletePreviewDeployKey: ["ProjectNotFound", "PreviewDeployKeyNotFound"],
  listPersonalAccessTokens: [],
  createPersonalAccessToken: [],
  deletePersonalAccessToken: [],
  listTeamAccessTokens: ["TeamNotFound", "InvalidCursor"],
  deleteTeamAccessToken: [],
  getTokenDetails: ["NotOAuthTeamToken"],
  createCustomDomain: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "VanityDomainsDisabled",
  ],
  deleteCustomDomain: ["DeploymentNotFound", "InvalidDeploymentName"],
  listCustomDomains: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "VanityDomainsDisabled",
  ],
  listTeamMembers: ["TeamNotFound"],
  createTeam: [],
  createTeamAccessToken: ["TeamNotFound"],
  listAuditLogEvents: ["TeamNotFound", "AuditLogsDisabled"],
  inviteTeamMember: [],
  listPendingTeamInvites: ["TeamNotFound"],
  cancelTeamMemberInvite: [],
  listDefaultEnvironmentVariables: ["ProjectNotFound"],
  updateDefaultEnvironmentVariables: [
    "ProjectNotFound",
    "EnvironmentVariableNameInvalid",
    "EnvironmentVariableValueTooLarge",
  ],
  createCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  listCustomRoles: ["TeamNotFound", "CustomRolesNotEnabled"],
  updateCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  deleteCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  updateTeamMemberRole: [],
};

const namedCases = Array.filter(
  Array.flatMap(Record.toEntries(codesByOperation), ([operation, codes]) =>
    Array.map([...clientCodes, ...codes], (code) => ({ operation, code })),
  ),
  ({ operation, code }) =>
    documentedTag(operation, ConvexCodes.named[code].status) ===
    ConvexCodes.statusTag(ConvexCodes.named[code].status),
);

it.effect.each(namedCases)(
  "fails $operation with the error that names Convex's $code code",
  ({ operation, code }) =>
    Effect.gen(function* () {
      const { is, status, tag } = ConvexCodes.named[code];
      const client = yield* connect(
        () =>
          Promise.resolve(
            Response.json({ code, message: "Example explanation" }, { status }),
          ),
        withoutRetries,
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
      const client = yield* connect(
        () =>
          Promise.resolve(
            Response.json(
              {
                code: Ref.getUnsafe(answer).code,
                message: "Example explanation",
              },
              { status: Ref.getUnsafe(answer).status },
            ),
          ),
        withoutRetries,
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
          _tag: documentedTag(operation, next.status),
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

it.effect(
  "keeps the errors Convex documents for creating a team or a team token, whatever the code",
  () =>
    Effect.gen(function* () {
      const answer = yield* Ref.make({ code: "NotAllowed", status: 403 });
      const client = yield* connect(
        () =>
          Promise.resolve(
            Response.json(
              {
                code: Ref.getUnsafe(answer).code,
                message: "Example explanation",
              },
              { status: Ref.getUnsafe(answer).status },
            ),
          ),
        withoutRetries,
      );
      const createTeam = client.createTeam({
        name: ProposedTeamName.ProposedTeamName.make("team"),
        defaultRegion: "aws-us-east-1",
      });
      const createToken = client.createTeamAccessToken(project.teamId);
      for (const code of ["NotAllowed", "OperationNotPermitted"]) {
        yield* Ref.set(answer, { code, status: 403 });
        const team = yield* Effect.flip(createTeam);
        expect(team).toBeInstanceOf(PlatformError.TeamCreationForbidden);
        expect(team).toMatchObject({ code });
        const teamToken = yield* Effect.flip(createToken);
        expect(teamToken).toBeInstanceOf(
          PlatformError.TeamAccessTokenForbidden,
        );
        expect(teamToken).toMatchObject({ code });
      }
      yield* Ref.set(answer, {
        code: "UnexpectedAuthHeaderFormat",
        status: 400,
      });
      const malformed = yield* Effect.flip(createTeam);
      expect(malformed).toBeInstanceOf(PlatformError.InvalidTeamConfiguration);
      expect(malformed).toMatchObject({ code: "UnexpectedAuthHeaderFormat" });
      const tokenMalformed = yield* Effect.flip(createToken);
      expect(tokenMalformed).toBeInstanceOf(
        PlatformError.UnexpectedAuthHeaderFormat,
      );
      yield* Ref.set(answer, { code: "TeamNotFound", status: 404 });
      const missingTeam = yield* Effect.flip(createToken);
      expect(missingTeam).toBeInstanceOf(PlatformError.TeamNotFound);
    }),
);

it.effect("names a stream's codes on the page that returns them", () =>
  Effect.gen(function* () {
    const client = yield* connect(
      () =>
        Promise.resolve(
          Response.json(
            { code: "InvalidCursor", message: "Invalid pagination cursor" },
            { status: 400 },
          ),
        ),
      withoutRetries,
    );
    const error = yield* client
      .streamProjects(project.teamId, { cursor: "garbage" })
      .pipe(Stream.runDrain, Effect.flip);
    expect(error).toBeInstanceOf(PlatformError.InvalidCursor);
    expect(error).toMatchObject({ operation: "listProjects", status: 400 });
  }),
);

it.effect.each(operationCases)(
  "sends $name $attempts time(s) while Convex answers 500",
  ({ attempts, run }) =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>(() =>
        Promise.resolve(new Response(null, { status: 500 })),
      );
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const error = yield* run(client).pipe(
        Effect.asVoid,
        skipDelays,
        Effect.flip,
      );
      expect(error).toMatchObject({ _tag: "InternalServerError", status: 500 });
      expect(fetch).toHaveBeenCalledTimes(attempts);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toHaveLength(attempts - 1);
    }),
);

it.effect.each([
  { name: "a delay in seconds", header: "30", atLeast: 30_000, atMost: 30_000 },
  {
    name: "an HTTP date",
    header: "Thu, 01 Jan 1970 00:00:45 GMT",
    atLeast: 45_000,
    atMost: 45_000,
  },
  {
    name: "a delay shorter than the backoff",
    header: "0",
    atLeast: 200,
    atMost: 300,
  },
  { name: "an unreadable value", header: "soon", atLeast: 200, atMost: 300 },
])(
  "waits for the longer of the backoff and Retry-After with $name",
  ({ header, atLeast, atMost }) =>
    Effect.gen(function* () {
      const fetch = vi
        .fn<Fetch>(() => Promise.resolve(Response.json(project)))
        .mockResolvedValueOnce(
          new Response(null, {
            status: 429,
            headers: { "Retry-After": header },
          }),
        );
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const result = yield* client.getProject(project.id).pipe(skipDelays);
      expect(result).toEqual(project);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toHaveLength(1);
      expect(recordedDelays[0]).toBeGreaterThanOrEqual(atLeast);
      expect(recordedDelays[0]).toBeLessThanOrEqual(atMost);
    }),
);

it.effect("sends the retry only once the Retry-After delay has passed", () =>
  Effect.gen(function* () {
    const fetch = vi
      .fn<Fetch>(() => Promise.resolve(Response.json(project)))
      .mockResolvedValueOnce(
        new Response(null, { status: 503, headers: { "Retry-After": "30" } }),
      );
    const client = yield* connect(fetch);
    const delays = yield* Queue.unbounded<Duration.Duration>();
    const fiber = yield* client
      .getProject(project.id)
      .pipe(ClockStub.announceDelays(delays), Effect.forkChild);
    const delay = yield* Queue.take(delays);
    expect(Duration.toMillis(delay)).toBe(30_000);
    yield* TestClock.adjust("29999 millis");
    expect(fetch).toHaveBeenCalledTimes(1);
    yield* TestClock.adjust("1 millis");
    const result = yield* Fiber.join(fiber);
    expect(result).toEqual(project);
    expect(fetch).toHaveBeenCalledTimes(2);
  }),
);

it.effect("stops retrying when the fiber is interrupted during a delay", () =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(new Response(null, { status: 503 })),
    );
    const client = yield* connect(fetch);
    const delays = yield* Queue.unbounded<Duration.Duration>();
    const fiber = yield* client
      .getProject(project.id)
      .pipe(ClockStub.announceDelays(delays), Effect.forkChild);
    yield* Queue.take(delays);
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    expect(Exit.hasInterrupts(exit)).toBe(true);
    yield* TestClock.adjust("1 minute");
    expect(fetch).toHaveBeenCalledTimes(1);
  }),
);

it.effect("lets callers change the number of retries and their delays", () =>
  Effect.gen(function* () {
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    const { delays, skipDelays } = yield* ClockStub.recordDelays;
    const clientWithoutRetries = yield* connect(fetch, { retry: { times: 0 } });
    yield* clientWithoutRetries.getTokenDetails.pipe(skipDelays, Effect.flip);
    expect(fetch).toHaveBeenCalledTimes(1);
    const recordedDelays = yield* delays;
    expect(recordedDelays).toEqual([]);
    const clientWithCustomRetries = yield* connect(fetch, {
      retry: { times: 3, schedule: Schedule.spaced("1 second") },
    });
    const error = yield* clientWithCustomRetries.getTokenDetails.pipe(
      skipDelays,
      Effect.flip,
    );
    expect(error).toBeInstanceOf(PlatformError.InternalServerError);
    expect(fetch).toHaveBeenCalledTimes(5);
    const customDelays = yield* delays;
    expect(customDelays).toEqual([1000, 1000, 1000]);
  }),
);

it.effect(
  "retries a failed page of a stream and continues from its cursor",
  () =>
    Effect.gen(function* () {
      const secondProject = { ...project, id: ProjectId.ProjectId.make(6) };
      const page = (request: Request) =>
        Promise.resolve(
          Response.json(
            new URL(request.url).searchParams.get("cursor") === "next"
              ? { items: [secondProject], pagination: { hasMore: false } }
              : {
                  items: [project],
                  pagination: { hasMore: true, nextCursor: "next" },
                },
          ),
        );
      const fetch = vi
        .fn<Fetch>(page)
        .mockImplementationOnce(page)
        .mockResolvedValueOnce(new Response(null, { status: 500 }));
      const client = yield* connect(fetch);
      const { delays, skipDelays } = yield* ClockStub.recordDelays;
      const projects = yield* client
        .streamProjects(project.teamId)
        .pipe(Stream.runCollect, skipDelays);
      expect(projects).toEqual([project, secondProject]);
      const recordedDelays = yield* delays;
      expect(recordedDelays).toHaveLength(1);
      expect(
        Array.map(fetch.mock.calls, ([request]) =>
          new URL(request.url).searchParams.get("cursor"),
        ),
      ).toEqual([null, "next", "next"]);
    }),
);

it.effect("keeps no details from a JSON error body of another shape", () =>
  Effect.gen(function* () {
    const client = yield* connect(() =>
      Promise.resolve(Response.json({ error: privateDetail }, { status: 404 })),
    );
    const error = yield* client
      .getProject(ProjectId.ProjectId.make(1))
      .pipe(Effect.flip);
    expect(error._tag).toBe("NotFound");
    expect(error).not.toHaveProperty("code");
    expect(error.message).toBe("");
    const json = yield* Schema.encodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )(error);
    expect(json).not.toContain(privateDetail);
  }),
);

it.effect(
  "preserves the documented creation error without exposing arbitrary text",
  () =>
    Effect.gen(function* () {
      const client = yield* connect(() =>
        Promise.resolve(
          Response.json(
            { code: "ExampleCode", message: "Example explanation" },
            { status: 400 },
          ),
        ),
      );
      const error = yield* client
        .createTeam({
          name: ProposedTeamName.ProposedTeamName.make("team"),
          defaultRegion: "aws-us-east-1",
        })
        .pipe(Effect.flip);
      expect(error).toBeInstanceOf(PlatformError.InvalidTeamConfiguration);
      expect(error).toMatchObject({ status: 400 });
      expect(error).not.toHaveProperty("code");
      expect(error.message).not.toContain("Example explanation");
    }),
);

it.effect.each([400, 403, 500])(
  "classifies documented creation errors only on their own operations (%i)",
  (status) =>
    Effect.gen(function* () {
      const client = yield* connect(() =>
        Promise.resolve(new Response(privateDetail, { status })),
      );
      const team = yield* client
        .createTeam({
          name: ProposedTeamName.ProposedTeamName.make("team"),
          defaultRegion: "aws-us-east-1",
        })
        .pipe(Effect.flip);
      expect(team).toMatchObject({
        operation: "createTeam",
        status,
        _tag:
          status === 400
            ? "InvalidTeamConfiguration"
            : status === 403
              ? "TeamCreationForbidden"
              : "InternalServerError",
      });
      const accessToken = yield* client
        .createTeamAccessToken(TeamId.TeamId.make(17))
        .pipe(Effect.flip);
      expect(accessToken).toMatchObject({
        operation: "createTeamAccessToken",
        status,
        _tag:
          status === 400
            ? "BadRequest"
            : status === 403
              ? "TeamAccessTokenForbidden"
              : "InternalServerError",
      });
      const projectError = yield* client
        .createProject(TeamId.TeamId.make(17), {
          projectName: ProjectName.ProjectName.make("project"),
        })
        .pipe(Effect.flip);
      expect(projectError).toMatchObject({
        operation: "createProject",
        status,
        _tag: {
          400: "BadRequest",
          403: "Forbidden",
          500: "InternalServerError",
        }[status],
      });
    }),
);

it.effect(
  "sends built-in and custom role assignments in their distinct wire forms",
  () =>
    Effect.gen(function* () {
      const fetch = vi.fn<Fetch>((_request: Request) =>
        Promise.resolve(new Response(null)),
      );
      const client = yield* connect(fetch);
      const customRoles = [
        CustomRoleId.CustomRoleId.make(41),
        CustomRoleId.CustomRoleId.make(42),
      ] as const;
      const memberId = MemberId.MemberId.make(7);
      const email = "member@example.test";
      yield* client.inviteTeamMember(TeamId.TeamId.make(1), {
        email,
        role: "custom",
        customRoles,
      });
      yield* client.inviteTeamMember(TeamId.TeamId.make(1), {
        email,
        role: "developer",
      });
      yield* client.updateTeamMemberRole(TeamId.TeamId.make(1), {
        memberId,
        customRoles,
      });
      yield* client.updateTeamMemberRole(TeamId.TeamId.make(1), {
        memberId,
        role: "admin",
      });
      const bodies = yield* Effect.forEach(
        fetch.mock.calls,
        ([request]) =>
          Effect.promise(() => request.text()).pipe(
            Effect.flatMap(Schema.decodeEffect(JsonBody)),
          ),
        { concurrency: 1 },
      );
      expect(bodies).toEqual([
        { email, role: "custom", customRoles: [41, 42] },
        { email, role: "developer" },
        { memberId: 7, customRoles: [41, 42] },
        { memberId: 7, role: "admin" },
      ]);
    }),
);

it("rules out conflicting roles and non-defaultable deployment types", () => {
  type Invite = Parameters<ManagementClient.Service["inviteTeamMember"]>[1];
  type Update = Parameters<ManagementClient.Service["updateTeamMemberRole"]>[1];
  type Create = Parameters<ManagementClient.Service["createDeployment"]>[1];
  const email = "member@example.test";
  const memberId = 7;
  expectTypeOf({ email, role: "custom" } as const).not.toExtend<Invite>();
  expectTypeOf({
    email,
    role: "custom",
    customRoles: [],
  } as const).not.toExtend<Invite>();
  expectTypeOf({
    email,
    role: "admin",
    customRoles: [1],
  } as const).not.toExtend<Invite>();
  expectTypeOf({
    memberId,
    role: "developer",
    customRoles: [1],
  } as const).not.toExtend<Update>();
  expectTypeOf({ memberId, role: "custom" } as const).not.toExtend<Update>();
  expectTypeOf({ memberId, customRoles: [] } as const).not.toExtend<Update>();
  expectTypeOf({ memberId }).not.toExtend<Update>();
  expectTypeOf({
    type: "preview",
    isDefault: false,
  } as const).not.toExtend<Create>();
  expectTypeOf({
    type: "custom",
    isDefault: true,
  } as const).not.toExtend<Create>();
  expectTypeOf({ type: "dev", isDefault: true } as const).toExtend<Create>();
  expectTypeOf({ type: "prod", isDefault: false } as const).toExtend<Create>();
  expectTypeOf<{
    type: ManagementApi.CreateDeploymentType;
    reference: string;
  }>().toExtend<Create>();
});

const checkManagementRequestTypes = (client: ManagementClient.Service) => {
  const teamId = TeamId.TeamId.make(17);
  const projectId = ProjectId.ProjectId.make(7);
  const deploymentName = DeploymentName.DeploymentName.make("example");
  const teamSlug = TeamSlug.TeamSlug.make("team");
  const projectSlug = ProjectSlug.ProjectSlug.make("project");
  const reference = DeploymentReference.DeploymentReference.make("staging");
  expectTypeOf<ManagementApi.DeployKey>().not.toExtend<ManagementApi.AccessToken>();
  expectTypeOf<ManagementApi.ProjectName>().not.toExtend<ManagementApi.DeployKeyName>();
  expectTypeOf<ManagementApi.PreviewDeploymentIdentifier>().not.toExtend<ManagementApi.DeploymentReference>();
  const tokenRequest = client.createTeamAccessToken(teamId);
  expectTypeOf<Effect.Success<typeof tokenRequest>>().toEqualTypeOf<{
    readonly accessToken: Redacted.Redacted<ManagementApi.AccessToken>;
    readonly tokenType: string;
  }>();
  expectTypeOf<Effect.Error<typeof tokenRequest>>().toEqualTypeOf<
    | PlatformError.ManagementRequestFailure
    | PlatformError.TeamNotFound
    | PlatformError.TeamAccessTokenForbidden
  >();
  expectTypeOf(client.createTeamAccessToken(teamId, null)).toEqualTypeOf<
    typeof tokenRequest
  >();
  expectTypeOf<
    Effect.Error<ReturnType<typeof client.createTeam>>
  >().toEqualTypeOf<
    | PlatformError.ManagementRequestFailure
    | PlatformError.InvalidTeamConfiguration
    | PlatformError.TeamCreationForbidden
  >();
  // @ts-expect-error An audit query needs both its path and query parameters.
  void client.listAuditLogEvents(teamId);
  // @ts-expect-error The end of the time range is required.
  void client.streamAuditLogEvents(teamId, { from: 1 });
  // @ts-expect-error The audit operation expects a numeric team ID.
  void client.listAuditLogEvents("17", { from: 1, to: 2 });
  // @ts-expect-error An ID read from elsewhere is branded by its module's schema.
  void client.listProjects(17);
  // @ts-expect-error A project's ID doesn't identify a team.
  void client.listProjects(projectId);
  expectTypeOf<
    Effect.Error<ReturnType<typeof client.getProjectBySlug>>
  >().toEqualTypeOf<
    | PlatformError.ManagementRequestFailure
    | PlatformError.TeamNotFound
    | PlatformError.ProjectNotFound
  >();
  expectTypeOf<
    Effect.Error<ReturnType<typeof client.getProjectDeploymentBySlug>>
  >().toEqualTypeOf<
    | PlatformError.ManagementRequestFailure
    | PlatformError.TeamNotFound
    | PlatformError.ProjectNotFound
    | PlatformError.DeploymentNotFound
  >();
  expectTypeOf<
    Effect.Error<ReturnType<typeof client.getProject>>
  >().toEqualTypeOf<
    PlatformError.ManagementRequestFailure | PlatformError.ProjectNotFound
  >();
  // @ts-expect-error A query string can't carry null, so an unused filter is omitted.
  void client.listDeployments(projectId, { deploymentType: null });
  // @ts-expect-error A deployment is addressed by its name, not its numeric ID.
  void client.getDeployment(DeploymentId.DeploymentId.make(3));
  void client.getProjectBySlug(teamId, projectSlug);
  // @ts-expect-error A project's slug doesn't identify a team.
  void client.getProjectBySlug(projectSlug, projectSlug);
  // @ts-expect-error A team's slug doesn't identify a project.
  void client.getProjectBySlug(teamSlug, teamSlug);
  // @ts-expect-error A slug read from elsewhere is branded by its module's schema.
  void client.getProjectBySlug(teamSlug, "project");
  // @ts-expect-error A deployment's name is not its reference.
  void client.getProjectDeployment(projectId, { reference: deploymentName });
  void client.updateDeployment(deploymentName, { reference: "renamed" });
  void client.updateProject(projectId, { slug: "renamed" });
  // @ts-expect-error Selecting a project for creation requires a body.
  void client.createProject(teamId);
  void client.createProject(teamId, {
    projectName: ProjectName.ProjectName.make("project"),
    tags: ["a"],
  });
  // @ts-expect-error Omitting `tags` already leaves a new project untagged.
  void client.createProject(teamId, { projectName: "project", tags: null });
  void client.createDeployKey(deploymentName, {
    name: DeployKeyName.DeployKeyName.make("ci"),
    // @ts-expect-error Unknown scopes may appear in metadata but aren't accepted in writes.
    allowedActions: ["deployment:future-read-action"],
  });
  void client.createProject(teamId, {
    projectName: ProjectName.ProjectName.make("project"),
    // @ts-expect-error Provisioning accepts only deployment types known to the SDK.
    deploymentType: "other",
  });
  void client.createProject(teamId, {
    projectName: ProjectName.ProjectName.make("project"),
    deploymentType: "prod",
    deploymentRegion: "aws-eu-west-1",
  });
  void client.createProject(teamId, {
    projectName: ProjectName.ProjectName.make("project"),
    // @ts-expect-error Creating a project provisions only a dev or prod deployment.
    deploymentType: "preview",
  });
  // @ts-expect-error A region applies only to a deployment that is provisioned.
  void client.createProject(teamId, {
    projectName: ProjectName.ProjectName.make("project"),
    deploymentRegion: "aws-eu-west-1",
  });
  // @ts-expect-error A project name cannot be unset.
  void client.updateProject(projectId, { name: null });
  void client.updateDeployment(deploymentName, {
    expiresAt: null,
  });
  // @ts-expect-error A deployment's reference cannot be unset.
  void client.updateDeployment(deploymentName, { reference: null });
  void client.getProjectDeployment(projectId, {
    defaultProd: true,
  });
  // @ts-expect-error A deployment is selected by one reference or default.
  void client.getProjectDeployment(projectId);
  void client.getProjectDeployment(projectId, {
    reference,
    // @ts-expect-error A deployment is selected by one reference or default.
    defaultProd: true,
  });
  void client.getProjectDeploymentBySlug(teamSlug, projectSlug, {
    // @ts-expect-error A default is selected with true.
    defaultDev: false,
  });
  void client.listTeamDeployments(teamId, {
    sortBy: "lastDeployTime",
    sortOrder: "desc",
    deploymentType: "prod",
  });
  // @ts-expect-error Convex sorts only in ascending or descending order.
  void client.listTeamDeployments(teamId, { sortOrder: "up" });
  void client.mintAiGatewayJwt(deploymentName, {
    attribution: { functionName: "chat:send", functionType: "action" },
  });
  void client.mintAiGatewayJwt(deploymentName, {
    // @ts-expect-error A function name needs its function type.
    attribution: { functionName: "chat:send" },
  });
  void client.mintAiGatewayJwt(deploymentName, {
    // @ts-expect-error A component path needs the function it contains.
    attribution: { componentPath: "agent" },
  });
  type ProjectsPage = Effect.Success<ReturnType<typeof client.listProjects>>;
  expectTypeOf<
    Extract<
      ProjectsPage["pagination"],
      { readonly hasMore: true }
    >["nextCursor"]
  >().toEqualTypeOf<string>();
  expectTypeOf(client).not.toHaveProperty("getDeploymentInfo");
  expectTypeOf(client).not.toHaveProperty("request");
  void (
    // @ts-expect-error This endpoint returns pagination metadata but accepts no cursor.
    client.listDefaultEnvironmentVariables(projectId, { cursor: "start" })
  );
};

it("requires each named operation's inputs and exposes only its own error types", () => {
  type Documented<Operation extends "createTeam" | "createTeamAccessToken"> =
    Extract<
      Effect.Error<ReturnType<Generated.ManagementApi[Operation]>>,
      { readonly _tag: `${number}` }
    >;
  expectTypeOf<Documented<"createTeam">["_tag"]>().toEqualTypeOf<
    "400" | "403"
  >();
  expectTypeOf<
    Documented<"createTeamAccessToken">["_tag"]
  >().toEqualTypeOf<"403">();
  expectTypeOf<Documented<"createTeam">["cause"]>().toBeUndefined();
  expectTypeOf<Documented<"createTeamAccessToken">["cause"]>().toBeUndefined();
  expectTypeOf(checkManagementRequestTypes).toBeFunction();
});

it("carries branded IDs and slugs in responses", () => {
  expectTypeOf<
    ManagementApi.ProjectResponse["teamId"]
  >().toEqualTypeOf<TeamId.TeamId>();
  expectTypeOf<
    ManagementApi.ProjectResponse["prodDeploymentName"]
  >().toEqualTypeOf<DeploymentName.DeploymentName | null | undefined>();
  expectTypeOf<
    ManagementApi.ProjectResponse["teamSlug"]
  >().toEqualTypeOf<TeamSlug.TeamSlug>();
  expectTypeOf<
    ManagementApi.ProjectResponse["prodDeploymentReference"]
  >().toEqualTypeOf<
    DeploymentReference.DeploymentReference | null | undefined
  >();
  expectTypeOf<
    ManagementApi.DeletedProject["id"]
  >().toEqualTypeOf<ProjectId.ProjectId>();
});
