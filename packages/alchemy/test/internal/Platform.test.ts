import * as Platform from "../../src/internal/Platform";
import { httpClient } from "../fixtures/Fetch";
import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { inspect } from "node:util";
import * as ProjectId from "@confect/platform/ProjectId";

const project = {
  id: 42,
  teamId: 7,
  name: "Example",
  slug: "example",
  teamSlug: "team",
  createTime: 100,
  tags: [],
};
const deployKey = Redacted.make("prod:happy-otter-123|deploy-test-only-secret");
const deploymentUrl = "https://happy-otter-123.convex.cloud";

/**
 * Builds the providers' clients over a transport that answers every request
 * with `answer` and records it, with `config` as the configuration that the
 * provider layer sees.
 */
const connect = (
  config: Readonly<Record<string, string>>,
  answer: (request: Request) => Response = () => Response.json(project),
  transport: (
    layer: Layer.Layer<HttpClient.HttpClient>,
  ) => Layer.Layer<HttpClient.HttpClient> = (layer) => layer,
) =>
  Effect.gen(function* () {
    const requests: Array<Request> = [];
    const context = yield* Layer.build(
      Layer.mergeAll(
        transport(
          httpClient((requestInput, requestInit) => {
            const request = new Request(requestInput, requestInit);
            requests.push(request);
            return Promise.resolve(answer(request));
          }),
        ),
        ConfigProvider.layer(ConfigProvider.fromUnknown(config)),
      ),
    );
    const platform = yield* Platform.make.pipe(Effect.provide(context));
    return { platform, requests };
  });

/**
 * Every way a value reaches a log or a report: its JSON encoding, its string
 * form, Node's inspection, and a pretty-printed failure.
 */
const render = (value: unknown) =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value).pipe(
    Effect.map((encodedJson) =>
      Array.join(
        [
          encodedJson,
          String(value),
          inspect(value),
          Cause.pretty(Cause.fail(value)),
        ],
        "\n",
      ),
    ),
  );

it.effect(
  "reads the access token when a management operation runs, preferring the caller's configuration",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect({
        CONVEX_ACCESS_TOKEN: "layer-token",
      });
      const projectId = ProjectId.ProjectId.make(42);
      const read = yield* platform.makeManagementClient.pipe(
        Effect.flatMap((client) => client.getProject(projectId)),
      );
      expect(read).toEqual(project);
      yield* platform.makeManagementClient.pipe(
        Effect.flatMap((client) => client.getProject(projectId)),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ CONVEX_ACCESS_TOKEN: "call-token" }),
        ),
      );
      expect(
        Array.map(requests, (request) => [
          request.url,
          request.headers.get("authorization"),
        ]),
      ).toEqual([
        ["https://api.convex.dev/v1/projects/42", "Bearer layer-token"],
        ["https://api.convex.dev/v1/projects/42", "Bearer call-token"],
      ]);
    }),
);

it.effect.each<{
  readonly name: string;
  readonly config: Readonly<Record<string, string>>;
}>([
  { name: "no", config: {} },
  { name: "an empty", config: { CONVEX_ACCESS_TOKEN: "" } },
  { name: "a blank", config: { CONVEX_ACCESS_TOKEN: "   " } },
  { name: "a spaced", config: { CONVEX_ACCESS_TOKEN: "test-only secret" } },
  { name: "a multiline", config: { CONVEX_ACCESS_TOKEN: "test-only\nsecret" } },
])(
  "fails a management operation with $name access token as a ConfigError that omits the value",
  ({ config }) =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(config);
      const error = yield* Effect.flip(platform.makeManagementClient);
      expect(error._tag).toBe("ConfigError");
      const shown = yield* render(error);
      expect(shown).toContain("CONVEX_ACCESS_TOKEN");
      expect(shown).not.toContain("secret");
      expect(requests).toHaveLength(0);
    }),
);

it.effect.each([
  {
    target: "an ap-southeast-2 deployment",
    origin: "https://happy-otter-123.ap-southeast-2.convex.cloud",
    key: deployKey,
  },
  {
    target: "a ca-central-1 deployment",
    origin: "https://happy-otter-123.ca-central-1.convex.cloud",
    key: deployKey,
  },
  {
    target: "an opaque deploy key",
    origin: deploymentUrl,
    key: Redacted.make("opaque-test-only-key"),
  },
])(
  "reaches the deployment at its own origin without an access token: $target",
  ({ origin, key: presentedDeployKey }) =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect({}, () =>
        Response.json({ environmentVariables: {} }),
      );
      const client = yield* platform.makeDeploymentClient(
        `${origin}/`,
        presentedDeployKey,
      );
      const variables = yield* client.listEnvironmentVariables;
      expect(variables).toEqual({ environmentVariables: {} });
      expect(
        Array.map(requests, (request) => [
          request.url,
          request.headers.get("authorization"),
        ]),
      ).toEqual([
        [
          `${origin}/api/v1/list_environment_variables`,
          `Convex ${Redacted.value(presentedDeployKey)}`,
        ],
      ]);
    }),
);

it.effect(
  "refuses a deployment URL that is not a Convex cloud origin before sending the key",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect({});
      for (const location of [
        "http://happy-otter-123.convex.cloud",
        "https://secret@happy-otter-123.convex.cloud",
        "https://user:secret@happy-otter-123.convex.cloud",
        "https://happy-otter-123.convex.cloud/?secret=value",
        "https://happy-otter-123.convex.cloud/#secret",
        "https://happy-otter-123.convex.cloud/secret",
        "https://happy-otter-123.convex.cloud:444",
        "https://happy-otter-123.convex.cloud.secret.example",
        "https://secret.example",
        "not a secret URL",
      ]) {
        const error = yield* Effect.flip(
          platform.makeDeploymentClient(location, deployKey),
        );
        expect(error).toMatchObject({ _tag: "InvalidTarget", field: "url" });
        const shown = yield* render(error);
        expect(shown).not.toContain("secret");
      }
      expect(requests).toHaveLength(0);
    }),
);

it.effect("refuses an unusable deploy key before sending anything", () =>
  Effect.gen(function* () {
    const { platform, requests } = yield* connect({});
    const wiped = Redacted.make("prod:happy-otter-123|wiped-secret");
    Redacted.wipeUnsafe(wiped);
    for (const malformedDeployKey of [
      Redacted.make(""),
      Redacted.make("prod:happy-otter-123|spaced secret"),
      Redacted.make("prod:happy-otter-123|line\nsecret"),
      wiped,
    ]) {
      const error = yield* Effect.flip(
        platform.makeDeploymentClient(deploymentUrl, malformedDeployKey),
      );
      expect(error).toMatchObject({
        _tag: "InvalidTarget",
        field: "deployKey",
      });
      const shown = yield* render(error);
      expect(shown).not.toContain("secret");
    }
    expect(requests).toHaveLength(0);
  }),
);

it.effect(
  "sends both APIs' requests through the HttpClient it was built with",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(
        { CONVEX_ACCESS_TOKEN: "layer-token" },
        (request) =>
          new URL(request.url).origin === deploymentUrl
            ? Response.json({
                convexCloudUrl: deploymentUrl,
                convexSiteUrl: deploymentUrl,
              })
            : Response.json(project),
        (layer) =>
          Layer.effect(
            HttpClient.HttpClient,
            Effect.map(
              Effect.service(HttpClient.HttpClient),
              HttpClient.mapRequest(
                HttpClientRequest.setHeader("x-build", "build"),
              ),
            ),
          ).pipe(Layer.provide(layer)),
      );
      yield* platform.makeManagementClient.pipe(
        Effect.flatMap((client) =>
          client.getProject(ProjectId.ProjectId.make(42)),
        ),
      );
      yield* platform
        .makeDeploymentClient(deploymentUrl, deployKey)
        .pipe(Effect.flatMap((client) => client.getCanonicalUrls));
      expect(
        Array.map(requests, (request) => request.headers.get("x-build")),
      ).toEqual(["build", "build"]);
    }),
);
