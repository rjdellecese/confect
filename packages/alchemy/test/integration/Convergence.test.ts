import { Convex } from "@confect/alchemy";
import type { ManagementApi, ManagementClient } from "@confect/platform";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { adopt } from "alchemy/AdoptPolicy";
import { stackFixture, renderStackFailure } from "../fixtures/StackFixture.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import * as Array from "effect/Array";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";

const opaque = Redacted.make("opaque-issued-key");

const isOpaque = (deployKey: Redacted.Redacted<string>) =>
  Redacted.value(deployKey) === Redacted.value(opaque);

type CloudDeployment = Extract<
  ManagementApi.PlatformDeploymentResponse,
  { readonly kind: "cloud" }
>;

const notes = (fake: ConvexFake.ConvexFake) => {
  const { name } = fake.addDeployment(fake.addProject("Notes").id, {
    reference: "notes",
  });
  return { name, url: `https://${name}.convex.cloud` };
};

const count = (fake: ConvexFake.ConvexFake, operation: ConvexFake.Operation) =>
  Array.filter(fake.calls, (calledOperation) => calledOperation === operation)
    .length;

it.effect(
  "refreshes project output drift and an externally deleted project",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make({ teamId: 1 });
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = Convex.Project("P", {
        teamId: TeamId.TeamId.make(1),
        name: "Managed",
      }).pipe(Effect.map((projectAttributes) => projectAttributes.slug));
      yield* fixture.deploy(declared);
      const [project] = fake.projects();
      fake.on("getProject", (proceed) =>
        proceed.pipe(
          Effect.map((live) => ({
            ...live,
            slug: ProjectSlug.ProjectSlug.make("externally-edited"),
          })),
        ),
      );
      const slug = yield* fixture.deploy(declared);
      expect(slug).toBe("externally-edited");
      yield* fake.client.managementClient.updateProject(project.id, {
        name: "renamed",
      });
      yield* fixture.deploy(declared);
      expect(count(fake, "updateProject")).toBe(2);
      expect(fake.projects()).toMatchObject([
        { id: project.id, name: "Managed" },
      ]);
      fake.deleteProject(project.id);
      yield* fixture.deploy(declared);
      expect(count(fake, "createProject")).toBe(2);
    }),
);

it.effect(
  "checks the live deployment reference, location and immutable region during ordinary planning",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const { name } = fake.addDeployment(project.id, {
        reference: "notes",
        type: "prod",
      });
      let live: Partial<Pick<CloudDeployment, "deploymentUrl" | "region">> = {};
      const observed = (deployment: ManagementApi.PlatformDeploymentResponse) =>
        deployment.kind === "cloud" && deployment.name === name
          ? { ...deployment, ...live }
          : deployment;
      fake.on("getDeployment", (proceed) => proceed.pipe(Effect.map(observed)));
      fake.on("listDeployments", (proceed) =>
        proceed.pipe(Effect.map(Array.map(observed))),
      );
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const deployment = Convex.Deployment("D", {
        type: "prod",
        projectId: project.id,
        reference: "notes",
      }).pipe(
        adopt(),
        Effect.map((deploymentAttributes) => deploymentAttributes.url),
      );
      yield* fixture.deploy(deployment);
      yield* fake.client.managementClient.updateDeployment(name, {
        reference: "changed",
      });
      let plan = yield* fixture.plan(deployment);
      expect(plan.resources.D.action).toBe("update");
      yield* fixture.deploy(deployment);
      expect(fake.deployments()).toMatchObject([{ name, reference: "notes" }]);
      live = { deploymentUrl: `https://${name}.us-east-1.convex.cloud` };
      plan = yield* fixture.plan(deployment);
      expect(plan.resources.D.action).toBe("update");
      const deploymentUrl = yield* fixture.deploy(deployment);
      expect(deploymentUrl).toBe(live.deploymentUrl);
      live = { ...live, region: "aws-ca-central-1" };
      const changedRegion = yield* renderStackFailure(fixture.plan(deployment));
      expect(changedRegion).toContain("region");
    }),
);

it.effect(
  "refuses a project found only after planning, then adopts it on the next deploy only when authorized",
  () =>
    Effect.gen(function* () {
      for (const allowed of [false, true]) {
        const fake = ConvexFake.make({ teamId: 9 });
        let reads = 0;
        fake.on("streamProjects", (proceed) =>
          ++reads === 1
            ? proceed.pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    fake.addProject("Found");
                  }),
                ),
              )
            : proceed,
        );
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const declared = Convex.Project("P", {
          teamId: TeamId.TeamId.make(9),
          name: "Found",
        }).pipe(
          adopt(allowed),
          Effect.map((project) => project.projectId),
        );
        const late = yield* renderStackFailure(fixture.deploy(declared));
        expect(late).toContain("AdoptionRequired");
        if (allowed) {
          const projectId = yield* fixture.deploy(declared);
          expect(fake.projects()).toMatchObject([
            { id: projectId, name: "Found" },
          ]);
        } else {
          const planned = yield* renderStackFailure(fixture.deploy(declared));
          expect(planned).toContain("OwnedBySomeoneElse");
        }
        expect(count(fake, "createProject")).toBe(0);
        expect(fake.projects()).toHaveLength(1);
      }
    }),
);

it.effect(
  "writes a variable with an opaque key before pushing code that depends on it, without writing unrelated names",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const deployment = notes(fake);
      const cliDeployKey = fake.issueKey(deployment.name, "cli").deployKey;
      fake.setEnv(deployment.name, "OTHER", "not owned");
      const log: Array<string> = [];
      fake.on(
        "updateEnvironmentVariables",
        (proceed, _deploymentUrl, requestDeployKey, changes) =>
          isOpaque(requestDeployKey)
            ? Effect.sync(() => {
                expect(changes).toEqual({ MANAGED: "desired" });
                fake.setEnv(deployment.name, "MANAGED", "desired");
                log.push("env");
              })
            : proceed,
      );
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: () =>
          Effect.sync(() => {
            log.push("code");
            return 0;
          }),
      });
      const declared = Effect.gen(function* () {
        const variable = yield* Convex.EnvironmentVariable("Managed", {
          deployment,
          deployKey: opaque,
          name: "MANAGED",
          value: "desired",
        });
        yield* Convex.Code("Push", {
          deployment: { name: deployment.name, url: variable.url },
          deployKey: cliDeployKey,
          cwd: import.meta.dirname,
        });
      });
      yield* fixture.deploy(declared);
      fake.setEnv(deployment.name, "MANAGED", "managed drift");
      yield* fixture.deploy(declared);
      expect(log).toEqual(["env", "code", "env", "code"]);
      expect(readEnvironmentValues(fake, deployment.name)).toEqual({
        MANAGED: "desired",
        OTHER: "not owned",
      });
    }),
);

it.effect(
  "tracks a uniquified key by ID and revokes only a newly issued opaque key when its metadata cannot be verified",
  () =>
    Effect.gen(function* () {
      for (const ambiguous of [false, true]) {
        const fake = ConvexFake.make();
        const deployment = notes(fake);
        const project = fake.addProject("Elsewhere");
        const elsewhere = fake.addDeployment(project.id, {
          reference: "elsewhere",
        });
        fake.issueKey(deployment.name, "preexisting");
        fake.issueKey(elsewhere.name, "writer");
        const issued: Array<string> = [];
        const revoked: Array<string> = [];
        fake.on("createDeployKey", (proceed, name) =>
          proceed.pipe(
            Effect.tap(({ deployKey }) =>
              Effect.sync(() => {
                issued.push(Redacted.value(deployKey));
                if (ambiguous) {
                  fake.issueKey(name, "writer", ["deployment:deploy"]);
                }
              }),
            ),
          ),
        );
        fake.on(
          "deleteDeployKey",
          (proceed, _deploymentName, keyNameOrSecret) =>
            proceed.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  revoked.push(keyNameOrSecret);
                }),
              ),
            ),
        );
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const declared = Convex.DeployKey("K", {
          name: "writer",
          deployment,
          allowedActions: ["deployment:deploy"],
        }).pipe(Effect.map((deployKey) => deployKey.name));
        if (ambiguous) {
          const message = yield* renderStackFailure(fixture.deploy(declared));
          expect(message).toContain("DeployKeyRecoveryRequired");
          expect(issued).toHaveLength(1);
          for (const secret of issued) {
            expect(message).not.toContain(secret);
          }
          expect(revoked).toEqual(issued);
        } else {
          const actual = yield* fixture.deploy(declared);
          expect(actual).toMatch(
            /^writer \(00000000-0000-4000-8000-[\da-f]{12}\)$/u,
          );
          expect(fake.keys(deployment.name)).toMatchObject([
            { name: "preexisting" },
            { name: actual, allowedActions: ["deployment:deploy"] },
          ]);
          yield* fixture.deploy(declared);
          const viewOnly = (deployKeyMetadata: ManagementClient.DeployKey) =>
            deployKeyMetadata.name === actual
              ? {
                  ...deployKeyMetadata,
                  allowedActions: ["deployment:env:view"],
                }
              : deployKeyMetadata;
          fake.on("listDeployKeys", (proceed) =>
            proceed.pipe(Effect.map(Array.map(viewOnly))),
          );
          const message = yield* renderStackFailure(fixture.plan(declared));
          expect(message).toContain("allowedActions");
          expect(revoked).toEqual([]);
        }
      }
    }),
);

const keysNamed = (
  deployment: { readonly name: string; readonly url: string },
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

it.effect("issues keys whose names share a prefix on one deployment", () =>
  Effect.gen(function* () {
    const fake = ConvexFake.make();
    const deployment = notes(fake);
    const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
    const names = ["ci-env", "ci_old", "ci"];
    yield* fixture.deploy(keysNamed(deployment, names.slice(0, 2)));
    yield* fixture.deploy(keysNamed(deployment, names));
    yield* fixture.deploy(keysNamed(deployment, names));
    const keys = fake.keys(deployment.name);
    expect(keys).toHaveLength(names.length);
    for (const name of names) {
      expect(keys).toContainEqual(expect.objectContaining({ name }));
    }
  }),
);

const hosted = () => {
  const fake = ConvexFake.make();
  const target = notes(fake);
  return {
    fake,
    fixture: stackFixture({ fetch: fake.fetch, config: fake.config }),
    target,
    deployKey: fake.issueKey(target.name, "ci").deployKey,
  };
};

const readEnvironmentValues = (fake: ConvexFake.ConvexFake, name: string) =>
  Record.map(fake.env(name), Redacted.value);

const writes = (fake: ConvexFake.ConvexFake) =>
  count(fake, "updateEnvironmentVariables");

const token = (
  { target }: ReturnType<typeof hosted>,
  deployKey: Redacted.Redacted<string>,
  value: string,
) =>
  Convex.EnvironmentVariable("Token", {
    deployment: target,
    deployKey,
    name: "TOKEN",
    value,
  }).pipe(Effect.asVoid);

it.effect(
  "writes a declared variable on every deploy with its current key without reading it",
  () =>
    Effect.gen(function* () {
      for (const exists of [false, true]) {
        const convex = hosted();
        const { fake, fixture, target, deployKey } = convex;
        fake.setEnv(target.name, "OTHER", "unrelated");
        if (exists) {
          fake.setEnv(target.name, "TOKEN", "existing");
        }
        const keys: Array<string> = [];
        fake.on(
          "updateEnvironmentVariables",
          (proceed, _deploymentUrl, requestDeployKey) =>
            proceed.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  keys.push(Redacted.value(requestDeployKey));
                }),
              ),
            ),
        );
        yield* fixture.deploy(token(convex, deployKey, "first"));
        expect(readEnvironmentValues(fake, target.name)).toEqual({
          OTHER: "unrelated",
          TOKEN: "first",
        });
        const plan = yield* fixture.plan(token(convex, deployKey, "first"));
        expect(plan.resources.Token.action).toBe("update");
        yield* fixture.deploy(token(convex, deployKey, "first"));
        const rotated = fake.issueKey(target.name, "rotated").deployKey;
        yield* fixture.deploy(token(convex, rotated, "replacement"));
        expect(readEnvironmentValues(fake, target.name)).toEqual({
          OTHER: "unrelated",
          TOKEN: "replacement",
        });
        expect(keys).toEqual([
          Redacted.value(deployKey),
          Redacted.value(deployKey),
          Redacted.value(rotated),
        ]);
        expect(fake.calls).not.toContain("listEnvironmentVariables");
      }
    }),
);

it.effect(
  "refuses a variable whose key or URL does not match its deployment before sending the key",
  () =>
    Effect.gen(function* () {
      for (const field of ["deployKey", "url"] as const) {
        const convex = hosted();
        const { fake, fixture, target, deployKey } = convex;
        const misbound = Redacted.make("prod:other-9|misbound-secret");
        const failed = yield* renderStackFailure(
          fixture.deploy(
            Convex.EnvironmentVariable("Token", {
              deployment:
                field === "url"
                  ? { name: target.name, url: "https://untrusted.example" }
                  : target,
              deployKey: field === "deployKey" ? misbound : deployKey,
              name: "TOKEN",
              value: "value",
            }).pipe(Effect.asVoid),
          ),
        );
        expect(failed).toContain(`Invalid Convex ${field}`);
        expect(failed).not.toContain("misbound-secret");
        expect(failed).not.toContain(Redacted.value(deployKey));
        expect(fake.calls).toEqual([]);
      }
    }),
);

it.effect(
  "fails a variable write to a deployment that answers 503 or a bare 404",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target, deployKey } = convex;
      yield* fixture.deploy(token(convex, deployKey, "value"));
      fake.deleteDeployment(target.name);
      const unavailable = yield* renderStackFailure(
        fixture.deploy(token(convex, deployKey, "value")),
      );
      expect(unavailable).toContain("ServiceUnavailable");
      fake.settle();
      const missing = yield* renderStackFailure(
        fixture.deploy(token(convex, deployKey, "value")),
      );
      expect(missing).toMatch(/\bNotFound\b/u);
      expect(writes(fake)).toBe(3);
    }),
);
