import * as Convex from "@confect/alchemy/Convex";
import type * as ProjectId from "@confect/platform/ProjectId";
import { expect } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Network from "../fixtures/Network.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as Cloud from "./Cloud.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

const keysNamed = (
  deployment: OutOfBand.DeploymentTarget,
  names: ReadonlyArray<string>,
) =>
  Effect.forEach(
    names,
    (name) =>
      Convex.DeployKey(name, {
        name,
        deployment,
        allowedActions: ["deployment:deploy"],
      }),
    { concurrency: 1 },
  );

for (const allowed of [false, true]) {
  test.provider(
    `refuses a project that appears after planning, then manages it on the next deploy only with adoption (adoption: ${allowed})`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const projectName = cloudSandbox.projectName("found");
        const foundProjectIds: Array<ProjectId.ProjectId> = [];
        cloudSandbox.network.on("listProjects", (forward) =>
          forward.pipe(
            Effect.tap(() => {
              cloudSandbox.network.on("listProjects", undefined);
              return OutOfBand.createProject(cloudSandbox, "found").pipe(
                Effect.map((projectId) => foundProjectIds.push(projectId)),
                Effect.orDie,
              );
            }),
          ),
        );
        const declared = Convex.Project("Project", { name: projectName }).pipe(
          adopt(allowed),
          Effect.map((project) => project.projectId),
        );
        const late = yield* renderStackFailure(stack.deploy(declared));
        expect(late).toContain("OwnedBySomeoneElse");
        if (allowed) {
          const projectId = yield* stack.deploy(declared);
          expect([projectId]).toEqual(foundProjectIds);
        } else {
          const planned = yield* renderStackFailure(stack.deploy(declared));
          expect(planned).toContain("OwnedBySomeoneElse");
        }
        expect(
          Cloud.countCalls(cloudSandbox.network.calls, "createProject"),
        ).toBe(0);
        const namedProjects = yield* OutOfBand.projectsNamed(
          cloudSandbox,
          projectName,
        );
        expect(Array.map(namedProjects, (project) => project.id)).toEqual(
          foundProjectIds,
        );
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "issues keys whose names share a prefix on one deployment",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const names = ["ci-env", "ci_old", "ci"];
      yield* stack.deploy(keysNamed(target, names.slice(0, 2)));
      yield* stack.deploy(keysNamed(target, names));
      yield* stack.deploy(keysNamed(target, names));
      const keyNames = yield* OutOfBand.requestedKeyNames(
        cloudSandbox,
        target.name,
      );
      expect(keyNames).toEqual(["ci", "ci-env", "ci_old"]);
      expect(
        Cloud.countCalls(cloudSandbox.network.calls, "createDeployKey"),
      ).toBe(3);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "fails a variable write to a deployment that answers a bare 404 at once, or a 503 after the platform client's retries",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { target } = yield* OutOfBand.createNotesDeployment(cloudSandbox);
      const deployKey = yield* OutOfBand.issueDeployKey(
        cloudSandbox,
        target.name,
        "ci",
      );
      const token = (value: string) =>
        Convex.EnvironmentVariable("Token", {
          deployment: target,
          deployKey,
          name: "TOKEN",
          value,
        }).pipe(Effect.asVoid);
      yield* stack.deploy(token("first"));
      yield* cloudSandbox.managementClient.deleteDeployment(target.name);
      yield* OutOfBand.awaitForgottenDeployment(target, deployKey);
      const missing = yield* renderStackFailure(stack.deploy(token("second")));
      expect(missing).toMatch(/\bNotFound\b/u);
      cloudSandbox.network.on(
        "updateEnvironmentVariables",
        Network.respond(503),
      );
      const unavailable = yield* renderStackFailure(
        stack.deploy(token("third")),
      );
      expect(unavailable).toContain("ServiceUnavailable");
      cloudSandbox.network.on("updateEnvironmentVariables", undefined);
      expect(
        Cloud.countCalls(
          cloudSandbox.network.calls,
          "updateEnvironmentVariables",
        ),
      ).toBe(5);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  180_000,
);
