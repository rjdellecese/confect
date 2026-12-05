import * as Rec from "effect/Record";
import { Confect, Convex } from "@confect/alchemy";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { StandardCommand } from "effect/process/ChildProcess";
import * as TeamId from "@confect/platform/TeamId";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { stackFixture } from "../fixtures/StackFixture.js";

const workingDirectory = import.meta.dirname;

const readEnvironmentValues = (
  fake: ConvexFake.ConvexFake,
  deploymentName: string,
) => Rec.map(fake.env(deploymentName), Redacted.value);

const recordPush = (log: Array<string>) => (command: StandardCommand) =>
  Effect.sync(() => {
    log.push(command.args.includes("codegen") ? "prepare" : "deploy");
    return 0;
  });

it.effect(
  "writes env to a deployment that Convex deleted and the stack recreated, then pushes there",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const origins: Array<string> = [];
      fake.on("getCanonicalUrls", (proceed, origin) =>
        Effect.sync(() => origins.push(origin)).pipe(Effect.andThen(proceed)),
      );
      const log: Array<string> = [];
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: recordPush(log),
      });
      const declared = Effect.gen(function* () {
        const declaredProject = yield* Convex.Project("Project", {
          teamId: TeamId.TeamId.make(5),
          name: "Notes",
        });
        const declaredDeployment = yield* Convex.Deployment("Deployment", {
          projectId: declaredProject.projectId,
          type: "prod",
          reference: "notes",
        });
        const declaredDeployKey = yield* Convex.DeployKey("Key", {
          deployment: declaredDeployment,
          name: "ci",
          allowedActions: ["deployment:deploy", "deployment:env:write"],
        });
        const backend = yield* Confect.Backend("Backend", {
          deployment: {
            name: declaredDeployment.name,
            url: declaredDeployment.url,
          },
          deployKey: declaredDeployKey.deployKey,
          cwd: workingDirectory,
          env: { ORIGIN: "https://example.com" },
        });
        return backend.url;
      });
      yield* fixture.deploy(declared);
      const [original] = fake.deployments();
      fake.deleteDeployment(original.name);
      const pushedTo = yield* fixture.deploy(declared);
      const [recreated] = fake.deployments();
      expect(recreated.name).not.toBe(original.name);
      expect(pushedTo).toBe(`https://${recreated.name}.convex.cloud`);
      expect(readEnvironmentValues(fake, recreated.name)).toEqual({
        ORIGIN: "https://example.com",
      });
      expect(origins).toEqual([
        `https://${original.name}.convex.cloud`,
        pushedTo,
      ]);
      expect(log).toEqual(["prepare", "deploy", "prepare", "deploy"]);
    }),
);
