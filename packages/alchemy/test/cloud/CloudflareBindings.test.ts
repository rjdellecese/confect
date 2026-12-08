import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import { expect } from "@effect/vitest";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as CloudflareApp from "../fixtures/CloudflareApp.js";
import * as Cloud from "./Cloud.js";

/**
 * The Cloudflare credentials that the test needs and the environment lacks.
 */
const missingCloudflareVariables = Effect.runSync(
  Effect.filter(["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"], (name) =>
    Effect.gen(function* () {
      const value = yield* Config.option(Config.NonEmptyString(name));
      return Option.isNone(value);
    }).pipe(Effect.orElseSucceed(() => true)),
  ),
);

const { test, sandbox } = Cloud.make({ providers: Cloudflare.providers() });

test.providerSkipIf(Array.isReadonlyArrayNonEmpty(missingCloudflareVariables))(
  `deploys functions to a cloud deployment with a Cloudflare KV binding, and a Node action writes to and reads from the namespace${
    Array.isReadonlyArrayNonEmpty(missingCloudflareVariables)
      ? ` (skipped: ${Array.join(missingCloudflareVariables, " and ")} not set)`
      : ""
  }`,
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectDirectory = yield* CloudflareApp.makeProject;
      const deployed = yield* stack.deploy(
        Effect.gen(function* () {
          const project = yield* Convex.Project("Project", {
            name: cloudSandbox.projectName("cloudflare"),
          }).pipe(RemovalPolicy.destroy());
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
          }).pipe(RemovalPolicy.destroy());
          const deployKey = yield* Convex.DeployKey("Key", {
            deployment,
            name: "ci",
            allowedActions: Confect.backendDeployKeyActions,
          });
          const functions = yield* CloudflareApp.AppFunctions("Functions", {
            deployment: { name: deployment.name, url: deployment.url },
            deployKey: deployKey.deployKey,
            cwd: projectDirectory,
          });
          return { url: functions.convexCloudUrl };
        }),
      );
      const value = `stored-${cloudSandbox.projectName("value")}`;
      const read = yield* CloudflareApp.roundTrip(
        deployed.url,
        "greeting",
        value,
      );
      expect(read).toBe(value);
      yield* stack.destroy();
    }),
  300_000,
);
