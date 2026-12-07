import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import * as Root from "@confect/alchemy";
import { expect, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";

it("accepts the documented provisioning stack without running it", () => {
  const stack = Alchemy.Stack(
    "Notes",
    { providers: Convex.providers(), state: Alchemy.localState() },
    Effect.gen(function* () {
      const project = yield* Convex.Project("Project", {
        teamId: yield* Config.schema(Convex.TeamId.TeamId, "CONVEX_TEAM_ID"),
        name: "notes-production",
      });
      const deployment = yield* Convex.Deployment("Deployment", {
        projectId: project.projectId,
        type: "prod",
        reference: "notes-production",
      });
      const deployKey = yield* Convex.DeployKey("DeployKey", {
        deployment,
        allowedActions: ["deployment:deploy", "deployment:env:write"],
      });
      const token = yield* Convex.EnvironmentVariable("ServiceToken", {
        deployment,
        deployKey: deployKey.deployKey,
        name: "SERVICE_TOKEN",
        value: yield* Config.Redacted("SERVICE_TOKEN"),
      });
      const backend = yield* Confect.Backend("Backend", {
        deployment: { name: deployment.name, url: token.url },
        deployKey: deployKey.deployKey,
        cwd: "apps/backend",
      });
      return { url: backend.url };
    }),
  );
  expect(Effect.isEffect(stack)).toBe(true);
});

it("accepts a supplied deploy key without a management token", () => {
  const stack = Alchemy.Stack(
    "Notes",
    { providers: Convex.providers(), state: Alchemy.localState() },
    Effect.gen(function* () {
      const backend = yield* Confect.Backend("Backend", {
        deployment: {
          name: "happy-animal-123",
          url: "https://happy-animal-123.convex.cloud",
        },
        deployKey: yield* Config.Redacted("CONVEX_DEPLOY_KEY"),
        cwd: "apps/backend",
      });
      return { url: backend.url };
    }),
  );
  expect(Effect.isEffect(stack)).toBe(true);
});

it("accepts a self-hosted backend's URL and admin key without a management token", () => {
  const stack = Alchemy.Stack(
    "Notes",
    { providers: Convex.providers(), state: Alchemy.localState() },
    Effect.gen(function* () {
      const target = {
        selfHostedUrl: yield* Config.String("CONVEX_SELF_HOSTED_URL"),
        adminKey: yield* Config.Redacted("CONVEX_SELF_HOSTED_ADMIN_KEY"),
      };
      const token = yield* Convex.EnvironmentVariable("ServiceToken", {
        ...target,
        name: "SERVICE_TOKEN",
        value: yield* Config.Redacted("SERVICE_TOKEN"),
      });
      const backend = yield* Confect.Backend("Backend", {
        selfHostedUrl: token.url,
        adminKey: target.adminKey,
        cwd: "apps/backend",
      });
      return { url: backend.convexCloudUrl };
    }),
  );
  expect(Effect.isEffect(stack)).toBe(true);
});

it("exports only what function code may import from the package root", () => {
  expect(Record.keys(Root)).toEqual(["Bindings"]);
});
