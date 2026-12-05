import * as EnvironmentVariable from "@confect/alchemy/EnvironmentVariable";
import * as ConvexFake from "./fixtures/ConvexFake";
import { expect, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

it.effect(
  "replaces the variable when its name or deployment changes and otherwise writes it again",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const notes = fake.addDeployment(project.id, { reference: "notes" });
      const other = fake.addDeployment(project.id, { reference: "other" });
      const target = (deployment: { readonly name: string }) => ({
        deployment: {
          name: deployment.name,
          url: `https://${deployment.name}.convex.cloud`,
        },
        deployKey: fake.issueKey(deployment.name, "env").deployKey,
      });
      const oldVariableProps = {
        ...target(notes),
        name: "API_URL",
        value: "https://example.com",
      } satisfies EnvironmentVariable.EnvironmentVariableProps;
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(
        EnvironmentVariable.provider,
        services,
      );
      const planAction = (
        newVariableProps: Parameters<typeof provider.diff>[0]["news"],
      ) =>
        provider
          .diff({
            id: "Variable",
            fqn: "Variable",
            instanceId: "first",
            news: newVariableProps,
            olds: oldVariableProps,
            output: {
              name: oldVariableProps.name,
              url: oldVariableProps.deployment.url,
            },
            oldBindings: [],
            newBindings: [],
          })
          .pipe(Effect.map((diff) => diff?.action));
      const unchanged = yield* planAction({
        ...oldVariableProps,
        value: "https://example.org",
      });
      const renamed = yield* planAction({
        ...oldVariableProps,
        name: "SITE_URL",
      });
      const moved = yield* planAction({
        ...oldVariableProps,
        ...target(other),
      });
      const unresolved = yield* planAction({
        ...oldVariableProps,
        deployment: Output.fromEffect(Effect.succeed(target(other).deployment)),
      });
      expect([unchanged, renamed, moved, unresolved]).toEqual([
        "update",
        "replace",
        "replace",
        "update",
      ]);
      expect(fake.calls).toEqual([]);
    }),
);
