import { Convex } from "@confect/alchemy";
import type { ManagementApi, ManagementClient } from "@confect/platform";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { adopt } from "alchemy/AdoptPolicy";
import { stackFixture, failureOf } from "./StackFixture.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import * as Array from "effect/Array";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";

const opaque = Redacted.make("opaque-issued-key");

const isOpaque = (key: Redacted.Redacted<string>) =>
  Redacted.value(key) === Redacted.value(opaque);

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
  Array.filter(fake.calls, (op) => op === operation).length;

it.effect(
  "refreshes project output drift and an externally deleted project",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make({ teamId: 1 });
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = Convex.Project("P", {
        teamId: TeamId.TeamId.make(1),
        name: "Managed",
      }).pipe(Effect.map((p) => p.slug));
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
      yield* fake.client.management.updateProject(project.id, {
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
      const d = Convex.Deployment("D", {
        type: "prod",
        projectId: project.id,
        reference: "notes",
      }).pipe(
        adopt(),
        Effect.map((r) => r.url),
      );
      yield* fixture.deploy(d);
      yield* fake.client.management.updateDeployment(name, {
        reference: "changed",
      });
      let plan = yield* fixture.plan(d);
      expect(plan.resources.D.action).toBe("update");
      yield* fixture.deploy(d);
      expect(fake.deployments()).toMatchObject([{ name, reference: "notes" }]);
      live = { deploymentUrl: `https://${name}.us-east-1.convex.cloud` };
      plan = yield* fixture.plan(d);
      expect(plan.resources.D.action).toBe("update");
      const url = yield* fixture.deploy(d);
      expect(url).toBe(live.deploymentUrl);
      live = { ...live, region: "aws-ca-central-1" };
      const changedRegion = yield* failureOf(fixture.plan(d));
      expect(changedRegion).toContain("region");
    }),
);

it.effect(
  "adopts only an explicitly authorized compatible late discovery",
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
          Effect.map((p) => p.projectId),
        );
        if (allowed) {
          const id = yield* fixture.deploy(declared);
          expect(fake.projects()).toMatchObject([{ id, name: "Found" }]);
        } else {
          const diagnostic = yield* failureOf(fixture.deploy(declared));
          expect(diagnostic).toContain("adoption");
        }
        expect(count(fake, "createProject")).toBe(0);
        expect(fake.projects()).toHaveLength(1);
      }
    }),
);

it.effect(
  "borrows with an opaque key and repairs managed drift before pushing code without writing unrelated names",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const deployment = notes(fake);
      const cli = fake.issueKey(deployment.name, "cli").deployKey;
      fake.setEnv(deployment.name, "MANAGED", "initial");
      fake.setEnv(deployment.name, "OTHER", "not owned");
      const log: Array<string> = [];
      fake.on("listEnvironmentVariables", (proceed, _url, key) =>
        isOpaque(key) ? Effect.sync(() => fake.env(deployment.name)) : proceed,
      );
      fake.on("updateEnvironmentVariables", (proceed, _url, key, changes) =>
        isOpaque(key)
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
        const map = yield* Convex.BorrowedEnvironmentVariables("Map", {
          deployment,
          deployKey: opaque,
          variables: { MANAGED: "desired" },
        }).pipe(adopt());
        yield* Convex.Code("Push", {
          deployment: { name: deployment.name, url: map.url },
          deployKey: cli,
          cwd: import.meta.dirname,
        });
      });
      yield* fixture.deploy(declared);
      fake.setEnv(deployment.name, "OTHER", "other changed");
      yield* fixture.deploy(declared);
      fake.setEnv(deployment.name, "MANAGED", "managed drift");
      yield* fixture.deploy(declared);
      expect(log).toEqual(["env", "code", "code", "env", "code"]);
      expect(envOf(fake, deployment.name)).toEqual({
        MANAGED: "desired",
        OTHER: "other changed",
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
        fake.on("deleteDeployKey", (proceed, _name, id) =>
          proceed.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                revoked.push(id);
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
        }).pipe(Effect.map((k) => k.name));
        if (ambiguous) {
          const message = yield* failureOf(fixture.deploy(declared));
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
          const viewOnly = (key: ManagementClient.DeployKey) =>
            key.name === actual
              ? { ...key, allowedActions: ["deployment:env:view"] }
              : key;
          fake.on("listDeployKeys", (proceed) =>
            proceed.pipe(Effect.map(Array.map(viewOnly))),
          );
          const message = yield* failureOf(fixture.plan(declared));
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

const envOf = (fake: ConvexFake.ConvexFake, name: string) =>
  Record.map(fake.env(name), Redacted.value);

const writes = (fake: ConvexFake.ConvexFake) =>
  count(fake, "updateEnvironmentVariables");

const borrowed = (
  { target, deployKey }: ReturnType<typeof hosted>,
  variables: Convex.BorrowedEnvironmentVariablesProps["variables"],
) =>
  Convex.BorrowedEnvironmentVariables("Map", {
    deployment: target,
    deployKey,
    variables,
  }).pipe(Effect.map((map) => map.names));

it.effect(
  "writes only changed borrowed values, repairs drift, and restores the originals on destroy",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "MANAGED", "original");
      fake.setEnv(target.name, "OTHER", "unrelated");
      const declared = borrowed(convex, { MANAGED: "desired" }).pipe(adopt());
      yield* fixture.deploy(declared);
      expect(envOf(fake, target.name)).toEqual({
        MANAGED: "desired",
        OTHER: "unrelated",
      });
      const settled = yield* fixture.plan(declared);
      expect(settled.resources.Map.action).toBe("noop");
      yield* fixture.deploy(declared);
      expect(writes(fake)).toBe(1);
      fake.setEnv(target.name, "MANAGED", "drift");
      fake.setEnv(target.name, "OTHER", "changed elsewhere");
      const drifted = yield* fixture.plan(declared);
      expect(drifted.resources.Map.action).toBe("update");
      yield* fixture.deploy(declared);
      expect(envOf(fake, target.name)).toEqual({
        MANAGED: "desired",
        OTHER: "changed elsewhere",
      });
      yield* fixture.deploy(Effect.void);
      expect(envOf(fake, target.name)).toEqual({
        MANAGED: "original",
        OTHER: "changed elsewhere",
      });
      expect(writes(fake)).toBe(3);
    }),
);

it.effect(
  "borrows existing values only with adoption and restores them when the map releases them",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "MANAGED", "original");
      fake.setEnv(target.name, "OTHER", "unrelated");
      const refused = yield* failureOf(
        fixture.deploy(borrowed(convex, { MANAGED: "desired" })),
      );
      expect(refused).toContain("OwnedBySomeoneElse");
      expect(writes(fake)).toBe(0);
      const adopted = yield* fixture.deploy(
        borrowed(convex, { MANAGED: "desired" }).pipe(adopt()),
      );
      expect(adopted).toEqual(["MANAGED"]);
      expect(envOf(fake, target.name).MANAGED).toBe("desired");
      const released = yield* fixture.deploy(borrowed(convex, {}));
      expect(released).toEqual([]);
      expect(envOf(fake, target.name)).toEqual({
        MANAGED: "original",
        OTHER: "unrelated",
      });
      yield* fixture.deploy(Effect.void);
      expect(writes(fake)).toBe(2);
    }),
);

it.effect(
  "borrows and restores variables named like Object.prototype members",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "constructor", "old-constructor");
      fake.setEnv(target.name, "toString", "old-string");
      const declared = borrowed(convex, {
        constructor: "new-constructor",
        toString: "new-string",
      }).pipe(adopt());
      const names = yield* fixture.deploy(declared);
      expect(names).toEqual(["constructor", "toString"]);
      expect(envOf(fake, target.name)).toEqual({
        constructor: "new-constructor",
        toString: "new-string",
      });
      const settled = yield* fixture.plan(declared);
      expect(settled.resources.Map.action).toBe("noop");
      yield* fixture.deploy(Effect.void);
      expect(envOf(fake, target.name)).toEqual({
        constructor: "old-constructor",
        toString: "old-string",
      });
    }),
);

it.effect(
  "refuses to repair, release, or restore a borrowed map once Convex stops listing one of its names",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "MANAGED", "original");
      fake.setEnv(target.name, "UNLISTED", "original-unlisted");
      const both = { MANAGED: "desired", UNLISTED: "hidden-desired" };
      yield* fixture.deploy(borrowed(convex, both).pipe(adopt()));
      fake.on("listEnvironmentVariables", (proceed) =>
        proceed.pipe(Effect.map(Record.remove("UNLISTED"))),
      );
      fake.setEnv(target.name, "MANAGED", "drift");
      const planned = yield* failureOf(fixture.plan(borrowed(convex, both)));
      expect(planned).toContain("UnreadableEnvironmentVariable");
      const declarations: ReadonlyArray<Record<string, string>> = [
        both,
        { MANAGED: "desired" },
        {},
      ];
      for (const variables of declarations) {
        const refused = yield* failureOf(
          fixture.deploy(borrowed(convex, variables)),
        );
        expect(refused).toContain("UnreadableEnvironmentVariable");
      }
      const destroy = yield* failureOf(fixture.deploy(Effect.void));
      expect(destroy).toContain("UnreadableEnvironmentVariable");
      expect(writes(fake)).toBe(1);
      expect(envOf(fake, target.name).MANAGED).toBe("drift");
      fake.on("listEnvironmentVariables", undefined);
      yield* fixture.deploy(Effect.void);
      expect(envOf(fake, target.name)).toEqual({
        MANAGED: "original",
        UNLISTED: "original-unlisted",
      });
    }),
);

it.effect(
  "accepts an empty borrowed map without adoption and never reads or writes variables",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "OTHER", "unrelated");
      const names = yield* fixture.deploy(borrowed(convex, {}));
      expect(names).toEqual([]);
      yield* fixture.deploy(Effect.void);
      expect(fake.calls).toEqual([]);
      expect(envOf(fake, target.name)).toEqual({ OTHER: "unrelated" });
    }),
);

it.effect(
  "destroys a borrowed map without writing once Convex deleted its deployment, but never plans a 404 as absence",
  () =>
    Effect.gen(function* () {
      const convex = hosted();
      const { fake, fixture, target } = convex;
      fake.setEnv(target.name, "MANAGED", "original");
      const declared = borrowed(convex, { MANAGED: "desired" }).pipe(adopt());
      yield* fixture.deploy(declared);
      fake.deleteDeployment(target.name);
      const unavailable = yield* failureOf(fixture.deploy(Effect.void));
      expect(unavailable).toContain("ServiceUnavailable");
      fake.settle();
      yield* fixture.deploy(Effect.void);
      expect(writes(fake)).toBe(1);
      const missing = yield* failureOf(fixture.plan(declared));
      expect(missing).toMatch(/\bNotFound\b/u);
    }),
);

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
        fake.on("updateEnvironmentVariables", (proceed, _url, key) =>
          proceed.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                keys.push(Redacted.value(key));
              }),
            ),
          ),
        );
        yield* fixture.deploy(token(convex, deployKey, "first"));
        expect(envOf(fake, target.name)).toEqual({
          OTHER: "unrelated",
          TOKEN: "first",
        });
        const plan = yield* fixture.plan(token(convex, deployKey, "first"));
        expect(plan.resources.Token.action).toBe("update");
        yield* fixture.deploy(token(convex, deployKey, "first"));
        const rotated = fake.issueKey(target.name, "rotated").deployKey;
        yield* fixture.deploy(token(convex, rotated, "replacement"));
        expect(envOf(fake, target.name)).toEqual({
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
        const failed = yield* failureOf(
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
      const unavailable = yield* failureOf(
        fixture.deploy(token(convex, deployKey, "value")),
      );
      expect(unavailable).toContain("ServiceUnavailable");
      fake.settle();
      const missing = yield* failureOf(
        fixture.deploy(token(convex, deployKey, "value")),
      );
      expect(missing).toMatch(/\bNotFound\b/u);
      expect(writes(fake)).toBe(3);
    }),
);
