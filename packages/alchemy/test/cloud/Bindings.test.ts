import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import { afterAll, expect } from "@effect/vitest";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import { vi } from "vitest";
import * as App from "../fixtures/App.js";
import * as Cloud from "./Cloud.js";

// The scratch stacks read their configuration from the environment once, when
// the file's first test starts.
vi.stubEnv("SETTINGS_REGION", "eu-west-1");

const { test, sandbox } = Cloud.make();

afterAll(() => {
  vi.unstubAllEnvs();
});

test.provider(
  "deploys functions to a cloud deployment with the variables their bindings record, and each kind of function reads them",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const projectDirectory = yield* App.makeProject;
      const deployed = yield* stack.deploy(
        Effect.gen(function* () {
          const project = yield* Convex.Project("Project", {
            name: cloudSandbox.projectName("bindings"),
          }).pipe(RemovalPolicy.destroy());
          const deployment = yield* Convex.Deployment("Deployment", {
            projectId: project.projectId,
            type: "prod",
            reference: "notes",
          }).pipe(RemovalPolicy.destroy());
          const deployKey = yield* Convex.DeployKey("Key", {
            deployment,
            name: "ci",
            allowedActions: Confect.backendDeployKeyActions,
          });
          const functions = yield* App.AppFunctions("Functions", {
            deployment: { name: deployment.name, url: deployment.url },
            deployKey: deployKey.deployKey,
            cwd: projectDirectory,
          });
          return { url: functions.convexCloudUrl };
        }),
      );
      const settings = { ...App.boundSettings, region: "eu-west-1" };
      const read = yield* App.readSettings(deployed.url);
      expect(read).toEqual({
        query: settings,
        mutation: settings,
        action: settings,
        nodeAction: settings,
      });
      yield* stack.destroy();
    }),
  300_000,
);
