import { Confect, Convex } from "@confect/alchemy";
import { expect, it } from "@effect/vitest";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { renderStackFailure, stackFixture } from "../fixtures/StackFixture.js";

const existingDeployment = () => {
  const fake = ConvexFake.make();
  const hosted = fake.addDeployment(fake.addProject("Notes").id, {
    reference: "notes",
  });
  return {
    fake,
    target: {
      name: hosted.name,
      url: `https://${hosted.name}.convex.cloud`,
    },
    deployKey: fake.issueKey(hosted.name, "ci").deployKey,
  };
};

const readEnvironmentValues = (
  fake: ConvexFake.ConvexFake,
  deploymentName: string,
) => Record.map(fake.env(deploymentName), Redacted.value);

const count = (fake: ConvexFake.ConvexFake, operation: ConvexFake.Operation) =>
  Array.filter(fake.calls, (calledOperation) => calledOperation === operation)
    .length;

type Existing = ReturnType<typeof existingDeployment>;

const authoritativeWriter = ({ target, deployKey }: Existing, name: string) =>
  Convex.EnvironmentVariable("W", {
    deployment: target,
    deployKey,
    name,
    value: "initial",
  }).pipe(RemovalPolicy.destroy());

it.effect(
  "replaces a renamed variable and unsets the old name only under RemovalPolicy.destroy",
  () =>
    Effect.gen(function* () {
      for (const destroy of [true, false]) {
        const existing = existingDeployment();
        const { fake, target, deployKey } = existing;
        const writer = (name: string) =>
          destroy
            ? authoritativeWriter(existing, name)
            : Convex.EnvironmentVariable("W", {
                deployment: target,
                deployKey,
                name,
                value: "initial",
              });
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        yield* fixture.deploy(writer("A").pipe(Effect.asVoid));
        yield* fixture.deploy(writer("B").pipe(Effect.asVoid));
        expect(readEnvironmentValues(fake, target.name)).toEqual(
          destroy ? { B: "initial" } : { A: "initial", B: "initial" },
        );
      }
    }),
);

const backendDirectory = import.meta.dirname;

it.effect(
  "writes a declared value before every push, repairing drift without reading, and unsets it only on explicit destroy",
  () =>
    Effect.gen(function* () {
      for (const destroy of [false, true]) {
        const { fake, target, deployKey } = existingDeployment();
        fake.setEnv(target.name, "TOKEN", "hidden-original");
        fake.setEnv(target.name, "OTHER", "untouched");
        const pushed: Array<string | undefined> = [];
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
          run: (command) =>
            Effect.sync(() => {
              if (command.args.includes("deploy")) {
                pushed.push(readEnvironmentValues(fake, target.name).TOKEN);
              }
              return 0;
            }),
        });
        const declared = (value: string) =>
          Effect.gen(function* () {
            const write = Convex.EnvironmentVariable("Token", {
              deployment: target,
              deployKey,
              name: "TOKEN",
              value: Redacted.make(value),
            });
            const token = yield* destroy
              ? write.pipe(RemovalPolicy.destroy())
              : write;
            yield* Confect.Backend("Backend", {
              deployment: { name: target.name, url: token.url },
              deployKey,
              cwd: backendDirectory,
            });
          });
        yield* fixture.deploy(declared("desired"));
        fake.setEnv(target.name, "TOKEN", "external-drift");
        yield* fixture.deploy(declared("desired"));
        yield* fixture.deploy(declared("rotated"));
        expect(pushed).toEqual(["desired", "desired", "rotated"]);
        yield* fixture.deploy(Effect.void);
        expect(fake.calls).not.toContain("listEnvironmentVariables");
        expect(readEnvironmentValues(fake, target.name)).toEqual(
          destroy
            ? { OTHER: "untouched" }
            : { OTHER: "untouched", TOKEN: "rotated" },
        );
      }
    }),
);

it.effect(
  "refuses a backend whose deployment name and URL disagree before touching its environment, then retries or tears down",
  () =>
    Effect.gen(function* () {
      for (const retry of [false, true]) {
        const { fake, target, deployKey } = existingDeployment();
        fake.setEnv(target.name, "ORIGIN", "original");
        let pushes = 0;
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
          run: (command) =>
            Effect.sync(() => {
              if (command.args.includes("deploy")) {
                pushes++;
              }
              return 0;
            }),
        });
        const backend = (
          name: string,
          credential: Confect.BackendProps["deployKey"],
        ) =>
          Confect.Backend("Backend", {
            deployment: { name, url: target.url },
            deployKey: credential,
            cwd: backendDirectory,
            env: { ORIGIN: "managed" },
          });
        const literal = yield* renderStackFailure(
          fixture.deploy(backend("other-target-12", deployKey)),
        );
        expect(literal).toContain("InvalidTarget");
        const declared = (name: string) =>
          Effect.gen(function* () {
            const declaredDeployKey = yield* Convex.DeployKey("Key", {
              deployment: { name: target.name },
              name: "backend",
            });
            yield* backend(name, declaredDeployKey.deployKey);
          });
        const issued = yield* renderStackFailure(
          fixture.deploy(declared("other-target-12")),
        );
        expect(issued).toContain("InvalidTarget");
        expect(fake.calls).not.toContain("listEnvironmentVariables");
        expect(fake.calls).not.toContain("updateEnvironmentVariables");
        if (retry) {
          yield* fixture.deploy(declared(target.name));
          expect(readEnvironmentValues(fake, target.name)).toEqual({
            ORIGIN: "managed",
          });
        }
        expect(pushes).toBe(retry ? 1 : 0);
        yield* fixture.deploy(Effect.void);
        expect(readEnvironmentValues(fake, target.name)).toEqual({
          ORIGIN: retry ? "managed" : "original",
        });
        expect(
          Array.map(fake.keys(target.name), (issuedKey) => issuedKey.name),
        ).toEqual(["ci"]);
      }
    }),
);

it.effect(
  "keeps managing a variable when only the deployment URL's trailing slash changes",
  () =>
    Effect.gen(function* () {
      const { fake, target, deployKey } = existingDeployment();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = (address: string) =>
        Convex.EnvironmentVariable("Written", {
          deployment: { name: target.name, url: address },
          deployKey,
          name: "TOKEN",
          value: "desired",
        }).pipe(Effect.asVoid);
      yield* fixture.deploy(declared(`${target.url}/`));
      yield* fixture.deploy(declared(target.url));
      expect(count(fake, "updateEnvironmentVariables")).toBe(2);
      yield* fixture.deploy(Effect.void);
      expect(readEnvironmentValues(fake, target.name)).toEqual({
        TOKEN: "desired",
      });
    }),
);
