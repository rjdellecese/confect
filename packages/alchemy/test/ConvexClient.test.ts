import * as ConvexClient from "@confect/alchemy/ConvexClient";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { httpClient, mockFetch } from "./fixtures/Fetch.js";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";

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
