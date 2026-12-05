import { Convex } from "@confect/alchemy";
import * as EnvironmentVariable from "@confect/alchemy/EnvironmentVariable";
import { Credentials } from "../src/internal/Credentials";
import * as Offline from "./fixtures/Offline";
import { renderStackFailure, stackFixture } from "./fixtures/StackFixture";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

const cloudTarget = (deploymentName: string) => ({
  deployment: {
    name: deploymentName,
    url: `https://${deploymentName}.convex.cloud`,
  },
  deployKey: Redacted.make(`prod:${deploymentName}|env`),
});

const selfHostedTarget = (selfHostedUrl: string) => ({
  selfHostedUrl,
  adminKey: Redacted.make("convex-self-hosted|admin"),
});

it("accepts either a cloud deployment with a deploy key or a self-hosted backend with an admin key, but not a mix", () => {
  const variable = { name: "API_URL", value: "https://example.com" };
  expectTypeOf({
    ...cloudTarget("happy-otter-123"),
    ...variable,
  }).toExtend<EnvironmentVariable.EnvironmentVariableProps>();
  expectTypeOf({
    ...selfHostedTarget("http://127.0.0.1:3210"),
    ...variable,
  }).toExtend<EnvironmentVariable.EnvironmentVariableProps>();
  expectTypeOf({
    ...cloudTarget("happy-otter-123"),
    selfHostedUrl: "http://127.0.0.1:3210",
    ...variable,
  }).not.toExtend<EnvironmentVariable.EnvironmentVariableProps>();
});

it.effect(
  "replaces the variable when its name, its cloud deployment, or its kind of target changes and otherwise writes it again",
  () =>
    Effect.gen(function* () {
      const offline = Offline.make();
      const services = yield* Layer.build(
        Layer.mergeAll(
          offline.layer,
          Layer.succeed(
            Credentials,
            Effect.die("No management call is expected"),
          ),
        ),
      );
      const provider = yield* Effect.provide(
        EnvironmentVariable.provider,
        services,
      );
      const planAction = (
        oldVariableProps: EnvironmentVariable.EnvironmentVariableProps,
        newVariableProps: Parameters<typeof provider.diff>[0]["news"],
      ) =>
        provider
          .diff({
            id: "Variable",
            fqn: "Variable",
            instanceId: "first",
            news: newVariableProps,
            olds: oldVariableProps,
            output: { name: oldVariableProps.name, url: "unused" },
            oldBindings: [],
            newBindings: [],
          })
          .pipe(Effect.map((diff) => diff?.action));
      const variable = { name: "API_URL", value: "https://example.com" };
      const onCloud = { ...cloudTarget("notes-1"), ...variable };
      const onSelfHosted = {
        ...selfHostedTarget("http://127.0.0.1:3210"),
        ...variable,
      };
      const actions = yield* Effect.forEach(
        [
          [onCloud, { ...onCloud, value: "https://example.org" }],
          [onCloud, { ...onCloud, name: "SITE_URL" }],
          [onCloud, { ...onCloud, ...cloudTarget("other-2") }],
          [
            onCloud,
            {
              ...onCloud,
              deployment: Output.fromEffect(
                Effect.succeed(cloudTarget("other-2").deployment),
              ),
            },
          ],
          [onCloud, onSelfHosted],
          [onSelfHosted, onCloud],
          [onSelfHosted, { ...onSelfHosted, value: "https://example.org" }],
          [onSelfHosted, { ...onSelfHosted, name: "SITE_URL" }],
          [
            onSelfHosted,
            { ...onSelfHosted, selfHostedUrl: "http://localhost:3210/" },
          ],
        ] as const,
        ([oldVariableProps, newVariableProps]) =>
          planAction(oldVariableProps, newVariableProps),
        { concurrency: 1 },
      );
      expect(actions).toEqual([
        "update",
        "replace",
        "replace",
        "update",
        "replace",
        "replace",
        "update",
        "replace",
        "update",
      ]);
      expect(offline.requests).toEqual([]);
    }),
);

it.effect(
  "refuses a variable whose key or URL does not match its deployment, or whose self-hosted URL or admin key is unusable, before sending the credential",
  () =>
    Effect.gen(function* () {
      const deploymentName = "notes-9";
      const deployKey = Redacted.make(`prod:${deploymentName}|issued-secret`);
      for (const [field, target] of [
        [
          "deployKey",
          {
            deployment: cloudTarget(deploymentName).deployment,
            deployKey: Redacted.make("prod:other-9|misbound-secret"),
          },
        ],
        [
          "url",
          {
            deployment: {
              name: deploymentName,
              url: "https://untrusted.example",
            },
            deployKey,
          },
        ],
        [
          "selfHostedUrl",
          {
            selfHostedUrl: "http://user:misbound-secret@127.0.0.1:3210",
            adminKey: deployKey,
          },
        ],
        [
          "adminKey",
          {
            selfHostedUrl: "http://127.0.0.1:3210",
            adminKey: Redacted.make("misbound secret"),
          },
        ],
      ] as const) {
        const offline = Offline.make();
        const failed = yield* renderStackFailure(
          stackFixture({ httpClient: offline.layer }).deploy(
            Convex.EnvironmentVariable("Token", {
              ...target,
              name: "TOKEN",
              value: "value",
            }).pipe(Effect.asVoid),
          ),
        );
        expect(failed).toContain(`Invalid Convex ${field}`);
        expect(failed).not.toContain("misbound");
        expect(failed).not.toContain(Redacted.value(deployKey));
        expect(offline.requests).toEqual([]);
      }
    }),
);

it.effect(
  "sends a cloud variable's opaque key to its deployment, which decides whether the key grants access",
  () =>
    Effect.gen(function* () {
      const offline = Offline.make();
      yield* renderStackFailure(
        stackFixture({ httpClient: offline.layer }).deploy(
          Convex.EnvironmentVariable("Managed", {
            deployment: cloudTarget("notes-9").deployment,
            deployKey: Redacted.make("opaque-issued-key"),
            name: "MANAGED",
            value: "desired",
          }).pipe(Effect.asVoid),
        ),
      );
      expect(
        Array.map(offline.requests, (request) => [
          request.method,
          request.url,
          request.headers.authorization,
        ]),
      ).toEqual([
        [
          "POST",
          "https://notes-9.convex.cloud/api/v1/update_environment_variables",
          "Convex opaque-issued-key",
        ],
      ]);
    }),
);
