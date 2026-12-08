import * as Convex from "@confect/alchemy/Convex";
import * as EnvironmentVariable from "@confect/alchemy/EnvironmentVariable";
import * as Offline from "./fixtures/Offline";
import * as OfflineProvider from "./fixtures/OfflineProvider";
import { stackContext } from "./fixtures/StackContext";
import { renderStackFailure, stackFixture } from "./fixtures/StackFixture";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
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
  "replaces the variable when its name, its cloud deployment, or its kind of target changes and otherwise leaves the action to the engine",
  () =>
    Effect.gen(function* () {
      const provider = yield* OfflineProvider.build(
        EnvironmentVariable.EnvironmentVariable.Provider,
        EnvironmentVariable.EnvironmentVariableProvider(),
      );
      const diff = OfflineProvider.diffThrough<
        EnvironmentVariable.EnvironmentVariableProps,
        EnvironmentVariable.EnvironmentVariableAttributes
      >(provider);
      const planAction = (
        oldVariableProps: EnvironmentVariable.EnvironmentVariableProps,
        newVariableProps: Parameters<typeof diff>[0]["news"],
      ) =>
        diff({
          news: newVariableProps,
          olds: oldVariableProps,
          output: { name: oldVariableProps.name, url: "unused" },
        }).pipe(Effect.map((plannedDiff) => plannedDiff?.action));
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
        undefined,
        "replace",
        "replace",
        undefined,
        "replace",
        "replace",
        undefined,
        "replace",
        undefined,
      ]);
    }).pipe(Effect.provide(stackContext)),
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

it.live(
  "keeps unsetting a removed variable while its deleted deployment answers 503, and treats the 404 that follows as unset",
  () =>
    Effect.gen(function* () {
      const answers = { unavailable: 0 };
      const statuses: Array<number> = [];
      const fixture = stackFixture({
        fetch: () =>
          Effect.sync(() => {
            const status =
              answers.unavailable === 0
                ? 200
                : statuses.length < answers.unavailable
                  ? 503
                  : 404;
            if (answers.unavailable > 0) {
              statuses.push(status);
            }
            return new Response(null, { status });
          }),
      });
      yield* fixture.deploy(
        Convex.EnvironmentVariable("Managed", {
          ...cloudTarget("notes-9"),
          name: "MANAGED",
          value: "desired",
        }).pipe(Effect.asVoid),
      );
      answers.unavailable = 4;
      yield* fixture.deploy(Effect.void);
      expect(statuses).toEqual([503, 503, 503, 503, 404]);
    }),
);
