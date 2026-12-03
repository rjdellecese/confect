import * as ConvexClient from "@confect/alchemy/ConvexClient";
import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import { inspect } from "node:util";
import { httpClient, mockFetch } from "./fixtures/Fetch.js";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";

const opaque = Redacted.make("opaque-test-only-secret");
const url = "https://sample-37.eu-west-1.convex.cloud";

it.effect(
  "accepts opaque credentials only at trusted cloud origins and sanitizes failures",
  () =>
    Effect.gen(function* () {
      let calls = 0;
      const transport = httpClient(() => {
        calls++;
        return Promise.resolve(Response.json({ environmentVariables: {} }));
      });
      const ctx = yield* Layer.build(
        ConvexClient.layer().pipe(Layer.provide(transport)),
      );
      const client = Context.get(ctx, ConvexClient.ConvexClient);
      for (const location of [
        "http://sample-37.convex.cloud",
        "https://sample-37.convex.cloud.example.org",
        "https://sample-37.convex.cloud:9000",
        "https://user:private@sample-37.convex.cloud",
        url + "/api",
        url + "?value=private",
        url + "#private",
      ]) {
        const failure = yield* client
          .listEnvironmentVariables(location, opaque)
          .pipe(Effect.flip);
        expect(failure).toMatchObject({
          _tag: "ConvexApiError",
          code: "InvalidRequest",
        });
        expect(Cause.pretty(Cause.fail(failure))).not.toContain("private");
      }
      yield* client.listEnvironmentVariables(url + "/", opaque);
      expect(calls).toBe(1);
      const failure = yield* client
        .getProject(ProjectId.ProjectId.make(1))
        .pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({}),
          ),
          Effect.flip,
        );
      expect(failure).toMatchObject({
        _tag: "ConvexApiError",
        code: "InvalidConfiguration",
      });
      expect(calls).toBe(1);
    }),
);

it.effect(
  "escapes API path segments and sends requests through the provided HttpClient",
  () =>
    Effect.gen(function* () {
      const tagged = Layer.effect(
        HttpClient.HttpClient,
        Effect.map(
          Effect.service(HttpClient.HttpClient),
          HttpClient.mapRequest(
            HttpClientRequest.setHeader("x-build", "build"),
          ),
        ),
      ).pipe(
        Layer.provide(
          httpClient((input, init) => {
            const request = new Request(input, init);
            expect(request.url).toBe(
              "https://api.convex.dev/v1/deployments/path%20with%2Fslash",
            );
            expect(request.headers.get("authorization")).toBe(
              "Bearer opaque-test-only-secret",
            );
            expect(request.headers.get("content-type")).toBe(
              "application/json",
            );
            expect(request.headers.get("x-build")).toBe("build");
            return Promise.resolve(new Response(null));
          }),
        ),
      );
      const ctx = yield* Layer.build(
        ConvexClient.layer({ token: opaque }).pipe(Layer.provide(tagged)),
      );
      const client = Context.get(ctx, ConvexClient.ConvexClient);
      const result = yield* client
        .updateDeployment(
          DeploymentName.DeploymentName.make("path with/slash"),
          {
            reference: "test",
          },
        )
        .pipe(Effect.exit);
      expect(result._tag).toBe("Success");
    }),
);

it.effect(
  "reports 404 and 409 with Convex's code and keeps its request under scoped fetch options",
  () =>
    Effect.gen(function* () {
      let bound = 0;
      const ctx = yield* Layer.build(
        ConvexClient.layer({ token: opaque }).pipe(
          Layer.provide(
            httpClient(() => {
              bound++;
              return Promise.resolve(
                bound === 1
                  ? new Response("secret error body", { status: 404 })
                  : Response.json(
                      { code: "TeamNotFound", message: "secret detail" },
                      { status: 404 },
                    ),
              );
            }),
          ),
        ),
      );
      const client = Context.get(ctx, ConvexClient.ConvexClient);
      const missing = yield* client
        .getProject(ProjectId.ProjectId.make(1))
        .pipe(Effect.flip);
      expect(missing).toBeInstanceOf(ConvexClient.ConvexNotFound);
      expect(missing).toMatchObject({ operation: "getProject" });
      expect(missing).not.toHaveProperty("convexCode");
      const hidden = yield* client
        .getProject(ProjectId.ProjectId.make(2))
        .pipe(Effect.flip);
      expect(hidden).toMatchObject({
        _tag: "ConvexNotFound",
        operation: "getProject",
        convexCode: "TeamNotFound",
      });
      expect(hidden.message).not.toContain("secret");
      let scoped = 0;

      const conflict = yield* client
        .updateEnvironmentVariables(url, opaque, { TEST: "secret-value" })
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            method: "DELETE",
            body: "replaced",
            redirect: "follow",
            signal: AbortSignal.abort(),
            headers: { authorization: "untrusted" },
            keepalive: true,
          }),
          Effect.provideService(
            FetchHttpClient.Fetch,
            mockFetch((input, init) => {
              const request = new Request(input, init);
              scoped++;
              expect(request.url).toBe(
                url + "/api/v1/update_environment_variables",
              );
              expect(request.method).toBe("POST");
              expect(request.headers.get("Authorization")).toBe(
                "Convex opaque-test-only-secret",
              );
              expect(request.signal.aborted).toBe(false);
              expect(request.keepalive).toBe(true);
              expect(request.redirect).toBe("manual");
              return request.text().then((body) => {
                expect(body).toContain("secret-value");
                return new Response("secret error body", { status: 409 });
              });
            }),
          ),
          Effect.flip,
        );
      expect(conflict).toBeInstanceOf(ConvexClient.ConvexConflict);
      expect(conflict).toMatchObject({
        operation: "updateEnvironmentVariables",
      });
      expect(conflict.message).not.toContain("secret");
      expect([bound, scoped]).toEqual([2, 1]);
    }),
);

const managementToken = Redacted.make("management-test-only-secret");
const deployKey = Redacted.make("prod:happy-otter-123|deploy-test-only-secret");
const deploymentUrl = "https://happy-otter-123.eu-west-1.convex.cloud";
const happyOtter = DeploymentName.DeploymentName.make("happy-otter-123");
const JsonBody = Schema.fromJsonString(Schema.Json);

const project = {
  id: 42,
  teamId: 7,
  name: "Example",
  slug: "example",
  teamSlug: "team",
  createTime: 100,
  tags: [],
};

const deployment = {
  kind: "cloud",
  id: 43,
  name: "happy-otter-123",
  projectId: 42,
  deploymentType: "custom",
  region: "aws-eu-west-1",
  class: "s16",
  isDefault: false,
  reference: "branch/main",
  createTime: 100,
  deploymentUrl,
};

/**
 * A transport that answers each request with the next of `responses` and
 * records the requests it received.
 */
const respond = (responses: ReadonlyArray<Response>) => {
  const requests: Array<Request> = [];
  const transport = httpClient((input, init) => {
    const request = new Request(input, init);
    const response = responses[requests.length];
    requests.push(request);
    return response === undefined
      ? Promise.reject(new Error("Unexpected HTTP request in test"))
      : Promise.resolve(response);
  });
  return { requests, transport };
};

const connect = (
  transport: Layer.Layer<HttpClient.HttpClient>,
  options: { readonly token?: Redacted.Redacted<string> } = {
    token: managementToken,
  },
) =>
  Layer.build(ConvexClient.layer(options).pipe(Layer.provide(transport))).pipe(
    Effect.map((ctx) => Context.get(ctx, ConvexClient.ConvexClient)),
  );

const configured = (token: string) =>
  ConfigProvider.fromUnknown({ CONVEX_ACCESS_TOKEN: token });

const bodyOf = (request: Request | undefined) =>
  Effect.promise(() => request?.text() ?? Promise.resolve("null")).pipe(
    Effect.flatMap(Schema.decodeEffect(JsonBody)),
  );

const routes = (requests: ReadonlyArray<Request>) =>
  Array.map(requests, (request) => [request.method, request.url]);

/**
 * Every way a value reaches a log or a report: its JSON encoding, its string
 * form, Node's inspection, and a pretty-printed failure.
 */
const render = (value: unknown) =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value).pipe(
    Effect.map((json) =>
      Array.join(
        [json, String(value), inspect(value), Cause.pretty(Cause.fail(value))],
        "\n",
      ),
    ),
  );

it.effect.each(["ap-southeast-2", "ca-central-1"] as const)(
  "reads a deployment and its variables in the %s region",
  (region) =>
    Effect.gen(function* () {
      const regionalUrl = `https://happy-otter-123.${region}.convex.cloud`;
      const regional = {
        ...deployment,
        region: `aws-${region}`,
        deploymentUrl: regionalUrl,
      };
      const http = respond([
        Response.json(regional),
        Response.json({ environmentVariables: {} }),
      ]);
      const client = yield* connect(http.transport);
      const read = yield* client.getDeployment(happyOtter);
      expect(read).toEqual(regional);
      const variables = yield* client.listEnvironmentVariables(
        regionalUrl,
        deployKey,
      );
      expect(variables).toEqual({});
      expect(http.requests[1]?.url).toBe(
        `${regionalUrl}/api/v1/list_environment_variables`,
      );
    }),
);

it.effect("streams every project page with management credentials", () =>
  Effect.gen(function* () {
    const second = { ...project, id: 41 };
    const http = respond([
      Response.json({
        items: [project],
        pagination: { hasMore: true, nextCursor: "next/+" },
      }),
      Response.json({ items: [second], pagination: { hasMore: false } }),
    ]);
    const client = yield* connect(http.transport);
    const projects = yield* client
      .streamProjects(TeamId.TeamId.make(7))
      .pipe(Stream.runCollect);
    expect(projects).toEqual([project, second]);
    expect(routes(http.requests)).toEqual([
      ["GET", "https://api.convex.dev/v1/teams/7/projects"],
      ["GET", "https://api.convex.dev/v1/teams/7/projects?cursor=next%2F%2B"],
    ]);
    for (const request of http.requests) {
      expect(request.headers.get("authorization")).toBe(
        `Bearer ${Redacted.value(managementToken)}`,
      );
    }
  }),
);

it.effect("fails a project stream whose cursor is missing or repeats", () =>
  Effect.gen(function* () {
    const http = respond([
      Response.json({ items: [], pagination: { hasMore: true } }),
      Response.json({
        items: [],
        pagination: { hasMore: true, nextCursor: "same" },
      }),
      Response.json({
        items: [],
        pagination: { hasMore: true, nextCursor: "same" },
      }),
    ]);
    const client = yield* connect(http.transport);
    const drain = client
      .streamProjects(TeamId.TeamId.make(7))
      .pipe(Stream.runDrain, Effect.flip);
    const incomplete = yield* drain;
    expect(incomplete).toMatchObject({
      _tag: "ConvexApiError",
      operation: "streamProjects",
      code: "InvalidResponse",
    });
    const repeated = yield* drain;
    expect(repeated).toMatchObject({
      _tag: "ConvexApiError",
      operation: "streamProjects",
      code: "InvalidPagination",
    });
    expect(http.requests).toHaveLength(3);
  }),
);

it.effect(
  "creates, reads, renames, and deletes a project through Convex's endpoints without changing the inputs",
  () =>
    Effect.gen(function* () {
      const created = { id: 42, projectId: 42, slug: "example" };
      const http = respond([
        Response.json(created),
        Response.json(project),
        Response.json({ ...project, name: "Renamed" }),
        new Response(null),
      ]);
      const createInput = { projectName: "Example" };
      const updateInput = { name: "Renamed" };
      const id = ProjectId.ProjectId.make(42);
      const client = yield* connect(http.transport);
      const createResult = yield* client.createProject(
        TeamId.TeamId.make(7),
        createInput,
      );
      expect(createResult).toEqual(created);
      const read = yield* client.getProject(id);
      expect(read).toEqual(project);
      const renamed = yield* client.updateProject(id, updateInput);
      expect(renamed).toEqual({ ...project, name: "Renamed" });
      const deleted = yield* client.deleteProject(id);
      expect(deleted).toBeUndefined();
      expect(routes(http.requests)).toEqual([
        ["POST", "https://api.convex.dev/v1/teams/7/create_project"],
        ["GET", "https://api.convex.dev/v1/projects/42"],
        ["PATCH", "https://api.convex.dev/v1/projects/42"],
        ["POST", "https://api.convex.dev/v1/projects/42/delete"],
      ]);
      const createBody = yield* bodyOf(http.requests[0]);
      expect(createBody).toEqual(createInput);
      const updateBody = yield* bodyOf(http.requests[2]);
      expect(updateBody).toEqual(updateInput);
      expect(createInput).toEqual({ projectName: "Example" });
      expect(updateInput).toEqual({ name: "Renamed" });
    }),
);

it.effect(
  "manages deployments through Convex's endpoints and reads cloud and local ones",
  () =>
    Effect.gen(function* () {
      const local = {
        kind: "local",
        name: "local-instance",
        createTime: 100,
        deploymentType: "dev",
        projectId: 42,
        creator: 1,
        port: 3210,
        deviceName: "laptop",
        isActive: true,
      };
      const http = respond([
        Response.json([deployment, local]),
        Response.json(deployment),
        Response.json(deployment),
        new Response(null, { status: 200 }),
        new Response(null, { status: 204 }),
      ]);
      const input = {
        type: "custom",
        reference: "branch/main",
        region: "aws-eu-west-1",
        class: "s16",
      } satisfies ConvexClient.CreateDeploymentInput;
      const update = {
        reference: "branch/next",
        expiresAt: null,
        sendLogsToClient: false,
      } satisfies ConvexClient.UpdateDeploymentInput;
      const id = ProjectId.ProjectId.make(42);
      const client = yield* connect(http.transport);
      const listed = yield* client.listDeployments(id);
      expect(listed).toEqual([deployment, local]);
      const read = yield* client.getDeployment(
        DeploymentName.DeploymentName.make("name/with slash"),
      );
      expect(read).toEqual(deployment);
      const created = yield* client.createDeployment(id, input);
      expect(created).toEqual(deployment);
      const updated = yield* client.updateDeployment(happyOtter, update);
      expect(updated).toBeUndefined();
      const deleted = yield* client.deleteDeployment(happyOtter);
      expect(deleted).toBeUndefined();
      expect(routes(http.requests)).toEqual([
        ["GET", "https://api.convex.dev/v1/projects/42/list_deployments"],
        ["GET", "https://api.convex.dev/v1/deployments/name%2Fwith%20slash"],
        ["POST", "https://api.convex.dev/v1/projects/42/create_deployment"],
        ["PATCH", "https://api.convex.dev/v1/deployments/happy-otter-123"],
        [
          "POST",
          "https://api.convex.dev/v1/deployments/happy-otter-123/delete",
        ],
      ]);
      const createBody = yield* bodyOf(http.requests[2]);
      expect(createBody).toEqual(input);
      const updateBody = yield* bodyOf(http.requests[3]);
      expect(updateBody).toEqual(update);
    }),
);

it.effect(
  "returns an issued deploy key redacted, lists unknown key actions, and revokes by key or name",
  () =>
    Effect.gen(function* () {
      const key = {
        id: 5,
        name: "automation",
        creationTime: 100,
        allowedActions: [
          "deployment:env:view",
          "deployment:aiGateway:use",
          "deployment:future:action",
        ],
      };
      const http = respond([
        Response.json({ deployKey: Redacted.value(deployKey) }),
        Response.json([key]),
        new Response(null),
        new Response(null),
      ]);
      const input = {
        name: "automation",
        allowedActions: ["deployment:env:view"],
      } satisfies ConvexClient.CreateDeployKeyInput;
      const client = yield* connect(http.transport);
      const created = yield* client.createDeployKey(happyOtter, input);
      expect(Redacted.value(created.deployKey)).toBe(Redacted.value(deployKey));
      const shown = yield* render(created);
      expect(shown).not.toContain(Redacted.value(deployKey));
      const keys = yield* client.listDeployKeys(happyOtter);
      expect(keys).toEqual([key]);
      yield* client.deleteDeployKey(happyOtter, created.deployKey);
      yield* client.deleteDeployKey(happyOtter, key.name);
      const keysUrl = "https://api.convex.dev/v1/deployments/happy-otter-123";
      expect(routes(http.requests)).toEqual([
        ["POST", `${keysUrl}/create_deploy_key`],
        ["GET", `${keysUrl}/list_deploy_keys`],
        ["POST", `${keysUrl}/delete_deploy_key`],
        ["POST", `${keysUrl}/delete_deploy_key`],
      ]);
      const createBody = yield* bodyOf(http.requests[0]);
      expect(createBody).toEqual(input);
      const revokeByKey = yield* bodyOf(http.requests[2]);
      expect(revokeByKey).toEqual({ id: Redacted.value(deployKey) });
      const revokeByName = yield* bodyOf(http.requests[3]);
      expect(revokeByName).toEqual({ id: "automation" });
    }),
);

it.effect("keeps a revoked key out of a failed revocation", () =>
  Effect.gen(function* () {
    const http = respond([
      Response.json({ message: Redacted.value(deployKey) }, { status: 500 }),
    ]);
    const client = yield* connect(http.transport);
    const error = yield* client
      .deleteDeployKey(happyOtter, deployKey)
      .pipe(Effect.flip);
    const body = yield* bodyOf(http.requests[0]);
    expect(body).toEqual({ id: Redacted.value(deployKey) });
    expect(error).toMatchObject({
      _tag: "ConvexApiError",
      operation: "deleteDeployKey",
      code: "HttpError",
      status: 500,
    });
    const shown = yield* render(error);
    expect(shown).not.toContain(Redacted.value(deployKey));
    expect(http.requests).toHaveLength(1);
  }),
);

it.effect(
  "reads and writes variables with only a deploy key and keeps their values redacted",
  () =>
    Effect.gen(function* () {
      const secret = "environment-test-only-secret";
      const http = respond([
        Response.json({ environmentVariables: { API_KEY: secret, EMPTY: "" } }),
        new Response(null),
      ]);
      const changes = {
        API_KEY: Redacted.make(secret),
        PLAIN: "plain",
        REMOVE: null,
      };
      const client = yield* connect(http.transport, {}).pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({}),
        ),
      );
      const values = yield* client.listEnvironmentVariables(
        `${deploymentUrl}/`,
        deployKey,
      );
      expect(Record.map(values, Redacted.value)).toEqual({
        API_KEY: secret,
        EMPTY: "",
      });
      const shown = yield* render(values);
      expect(shown).not.toContain(secret);
      yield* client.updateEnvironmentVariables(
        deploymentUrl,
        deployKey,
        changes,
      );
      expect(routes(http.requests)).toEqual([
        ["GET", `${deploymentUrl}/api/v1/list_environment_variables`],
        ["POST", `${deploymentUrl}/api/v1/update_environment_variables`],
      ]);
      for (const request of http.requests) {
        expect(request.headers.get("authorization")).toBe(
          `Convex ${Redacted.value(deployKey)}`,
        );
      }
      const body = yield* bodyOf(http.requests[1]);
      expect(body).toEqual({
        changes: [
          { name: "API_KEY", value: secret },
          { name: "PLAIN", value: "plain" },
          { name: "REMOVE", value: null },
        ],
      });
      expect(Redacted.isRedacted(changes.API_KEY)).toBe(true);
      expect(Record.keys(changes)).toEqual(["API_KEY", "PLAIN", "REMOVE"]);
    }),
);

it.effect(
  "reads the access token from configuration when a management operation runs",
  () =>
    Effect.gen(function* () {
      const http = respond([Response.json(project), Response.json(project)]);
      const client = yield* connect(http.transport, {}).pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          configured("layer-token"),
        ),
      );
      const id = ProjectId.ProjectId.make(42);
      yield* client.getProject(id);
      yield* client
        .getProject(id)
        .pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            configured("call-token"),
          ),
        );
      expect(
        Array.map(http.requests, (request) =>
          request.headers.get("authorization"),
        ),
      ).toEqual(["Bearer layer-token", "Bearer call-token"]);
    }),
);

it.effect(
  "refuses an untrusted origin for every deployment operation before sending the key",
  () =>
    Effect.gen(function* () {
      const http = respond([]);
      const client = yield* connect(http.transport);
      for (const location of [
        "http://happy-otter-123.convex.cloud",
        "https://secret@happy-otter-123.convex.cloud",
        "https://happy-otter-123.convex.cloud/?secret=value",
        "https://happy-otter-123.convex.cloud/#secret",
        "https://happy-otter-123.convex.cloud/path",
        "https://happy-otter-123.convex.cloud:444",
        "https://happy-otter-123.convex.cloud.attacker.example",
        "https://attacker.example",
        "not a URL",
      ]) {
        for (const operation of [
          client.listEnvironmentVariables(location, deployKey),
          client.updateEnvironmentVariables(location, deployKey, {}),
          client.getCanonicalUrls(location, deployKey),
        ]) {
          const error = yield* Effect.flip(operation);
          expect(error).toMatchObject({
            _tag: "ConvexApiError",
            code: "InvalidRequest",
          });
          const shown = yield* render(error);
          expect(shown).not.toContain(location);
          expect(shown).not.toContain(Redacted.value(deployKey));
        }
      }
      expect(http.requests).toHaveLength(0);
    }),
);

it.effect.each([false, true])(
  "classifies failure statuses without retrying or keeping the response message (JSON: %s)",
  (json) =>
    Effect.gen(function* () {
      const secret = "untrusted-error-body-secret";
      const failures = [
        [404, { _tag: "ConvexNotFound" }],
        [409, { _tag: "ConvexConflict" }],
        [401, { _tag: "ConvexApiError", code: "HttpError", status: 401 }],
        [429, { _tag: "ConvexApiError", code: "HttpError", status: 429 }],
        [500, { _tag: "ConvexApiError", code: "HttpError", status: 500 }],
        [302, { _tag: "ConvexApiError", code: "HttpError", status: 302 }],
      ] as const;
      const responses = Array.map(failures, ([status]) =>
        json
          ? Response.json({ code: "SomeCode", message: secret }, { status })
          : new Response(secret, { status }),
      );
      const http = respond(responses);
      const client = yield* connect(http.transport);
      for (const [, expected] of failures) {
        const error = yield* client
          .createProject(TeamId.TeamId.make(7), { projectName: "Example" })
          .pipe(Effect.flip);
        expect(error).toMatchObject({
          ...expected,
          operation: "createProject",
        });
        expect(error.convexCode).toBe(json ? "SomeCode" : undefined);
        const shown = yield* render(error);
        expect(shown).not.toContain(secret);
        expect(shown).not.toContain(Redacted.value(managementToken));
      }
      expect(http.requests).toHaveLength(failures.length);
      Array.forEach(responses, (response, index) => {
        expect(response.bodyUsed || http.requests[index]?.signal.aborted).toBe(
          true,
        );
      });
    }),
);

it.effect(
  "keeps missing projects and deployments in the typed not-found channel",
  () =>
    Effect.gen(function* () {
      const http = respond(
        Array.makeBy(4, () => new Response(null, { status: 404 })),
      );
      const client = yield* connect(http.transport);
      const id = ProjectId.ProjectId.make(42);
      for (const operation of [
        client.getProject(id).pipe(Effect.asVoid),
        client.deleteProject(id),
        client.getDeployment(happyOtter).pipe(Effect.asVoid),
        client.deleteDeployment(happyOtter),
      ]) {
        const error = yield* Effect.flip(operation);
        expect(ConvexClient.ConvexNotFound.is(error)).toBe(true);
      }
    }),
);

it.effect("sanitizes malformed and invalid success responses", () =>
  Effect.gen(function* () {
    const secret = "malformed-response-secret";
    const http = respond([
      new Response(secret),
      Response.json({ ...project, id: secret }, { status: 201 }),
      Response.json({ deployKey: { secret } }),
      Response.json([
        {
          id: 5,
          name: "automation",
          creationTime: 100,
          allowedActions: [{ secret }],
        },
      ]),
      Response.json({ environmentVariables: { SECRET: { secret } } }),
    ]);
    const client = yield* connect(http.transport);
    const id = ProjectId.ProjectId.make(42);
    for (const operation of [
      client.getProject(id).pipe(Effect.asVoid),
      client.getProject(id).pipe(Effect.asVoid),
      client
        .createDeployKey(happyOtter, { name: "automation" })
        .pipe(Effect.asVoid),
      client.listDeployKeys(happyOtter).pipe(Effect.asVoid),
      client
        .listEnvironmentVariables(deploymentUrl, deployKey)
        .pipe(Effect.asVoid),
    ]) {
      const error = yield* Effect.flip(operation);
      expect(error).toMatchObject({
        _tag: "ConvexApiError",
        code: "InvalidResponse",
      });
      const shown = yield* render(error);
      expect(shown).not.toContain(secret);
    }
    expect(http.requests).toHaveLength(5);
  }),
);

it.effect(
  "sanitizes a transport failure that carries the request and credentials",
  () =>
    Effect.gen(function* () {
      const secret = "network-test-only-secret";
      const client = yield* connect(
        httpClient((input, init) =>
          Promise.reject(
            new TypeError(`fetch failed: ${secret}`, {
              cause: new Request(input, init),
            }),
          ),
        ),
      );
      const error = yield* client
        .getProject(ProjectId.ProjectId.make(42))
        .pipe(Effect.flip);
      expect(error).toMatchObject({
        _tag: "ConvexApiError",
        code: "TransportError",
      });
      const shown = yield* render(error);
      expect(shown).not.toContain(secret);
      expect(shown).not.toContain(Redacted.value(managementToken));
    }),
);

it.effect("aborts an in-flight request when its fiber is interrupted", () =>
  Effect.gen(function* () {
    const started = Promise.withResolvers<AbortSignal>();
    const client = yield* connect(
      httpClient((input, init) => {
        const { signal } = new Request(input, init);
        const pending = Promise.withResolvers<Response>();
        signal.addEventListener("abort", () => pending.reject(signal.reason), {
          once: true,
        });
        started.resolve(signal);
        return pending.promise;
      }),
    );
    const fiber = yield* client
      .getProject(ProjectId.ProjectId.make(42))
      .pipe(Effect.forkChild);
    const signal = yield* Effect.promise(() => started.promise);
    expect(signal.aborted).toBe(false);
    yield* Fiber.interrupt(fiber);
    expect(signal.aborted).toBe(true);
  }),
);

it.effect.each(["pending", "rejected"] as const)(
  "returns from a void operation without waiting for %s cleanup of an unexpected body",
  (cleanup) =>
    Effect.gen(function* () {
      const body = new ReadableStream<Uint8Array>({
        cancel: () =>
          cleanup === "pending"
            ? Promise.withResolvers<void>().promise
            : Promise.reject(new Error("cleanup failure")),
      });
      const http = respond([new Response(body)]);
      const client = yield* connect(http.transport);
      yield* client.deleteProject(ProjectId.ProjectId.make(42));
      expect(http.requests).toHaveLength(1);
      expect(http.requests[0]?.signal.aborted).toBe(true);
    }),
);
