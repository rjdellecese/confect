import { Convex } from "@confect/alchemy";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { stackFixture, renderStackFailure } from "../fixtures/StackFixture.js";
import * as ConvexFake from "../fixtures/ConvexFake.js";

const opaque = Redacted.make("opaque-issued-key");

const isOpaque = (deployKey: Redacted.Redacted<string>) =>
  Redacted.value(deployKey) === Redacted.value(opaque);

const notes = (fake: ConvexFake.ConvexFake) => {
  const { name } = fake.addDeployment(fake.addProject("Notes").id, {
    reference: "notes",
  });
  return { name, url: `https://${name}.convex.cloud` };
};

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
