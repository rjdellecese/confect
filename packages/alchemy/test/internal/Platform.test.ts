import * as Credentials from "../../src/internal/Credentials";
import * as Platform from "../../src/internal/Platform";
import { httpClient } from "../fixtures/Fetch";
import { expect, it } from "@effect/vitest";
import { CredentialsUnavailable } from "alchemy/Auth/Resolve";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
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
const adminKey = Redacted.make("convex-self-hosted|admin-test-only-secret");

const cloudTarget = (url: string, credential = deployKey) =>
  ({ _tag: "Cloud", name: "happy-otter-123", url, credential }) as const;

const selfHostedTarget = (url: string, credential = adminKey) =>
  ({ _tag: "SelfHosted", url, credential }) as const;

const noCredentials = Effect.fail(
  CredentialsUnavailable.make({
    provider: "Convex",
    message: "No Convex credentials are configured",
  }),
);

const credentialsWith = (accessToken: Redacted.Redacted<string>) =>
  Effect.succeed(accessToken);

/**
 * Builds the providers' clients over a transport that answers every request
 * with `answer` and records it, with `credentials` as the access token
 * resolution that the provider layer sees.
 */
const connect = (
  credentials: Effect.Effect<Redacted.Redacted<string>, CredentialsUnavailable>,
  answer: (request: Request) => Response = () => Response.json(project),
  transport: (
    layer: Layer.Layer<HttpClient.HttpClient>,
  ) => Layer.Layer<HttpClient.HttpClient> = (layer) => layer,
) =>
  Effect.gen(function* () {
    const requests: Array<Request> = [];
    const context = yield* Layer.build(
      credentials.pipe(
        Credentials.layer,
        Layer.provideMerge(
          transport(
            httpClient((requestInput, requestInit) => {
              const request = new Request(requestInput, requestInit);
              requests.push(request);
              return Promise.resolve(answer(request));
            }),
          ),
        ),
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
  "resolves the access token and builds the management client once, when a management operation first runs, and sends the token as a bearer token",
  () =>
    Effect.gen(function* () {
      const resolutions: Array<string> = [];
      const { platform, requests } = yield* connect(
        Effect.suspend(() => {
          resolutions.push("resolved");
          return credentialsWith(Redacted.make("test-only-token"));
        }),
      );
      expect(resolutions).toEqual([]);
      const read = yield* platform.resolveManagementClient.pipe(
        Effect.flatMap((client) =>
          client.getProject(ProjectId.ProjectId.make(42)),
        ),
      );
      expect(read).toEqual(project);
      expect(resolutions).toEqual(["resolved"]);
      const firstManagementClient = yield* platform.resolveManagementClient;
      const secondManagementClient = yield* platform.resolveManagementClient;
      expect(secondManagementClient).toBe(firstManagementClient);
      expect(resolutions).toEqual(["resolved"]);
      expect(
        Array.map(requests, (request) => [
          request.url,
          request.headers.get("authorization"),
        ]),
      ).toEqual([
        ["https://api.convex.dev/v1/projects/42", "Bearer test-only-token"],
      ]);
    }),
);

it.effect(
  "fails a management operation with the auth provider's error when no credentials resolve",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(noCredentials);
      const error = yield* Effect.flip(platform.resolveManagementClient);
      expect(error).toMatchObject({
        _tag: "CredentialsUnavailable",
        message: "No Convex credentials are configured",
      });
      expect(requests).toHaveLength(0);
    }),
);

const wipedAccessToken = Redacted.make("wiped-secret");
Redacted.wipeUnsafe(wipedAccessToken);

it.effect.each<{
  readonly name: string;
  readonly accessToken: Redacted.Redacted<string>;
  readonly message: string;
}>([
  {
    name: "an empty",
    accessToken: Redacted.make(""),
    message: "The Convex access token is empty",
  },
  {
    name: "a blank",
    accessToken: Redacted.make("   "),
    message: "The Convex access token contains whitespace",
  },
  {
    name: "a spaced",
    accessToken: Redacted.make("test-only secret"),
    message: "The Convex access token contains whitespace",
  },
  {
    name: "a multiline",
    accessToken: Redacted.make("test-only\nsecret"),
    message: "The Convex access token contains whitespace",
  },
  {
    name: "a wiped",
    accessToken: wipedAccessToken,
    message: "The Convex access token can no longer be read",
  },
])(
  "fails a management operation with $name access token before sending it, naming the problem and omitting the value",
  ({ accessToken, message }) =>
    Effect.gen(function* () {
      const { platform, requests } = yield* accessToken.pipe(
        credentialsWith,
        connect,
      );
      const error = yield* Effect.flip(platform.resolveManagementClient);
      expect(error).toMatchObject({
        _tag: "CredentialsUnavailable",
        provider: "Convex",
        message,
      });
      const shown = yield* render(error);
      expect(shown).not.toContain("secret");
      expect(requests).toHaveLength(0);
    }),
);

it.effect.each([
  {
    target: "an ap-southeast-2 deployment",
    origin: "https://happy-otter-123.ap-southeast-2.convex.cloud",
    key: deployKey,
    _tag: "Cloud",
  },
  {
    target: "a ca-central-1 deployment",
    origin: "https://happy-otter-123.ca-central-1.convex.cloud",
    key: deployKey,
    _tag: "Cloud",
  },
  {
    target: "an opaque deploy key",
    origin: deploymentUrl,
    key: Redacted.make("opaque-test-only-key"),
    _tag: "Cloud",
  },
  {
    target: "a self-hosted backend",
    origin: "http://127.0.0.1:3210",
    key: adminKey,
    _tag: "SelfHosted",
  },
  {
    target: "a self-hosted backend behind a path",
    origin: "https://convex.example.com/backend",
    key: adminKey,
    _tag: "SelfHosted",
  },
] as const)(
  "reaches the deployment at its own origin without an access token: $target",
  ({ origin, key: presentedDeployKey, _tag: targetTag }) =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(noCredentials, () =>
        Response.json({ environmentVariables: {} }),
      );
      const client = yield* platform.makeDeploymentClient(
        targetTag === "Cloud"
          ? cloudTarget(`${origin}/`, presentedDeployKey)
          : selfHostedTarget(`${origin}/`, presentedDeployKey),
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
      const { platform, requests } = yield* connect(noCredentials);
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
          platform.makeDeploymentClient(cloudTarget(location)),
        );
        expect(error).toMatchObject({ _tag: "InvalidTarget", field: "url" });
        const shown = yield* render(error);
        expect(shown).not.toContain("secret");
      }
      expect(requests).toHaveLength(0);
    }),
);

it.effect(
  "refuses a self-hosted URL that is not an http or https URL without credentials, query, or fragment before sending the key",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(noCredentials);
      for (const location of [
        "127.0.0.1:3210",
        "happy-otter-123",
        "ftp://convex.example.com",
        "http://secret@convex.example.com",
        "http://user:secret@convex.example.com",
        "http://convex.example.com/?secret=value",
        "http://convex.example.com/#secret",
        "not a secret URL",
      ]) {
        const error = yield* Effect.flip(
          platform.makeDeploymentClient(selfHostedTarget(location)),
        );
        expect(error).toMatchObject({
          _tag: "InvalidTarget",
          field: "selfHostedUrl",
        });
        const shown = yield* render(error);
        expect(shown).not.toContain("secret");
      }
      expect(requests).toHaveLength(0);
    }),
);

it.effect(
  "refuses an unusable deploy key or admin key before sending anything",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(noCredentials);
      const wiped = Redacted.make("prod:happy-otter-123|wiped-secret");
      Redacted.wipeUnsafe(wiped);
      for (const [malformedDeployKey, reason] of [
        [Redacted.make(""), "empty"],
        [
          Redacted.make("prod:happy-otter-123|spaced secret"),
          "contains whitespace",
        ],
        [
          Redacted.make("prod:happy-otter-123|line\nsecret"),
          "contains whitespace",
        ],
        [wiped, "unreadable"],
      ] as const) {
        for (const [target, field] of [
          [cloudTarget(deploymentUrl, malformedDeployKey), "deployKey"],
          [
            selfHostedTarget("http://127.0.0.1:3210", malformedDeployKey),
            "adminKey",
          ],
        ] as const) {
          const error = yield* Effect.flip(
            platform.makeDeploymentClient(target),
          );
          expect(error).toMatchObject({
            _tag: "InvalidTarget",
            field,
            reason,
          });
          const shown = yield* render(error);
          expect(shown).not.toContain("secret");
        }
      }
      expect(requests).toHaveLength(0);
    }),
);

it.effect(
  "sends both APIs' requests through the HttpClient it was built with",
  () =>
    Effect.gen(function* () {
      const { platform, requests } = yield* connect(
        credentialsWith(Redacted.make("test-only-token")),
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
      yield* platform.resolveManagementClient.pipe(
        Effect.flatMap((client) =>
          client.getProject(ProjectId.ProjectId.make(42)),
        ),
      );
      yield* platform
        .makeDeploymentClient(cloudTarget(deploymentUrl))
        .pipe(Effect.flatMap((client) => client.getCanonicalUrls));
      expect(
        Array.map(requests, (request) => request.headers.get("x-build")),
      ).toEqual(["build", "build"]);
    }),
);
