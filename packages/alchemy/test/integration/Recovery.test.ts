import { Confect, Convex } from "@confect/alchemy";
import { expect, it } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Rename from "alchemy/Rename";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { failureOf, stackFixture } from "./StackFixture.js";
import * as DeploymentName from "@confect/platform/DeploymentName";
import type * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";

const key = Redacted.make("prod:lemon-12|deploy");
const deployment = {
  name: DeploymentName.DeploymentName.make("lemon-12"),
  url: "https://lemon-12.convex.cloud",
};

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

const valuesOf = (fake: ConvexFake.ConvexFake, deploymentName: string) =>
  Record.map(fake.env(deploymentName), Redacted.value);

const count = (fake: ConvexFake.ConvexFake, operation: ConvexFake.Operation) =>
  Array.filter(fake.calls, (op) => op === operation).length;

const keyedDeployments = (
  fake: ConvexFake.ConvexFake,
  variables: globalThis.Record<string, string> = {},
) => {
  const issued: globalThis.Record<string, Redacted.Redacted<string>> = {};
  fake.on("createDeployment", (proceed) =>
    proceed.pipe(
      Effect.tap((created) =>
        Effect.sync(() => {
          for (const [name, value] of Record.toEntries(variables)) {
            fake.setEnv(created.name, name, value);
          }
          issued[created.name] = fake.issueKey(created.name, "ci").deployKey;
        }),
      ),
    ),
  );
  return (deploymentName: Output.Output<string>) =>
    deploymentName.pipe(
      Output.map((name: string) =>
        Record.get(issued, name).pipe(Option.getOrThrow),
      ),
    );
};

it.effect(
  "never reissues or revokes a one-time credential after losing the create response",
  () =>
    Effect.gen(function* () {
      const { fake, target } = existingDeployment();
      fake.on("createDeployKey", (proceed) =>
        proceed.pipe(Effect.andThen(Effect.fail(ConvexFake.transportError()))),
      );
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = Convex.DeployKey("Key", {
        deployment: target,
      }).pipe(Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      const retry = yield* failureOf(fixture.deploy(declared));
      expect(retry).toContain("DeployKeyRecoveryRequired");
      const destroy = yield* Effect.exit(fixture.deploy(Effect.void));
      expect(destroy._tag).toBe("Failure");
      expect([
        count(fake, "createDeployKey"),
        count(fake, "deleteDeployKey"),
      ]).toEqual([1, 0]);
    }),
);

it.effect(
  "retries or destroys a deploy key whose unavailable create left no key",
  () =>
    Effect.gen(function* () {
      for (const next of ["retry", "destroy"] as const) {
        const { fake, target } = existingDeployment();
        let unavailable = true;
        fake.on("createDeployKey", (proceed) =>
          Effect.suspend(() => {
            if (!unavailable) {
              return proceed;
            }
            unavailable = false;
            return Effect.fail(ConvexFake.httpError(503));
          }),
        );
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const declared = Convex.DeployKey("Key", {
          deployment: target,
        }).pipe(Effect.asVoid);
        const unavailableKey = yield* failureOf(fixture.deploy(declared));
        expect(unavailableKey).toContain("ServiceUnavailable");
        if (next === "retry") {
          yield* fixture.deploy(declared);
        }
        yield* fixture.deploy(Effect.void);
        expect([
          count(fake, "createDeployKey"),
          count(fake, "deleteDeployKey"),
        ]).toEqual(next === "retry" ? [2, 1] : [1, 0]);
      }
    }),
);

it.effect("destroys after refusing to adopt a deployment of another type", () =>
  Effect.gen(function* () {
    const fake = ConvexFake.make();
    const project = fake.addProject("Notes");
    fake.addDeployment(project.id, { reference: "notes", type: "prod" });
    const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
    const declared = Effect.gen(function* () {
      const p = yield* Convex.Project("Project", {
        teamId: project.teamId,
        name: project.name,
      });
      yield* Convex.Deployment("Deployment", {
        projectId: p.projectId,
        type: "dev",
        reference: "notes",
      }).pipe(RemovalPolicy.destroy());
    }).pipe(adopt());
    const mismatch = yield* failureOf(fixture.deploy(declared));
    expect(mismatch).toContain("DeploymentIdentityChange");
    yield* fixture.deploy(Effect.void);
    expect(
      Array.filter(fake.calls, (op) => /^(?:create|update|delete)/u.test(op)),
    ).toEqual([]);
  }),
);

it.effect(
  "destroys a new deployment after refusing variables it does not have",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const keyFor = keyedDeployments(fake);
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = Effect.gen(function* () {
        const d = yield* Convex.Deployment("Deployment", {
          projectId: project.id,
          type: "prod",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
        yield* Convex.BorrowedEnvironmentVariables("Variables", {
          deployment: d,
          deployKey: keyFor(d.name),
          variables: { A: "new" },
        }).pipe(adopt());
      });
      const missing = yield* failureOf(fixture.deploy(declared));
      expect(missing).toContain("UnreadableEnvironmentVariable");
      yield* fixture.deploy(Effect.void);
      expect([
        fake.deployments(),
        count(fake, "deleteDeployment"),
        count(fake, "updateEnvironmentVariables"),
      ]).toEqual([[], 1, 0]);
    }),
);

it.effect(
  "restores originals after a successful write whose response was lost",
  () =>
    Effect.gen(function* () {
      const { fake, target, deployKey } = existingDeployment();
      fake.setEnv(target.name, "TOKEN", "before");
      let lose = true;
      fake.on("updateEnvironmentVariables", (proceed) =>
        Effect.suspend(() => {
          if (!lose) {
            return proceed;
          }
          lose = false;
          return proceed.pipe(
            Effect.andThen(Effect.fail(ConvexFake.transportError())),
          );
        }),
      );
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = Convex.BorrowedEnvironmentVariables("Borrow", {
        deployment: target,
        deployKey,
        variables: { TOKEN: "after" },
      }).pipe(adopt(), Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      expect(valuesOf(fake, target.name).TOKEN).toBe("after");
      yield* fixture.deploy(Effect.void);
      expect(valuesOf(fake, target.name).TOKEN).toBe("before");
    }),
);

it.effect(
  "never deletes or adopts an unknown project after an interrupted create",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make({ teamId: 3 });
      fake.on("createProject", (proceed) =>
        proceed.pipe(Effect.andThen(Effect.fail(ConvexFake.transportError()))),
      );
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declare = Convex.Project("Project", {
        teamId: TeamId.TeamId.make(3),
        name: "Retained",
      }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declare));
      expect(lost).toContain("TransportError");
      const retry = yield* failureOf(fixture.deploy(declare));
      expect(retry).toContain("adopt");
      yield* fixture.deploy(Effect.void);
      expect(count(fake, "deleteProject")).toBe(0);
    }),
);

const teamProject = (logicalId: string) =>
  Convex.Project(logicalId, { teamId: TeamId.TeamId.make(7) });

it.effect(
  "keeps generated names distinct when a logical ID is reused after renaming",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make({ teamId: 7 });
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(teamProject("Old").pipe(Effect.asVoid));
      const original = fake.projects()[0].name;
      yield* fixture.deploy(
        Effect.gen(function* () {
          yield* teamProject("New").pipe(Rename.renamedFrom("Old"));
          yield* teamProject("Old");
        }),
      );
      const projects = fake.projects();
      expect(projects).toHaveLength(2);
      expect(projects[0].name).toBe(original);
      expect(projects[1].name).not.toBe(original);
    }),
);

it.effect(
  "rejects opaque or conflicting variable names before evaluating any output values",
  () =>
    Effect.gen(function* () {
      let evaluated = 0;
      const value = Output.fromEffect(
        Effect.sync(() => {
          evaluated++;
          return "secret";
        }),
      );
      const fixture = stackFixture();
      const conflict = Convex.BorrowedEnvironmentVariables("Map", {
        deployment,
        deployKey: key,
        variables: { Type: value, FQN: value },
      });
      const message = yield* failureOf(fixture.plan(conflict));
      expect(message).toContain("ConflictingEnvironmentNames");
      const unknown = Convex.BorrowedEnvironmentVariables("Map", {
        deployment,
        deployKey: key,
        variables: Output.fromEffect(
          Effect.sync(() => {
            evaluated++;
            return { A: "private" };
          }),
        ).as<Convex.BorrowedEnvironmentVariablesProps["variables"]>(),
      });
      const other = yield* failureOf(fixture.plan(unknown));
      expect(other).toContain("UnresolvedEnvironmentVariableNames");
      expect(evaluated).toBe(0);
    }),
);

type Existing = ReturnType<typeof existingDeployment>;

const authoritativeWriter = ({ target, deployKey }: Existing, name: string) =>
  Convex.EnvironmentVariable("W", {
    deployment: target,
    deployKey,
    name,
    value: "initial",
  }).pipe(RemovalPolicy.destroy());

const borrowedVariables = ({ target, deployKey }: Existing, origin: string) =>
  Convex.BorrowedEnvironmentVariables("E", {
    deployment: { name: target.name, url: origin },
    deployKey,
    variables: { A: "new" },
  }).pipe(adopt());

it.effect("identity changes cannot replace or delete a managed value", () =>
  Effect.gen(function* () {
    const existing = existingDeployment();
    const { fake, target } = existing;
    fake.setEnv(target.name, "A", "x");
    const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
    yield* fixture.deploy(
      authoritativeWriter(existing, "A").pipe(Effect.asVoid),
    );
    const refused = yield* failureOf(
      fixture.deploy(authoritativeWriter(existing, "B").pipe(Effect.asVoid)),
    );
    expect(refused).toContain("EnvironmentVariableNameChange");
    expect(count(fake, "updateEnvironmentVariables")).toBe(1);
    yield* fixture.deploy(
      borrowedVariables(existing, target.url).pipe(Effect.asVoid),
    );
    const before = count(fake, "updateEnvironmentVariables");
    const moved = yield* failureOf(
      fixture.plan(
        borrowedVariables(
          existing,
          `https://${target.name}.eu-west-1.convex.cloud`,
        ),
      ),
    );
    expect(moved).toContain("EnvironmentTargetChange");
    expect(count(fake, "updateEnvironmentVariables")).toBe(before);
  }),
);

it.effect("redeploys a value whose destroy failed before it finished", () =>
  Effect.gen(function* () {
    const { fake, target, deployKey } = existingDeployment();
    let unavailable = true;
    const writes: Array<string | null> = [];
    fake.on("updateEnvironmentVariables", (proceed, _url, _key, changes) =>
      Effect.suspend(() => {
        const value = Record.values(changes)[0];
        if (value === null && unavailable) {
          unavailable = false;
          return Effect.fail(ConvexFake.httpError(503));
        }
        writes.push(value);
        return proceed;
      }),
    );
    const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
    const declared = Convex.EnvironmentVariable("Write", {
      deployment: target,
      deployKey,
      name: "SECRET",
      value: "new",
    }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
    yield* fixture.deploy(declared);
    const interrupted = yield* failureOf(fixture.deploy(Effect.void));
    expect(interrupted).toContain("ServiceUnavailable");
    yield* fixture.deploy(declared);
    yield* fixture.deploy(Effect.void);
    expect(writes).toEqual(["new", "new", null]);
  }),
);

const keyOnNewDeployment = (
  projectId: ProjectId.ProjectId,
  allowedActions: Input<NonNullable<Convex.DeployKeyProps["allowedActions"]>>,
) =>
  Effect.gen(function* () {
    const d = yield* Convex.Deployment("Deployment", {
      projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deployment: d,
      name: "ci",
      allowedActions,
    });
  });

const variablesOnNewDeployment = (
  projectId: ProjectId.ProjectId,
  deployKey: (
    deploymentName: Output.Output<string>,
  ) => Input<Redacted.Redacted<string>>,
) =>
  Effect.gen(function* () {
    const d = yield* Convex.Deployment("Deployment", {
      projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.BorrowedEnvironmentVariables("Variables", {
      deployment: d,
      deployKey: deployKey(d.name),
      variables: { A: "new" },
    }).pipe(adopt());
  });

it.effect(
  "corrects a key whose first attempt was refused before it issued anything",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const empty = yield* failureOf(
        fixture.deploy(
          keyOnNewDeployment(
            project.id,
            Output.fromEffect(Effect.succeed([])).as<
              NonNullable<Convex.DeployKeyProps["allowedActions"]>
            >(),
          ),
        ),
      );
      expect(empty).toContain("EmptyAllowedActions");
      yield* fixture.deploy(
        keyOnNewDeployment(project.id, ["deployment:deploy"]),
      );
      const [created] = fake.deployments();
      yield* fixture.deploy(Effect.void);
      expect([
        count(fake, "createDeployKey"),
        fake.keys(created.name).length,
      ]).toEqual([1, 0]);
      expect(fake.deployments()).toEqual([created]);
    }),
);

it.effect(
  "corrects a variable map whose key was refused before it wrote anything",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const keyFor = keyedDeployments(fake, { A: "old" });
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const mismatch = yield* failureOf(
        fixture.deploy(
          variablesOnNewDeployment(project.id, () =>
            Redacted.make("prod:other-9|key"),
          ),
        ),
      );
      expect(mismatch).toContain("InvalidTarget");
      const [created] = fake.deployments();
      yield* fixture.deploy(variablesOnNewDeployment(project.id, keyFor));
      expect(valuesOf(fake, created.name).A).toBe("new");
      yield* fixture.deploy(Effect.void);
      expect(valuesOf(fake, created.name).A).toBe("old");
    }),
);

const notesProject = (teamId: number) =>
  Convex.Project("Project", {
    teamId: TeamId.TeamId.make(teamId),
    name: "Notes",
  }).pipe(Effect.asVoid);

const regionalDeployment = (
  projectId: ProjectId.ProjectId,
  region: NonNullable<Convex.DeploymentProps["region"]>,
) =>
  Convex.Deployment("Deployment", {
    projectId,
    type: "prod",
    reference: "notes",
    region,
  }).pipe(Effect.asVoid);

it.effect("lets a rejected create request another team or region", () =>
  Effect.gen(function* () {
    const teams = ConvexFake.make();
    teams.useTeam(5, 99);
    teams.on("createProject", (proceed, teamId) =>
      teamId === TeamId.TeamId.make(99)
        ? Effect.fail(ConvexFake.httpError(400))
        : proceed,
    );
    const projects = stackFixture({ fetch: teams.fetch, config: teams.config });
    const team = yield* failureOf(projects.deploy(notesProject(99)));
    expect(team).toContain("BadRequest");
    yield* projects.deploy(notesProject(5));
    const regions = ConvexFake.make();
    const project = regions.addProject("Notes");
    regions.on("createDeployment", (proceed, _projectId, input) =>
      input.region === "aws-eu-west-1"
        ? Effect.fail(ConvexFake.httpError(400))
        : proceed,
    );
    const deployments = stackFixture({
      fetch: regions.fetch,
      config: regions.config,
    });
    const region = yield* failureOf(
      deployments.deploy(regionalDeployment(project.id, "aws-eu-west-1")),
    );
    expect(region).toContain("BadRequest");
    yield* deployments.deploy(regionalDeployment(project.id, "aws-us-east-1"));
  }),
);

const notes = (logicalId: string) =>
  Effect.gen(function* () {
    const p = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    });
    const d = yield* Convex.Deployment(logicalId, {
      projectId: p.projectId,
      type: "prod",
      reference: "notes",
    });
    const k = yield* Convex.DeployKey("Key", {
      deployment: d,
      name: "ci",
      allowedActions: ["deployment:env:write"],
    });
    yield* Convex.EnvironmentVariable("Token", {
      deployment: d,
      deployKey: k.deployKey,
      name: "TOKEN",
      value: "managed",
    });
  });

it.effect(
  "recreates a deployment that Convex deleted, issues it a key, and rewrites its variable",
  () =>
    Effect.gen(function* () {
      for (const deleted of ["project", "deployment"] as const) {
        const fake = ConvexFake.make();
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        yield* fixture.deploy(notes("Deployment"));
        const first = fake.deployments()[0].name;
        if (deleted === "project") {
          fake.deleteProject(fake.projects()[0].id);
        } else {
          fake.deleteDeployment(first);
        }
        yield* fixture.deploy(notes("Deployment"));
        const second = fake.deployments()[0].name;
        expect(second).not.toBe(first);
        expect(Array.map(fake.projects(), (p) => p.name)).toEqual(["Notes"]);
        expect(Array.map(fake.deployments(), (d) => d.name)).toEqual([second]);
        expect(Array.map(fake.keys(second), (k) => k.name)).toEqual(["ci"]);
        expect(Redacted.value(fake.env(second).TOKEN)).toBe("managed");
        yield* fixture.deploy(Effect.void);
        expect(fake.keys(second)).toEqual([]);
      }
    }),
);

it.effect(
  "recreates a deleted project in the team its declaration now names",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(notesProject(5));
      const moved = yield* failureOf(fixture.plan(notesProject(6)));
      expect(moved).toContain("ProjectTeamChange");
      fake.deleteProject(fake.projects()[0].id);
      fake.useTeam(6);
      yield* fixture.deploy(notesProject(6));
      expect(Array.map(fake.projects(), (p) => p.teamId)).toEqual([6]);
    }),
);

const anchored = (team: "Five" | "Six", renamed: string) =>
  Effect.gen(function* () {
    const five = yield* Convex.Project("Five", {
      teamId: TeamId.TeamId.make(5),
      name: team === "Five" ? renamed : "Five",
    });
    const six = yield* Convex.Project("Six", {
      teamId: TeamId.TeamId.make(6),
      name: team === "Six" ? renamed : "Six",
    });
    yield* Convex.Project("Project", {
      teamId: team === "Five" ? five.teamId : six.teamId,
      name: "Notes",
    });
  });

it.effect(
  "plans a reverted team move whose teams are known only during the apply",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      fake.useTeam(5, 6);
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(anchored("Five", "Five"));
      const moved = yield* failureOf(fixture.deploy(anchored("Six", "Six 2")));
      expect(moved).toContain("ProjectTeamChange");
      yield* fixture.plan(anchored("Five", "Five 2"));
      yield* fixture.deploy(anchored("Five", "Five 2"));
      expect(
        Array.map(
          Array.filter(fake.projects(), (p) => p.name === "Notes"),
          (p) => p.teamId,
        ),
      ).toEqual([5]);
    }),
);

const keyed = (name: string, plain = false) =>
  Effect.gen(function* () {
    const p = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    });
    const d = yield* Convex.Deployment("Deployment", {
      projectId: p.projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deployment: plain ? { name: d.name } : d,
      name,
    });
  });

it.effect(
  "keeps a possibly issued key unresolved until Convex confirms its deployment was deleted",
  () =>
    Effect.gen(function* () {
      for (const [next, plain] of [
        ["hidden", false],
        ["deleted", false],
        ["deleted", true],
      ] as const) {
        const fake = ConvexFake.make();
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        fake.on("createDeployKey", (proceed) =>
          proceed.pipe(
            Effect.andThen(Effect.fail(ConvexFake.transportError())),
          ),
        );
        const lost = yield* failureOf(fixture.deploy(keyed("ci", plain)));
        expect(lost).toContain("TransportError");
        fake.on("createDeployKey", undefined);
        if (next === "hidden") {
          fake.on("listDeployKeys", () =>
            Effect.fail(ConvexFake.httpError(404, "DeploymentNotFound")),
          );
          const hidden = yield* failureOf(fixture.deploy(keyed("ci")));
          expect(hidden).toMatch(/\bNotFound\b/u);
          fake.on("listDeployKeys", undefined);
          const refused = yield* failureOf(fixture.deploy(keyed("ci-2")));
          expect(refused).toContain("may have issued a deploy key");
          expect(
            Array.filter(fake.calls, (op) => op === "createDeployKey"),
          ).toHaveLength(1);
        } else {
          fake.deleteProject(fake.projects()[0].id);
          yield* fixture.deploy(keyed("ci", plain));
          const recreated = fake.deployments()[0].name;
          expect(Array.map(fake.keys(recreated), (k) => k.name)).toEqual([
            "ci",
          ]);
        }
      }
    }),
);

it.effect(
  "keeps a project or deployment that a wrong-team token cannot see",
  () =>
    Effect.gen(function* () {
      for (const hidden of ["project", "deployment"] as const) {
        const fake = ConvexFake.make();
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const declared =
          hidden === "project"
            ? notesProject(5)
            : Convex.Deployment("Deployment", {
                projectId: fake.addProject("Notes").id,
                type: "prod",
                reference: "notes",
              }).pipe(Effect.asVoid);
        yield* fixture.deploy(declared);
        fake.useTeam(6);
        const refused = yield* failureOf(fixture.deploy(declared));
        expect(refused).toMatch(/\bNotFound\b/u);
        fake.useTeam(5);
        yield* fixture.deploy(declared);
        expect(
          Array.filter(fake.calls, String.startsWith("create")),
        ).toHaveLength(1);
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
                pushed.push(valuesOf(fake, target.name).TOKEN);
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
        expect(valuesOf(fake, target.name)).toEqual(
          destroy
            ? { OTHER: "untouched" }
            : { OTHER: "untouched", TOKEN: "rotated" },
        );
      }
    }),
);

const namedProject = (logicalId: string) =>
  Convex.Project(logicalId, {
    teamId: TeamId.TeamId.make(5),
    name: "Notes",
  });

it.effect(
  "never adopts a renamed project at its former logical ID, even when adoption is allowed",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(namedProject("Old").pipe(Effect.asVoid));
      const moved = namedProject("New").pipe(
        Rename.renamedFrom("Old"),
        Effect.asVoid,
      );
      const reused = yield* failureOf(
        fixture.deploy(
          Effect.gen(function* () {
            yield* moved;
            yield* namedProject("Old").pipe(RemovalPolicy.destroy());
          }).pipe(adopt()),
        ),
      );
      expect(reused).toContain("AdoptionRequired");
      yield* fixture.deploy(moved);
      expect(fake.calls).not.toContain("deleteProject");
      expect(Array.map(fake.projects(), (p) => p.name)).toEqual(["Notes"]);
    }),
);

it.effect(
  "lets a resource's adoption setting override the run's --adopt default, whether the deployment is found before or during the apply",
  () =>
    Effect.gen(function* () {
      for (const discovery of ["planned", "late"] as const) {
        for (const [runDefault, resource, adopted] of [
          [false, undefined, false],
          [true, undefined, true],
          [true, false, false],
          [false, true, true],
        ] as const) {
          const fake = ConvexFake.make();
          const existing = fake.addProject("Notes");
          const hosted = fake.addDeployment(existing.id, {
            reference: "notes",
          });
          let hidden = discovery === "late";
          fake.on("listDeployments", (proceed) =>
            Effect.suspend(() => {
              if (!hidden) {
                return proceed;
              }
              hidden = false;
              return Effect.succeed([]);
            }),
          );
          const declared = Effect.gen(function* () {
            const p = yield* Convex.Project("Project", {
              teamId: existing.teamId,
              name: "Notes",
            }).pipe(adopt());
            const declaration = Convex.Deployment("Deployment", {
              projectId: p.projectId,
              type: "prod",
              reference: "notes",
            });
            const d = yield* resource === undefined
              ? declaration
              : declaration.pipe(adopt(resource));
            return d.name;
          });
          const deploy = stackFixture({
            fetch: fake.fetch,
            config: fake.config,
          })
            .deploy(declared)
            .pipe(
              Effect.provideService(AlchemyContext, {
                dotAlchemy: ".alchemy",
                dev: false,
                adopt: runDefault,
              }),
            );
          if (adopted) {
            const first = yield* deploy;
            const second = yield* deploy;
            expect([first, second]).toEqual([hosted.name, hosted.name]);
          } else {
            const refused = yield* failureOf(deploy);
            expect(refused).toContain(
              discovery === "late" ? "AdoptionRequired" : "OwnedBySomeoneElse",
            );
          }
          expect(hidden).toBe(false);
          expect(Array.filter(fake.calls, String.startsWith("create"))).toEqual(
            [],
          );
        }
      }
    }),
);

const withDefaultVariables = (
  fake: ConvexFake.ConvexFake,
  variables: globalThis.Record<string, string>,
) =>
  fake.on("createDeployment", (proceed) =>
    proceed.pipe(
      Effect.tap((created) =>
        Effect.sync(() => {
          for (const [name, value] of Record.toEntries(variables)) {
            fake.setEnv(created.name, name, value);
          }
        }),
      ),
    ),
  );

const backendOnNewDeployment = (env: { readonly ORIGIN: string }) =>
  Effect.gen(function* () {
    const p = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    }).pipe(RemovalPolicy.destroy());
    const d = yield* Convex.Deployment("Deployment", {
      projectId: p.projectId,
      type: "prod",
      reference: "notes",
    }).pipe(RemovalPolicy.destroy());
    const k = yield* Convex.DeployKey("Key", { deployment: d, name: "ci" });
    const backend = yield* Confect.Backend("Backend", {
      deployment: { name: d.name, url: d.url },
      deployKey: k.deployKey,
      cwd: backendDirectory,
      env,
    }).pipe(adopt());
    return backend.url;
  });

it.effect(
  "retries or tears down a new stack whose key request was unavailable, pushing nothing before the key exists",
  () =>
    Effect.gen(function* () {
      for (const retry of [false, true]) {
        const fake = ConvexFake.make();
        withDefaultVariables(fake, { ORIGIN: "original" });
        let unavailable = true;
        fake.on("createDeployKey", (proceed) =>
          Effect.suspend(() => {
            if (!unavailable) {
              return proceed;
            }
            unavailable = false;
            return Effect.fail(ConvexFake.httpError(503));
          }),
        );
        const removed: Array<unknown> = [];
        fake.on("deleteDeployment", (proceed, name) =>
          Effect.suspend(() => {
            removed.push({
              env: valuesOf(fake, name),
              keys: fake.keys(name),
            });
            return proceed;
          }),
        );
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
        const declared = backendOnNewDeployment({
          ORIGIN: "https://example.com",
        });
        const unavailableKey = yield* failureOf(fixture.deploy(declared));
        expect(unavailableKey).toContain("ServiceUnavailable");
        const [hosted] = fake.deployments();
        expect([fake.projects().length, fake.deployments().length]).toEqual([
          1, 1,
        ]);
        expect(fake.keys(hosted.name)).toEqual([]);
        expect(pushes).toBe(0);
        if (retry) {
          const pushedTo = yield* fixture.deploy(declared);
          expect(pushedTo).toBe(`https://${hosted.name}.convex.cloud`);
          expect(pushes).toBe(1);
          expect(valuesOf(fake, hosted.name)).toEqual({
            ORIGIN: "https://example.com",
          });
        }
        yield* fixture.deploy(Effect.void);
        expect([fake.projects(), fake.deployments()]).toEqual([[], []]);
        expect(removed).toEqual([{ env: { ORIGIN: "original" }, keys: [] }]);
      }
    }),
);

it.effect(
  "restores a value it adopted on a new deployment after losing the first write's response",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      withDefaultVariables(fake, {
        ORIGIN: "original",
        UNRELATED: "preserve-me",
      });
      let lose = true;
      fake.on("updateEnvironmentVariables", (proceed) =>
        Effect.suspend(() => {
          if (!lose) {
            return proceed;
          }
          lose = false;
          return proceed.pipe(
            Effect.andThen(Effect.fail(ConvexFake.transportError())),
          );
        }),
      );
      const fixture = stackFixture({
        fetch: fake.fetch,
        config: fake.config,
        run: () => Effect.succeed(0),
      });
      const declared = backendOnNewDeployment({ ORIGIN: "replacement" });
      const lost = yield* failureOf(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      const [hosted] = fake.deployments();
      expect(valuesOf(fake, hosted.name).ORIGIN).toBe("replacement");
      yield* fixture.deploy(declared);
      expect(valuesOf(fake, hosted.name).ORIGIN).toBe("replacement");
      const restored: Array<unknown> = [];
      fake.on("deleteDeployment", (proceed, name) =>
        Effect.suspend(() => {
          restored.push({ env: valuesOf(fake, name), keys: fake.keys(name) });
          return proceed;
        }),
      );
      yield* fixture.deploy(Effect.void);
      expect(restored).toEqual([
        { env: { ORIGIN: "original", UNRELATED: "preserve-me" }, keys: [] },
      ]);
    }),
);

it.effect(
  "restores originals after losing the response to a later borrowed write, or to a write that answered 503",
  () =>
    Effect.gen(function* () {
      for (const { updating, retry, status } of [
        { updating: true, retry: false, status: undefined },
        { updating: true, retry: true, status: undefined },
        { updating: true, retry: false, status: 503 },
        { updating: false, retry: true, status: 503 },
      ]) {
        const { fake, target, deployKey } = existingDeployment();
        fake.setEnv(target.name, "UNRELATED", "preserved");
        fake.setEnv(target.name, "NEW", "original");
        let lose = false;
        fake.on("updateEnvironmentVariables", (proceed) =>
          Effect.suspend(() => {
            if (!lose) {
              return proceed;
            }
            lose = false;
            return proceed.pipe(
              Effect.andThen(
                Effect.fail(
                  status === undefined
                    ? ConvexFake.transportError()
                    : ConvexFake.httpError(status),
                ),
              ),
            );
          }),
        );
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const borrowed = (value: string) =>
          Convex.BorrowedEnvironmentVariables("Environment", {
            deployment: target,
            deployKey,
            variables: { NEW: value },
          }).pipe(adopt(), Effect.asVoid);
        if (updating) {
          yield* fixture.deploy(borrowed("old"));
        }
        lose = true;
        const lost = yield* failureOf(fixture.deploy(borrowed("new")));
        expect(lost).toContain(
          status === undefined ? "TransportError" : "ServiceUnavailable",
        );
        expect(valuesOf(fake, target.name).NEW).toBe("new");
        if (retry) {
          yield* fixture.deploy(borrowed("new"));
        }
        yield* fixture.deploy(Effect.void);
        expect(valuesOf(fake, target.name)).toEqual({
          UNRELATED: "preserved",
          NEW: "original",
        });
      }
    }),
);

it.effect("restores no borrowed value until every one is readable again", () =>
  Effect.gen(function* () {
    const { fake, target, deployKey } = existingDeployment();
    fake.setEnv(target.name, "FIRST", "original-1");
    fake.setEnv(target.name, "SECOND", "original-2");
    const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
    yield* fixture.deploy(
      Convex.BorrowedEnvironmentVariables("Environment", {
        deployment: target,
        deployKey,
        variables: { FIRST: "desired-1", SECOND: "desired-2" },
      }).pipe(adopt(), Effect.asVoid),
    );
    fake.on("listEnvironmentVariables", (proceed) =>
      proceed.pipe(Effect.map(Record.remove("SECOND"))),
    );
    const hidden = yield* failureOf(fixture.deploy(Effect.void));
    expect(hidden).toContain("UnreadableEnvironmentVariable");
    expect(
      Array.filter(fake.calls, (op) => op === "updateEnvironmentVariables"),
    ).toHaveLength(1);
    expect(valuesOf(fake, target.name).FIRST).toBe("desired-1");
    fake.on("listEnvironmentVariables", undefined);
    yield* fixture.deploy(Effect.void);
    expect(valuesOf(fake, target.name)).toEqual({
      FIRST: "original-1",
      SECOND: "original-2",
    });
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
          }).pipe(adopt());
        const literal = yield* failureOf(
          fixture.deploy(backend("other-target-12", deployKey)),
        );
        expect(literal).toContain("InvalidTarget");
        const declared = (name: string) =>
          Effect.gen(function* () {
            const k = yield* Convex.DeployKey("Key", {
              deployment: { name: target.name },
              name: "backend",
            });
            yield* backend(name, k.deployKey);
          });
        const issued = yield* failureOf(
          fixture.deploy(declared("other-target-12")),
        );
        expect(issued).toContain("InvalidTarget");
        expect(fake.calls).not.toContain("listEnvironmentVariables");
        expect(fake.calls).not.toContain("updateEnvironmentVariables");
        if (retry) {
          yield* fixture.deploy(declared(target.name));
          expect(valuesOf(fake, target.name)).toEqual({ ORIGIN: "managed" });
        }
        expect(pushes).toBe(retry ? 1 : 0);
        yield* fixture.deploy(Effect.void);
        expect(valuesOf(fake, target.name)).toEqual({ ORIGIN: "original" });
        expect(Array.map(fake.keys(target.name), (k) => k.name)).toEqual([
          "ci",
        ]);
      }
    }),
);

it.effect(
  "keeps managing variables when only the deployment URL's trailing slash changes",
  () =>
    Effect.gen(function* () {
      const { fake, target, deployKey } = existingDeployment();
      fake.setEnv(target.name, "ORIGIN", "original");
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const declared = (address: string) =>
        Effect.gen(function* () {
          const addressed = { name: target.name, url: address };
          yield* Convex.BorrowedEnvironmentVariables("Borrowed", {
            deployment: addressed,
            deployKey,
            variables: { ORIGIN: "managed" },
          }).pipe(adopt());
          yield* Convex.EnvironmentVariable("Written", {
            deployment: addressed,
            deployKey,
            name: "TOKEN",
            value: "desired",
          });
        });
      yield* fixture.deploy(declared(`${target.url}/`));
      yield* fixture.deploy(declared(target.url));
      expect(valuesOf(fake, target.name)).toEqual({
        ORIGIN: "managed",
        TOKEN: "desired",
      });
      yield* fixture.deploy(Effect.void);
      expect(valuesOf(fake, target.name)).toEqual({
        ORIGIN: "original",
        TOKEN: "desired",
      });
    }),
);

it.effect(
  "tears down a borrow whose first read was denied and revokes the key it was given",
  () =>
    Effect.gen(function* () {
      const { fake, target } = existingDeployment();
      fake.on("listEnvironmentVariables", () =>
        Effect.fail(ConvexFake.httpError(403)),
      );
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const denied = yield* failureOf(
        fixture.deploy(
          Effect.gen(function* () {
            const k = yield* Convex.DeployKey("Key", {
              deployment: { name: target.name },
              name: "reader",
            });
            yield* Convex.BorrowedEnvironmentVariables("Environment", {
              deployment: target,
              deployKey: k.deployKey,
              variables: { ORIGIN: "desired" },
            });
          }),
        ),
      );
      expect(denied).toContain("Forbidden");
      yield* fixture.deploy(Effect.void);
      expect(fake.calls).not.toContain("updateEnvironmentVariables");
      expect(Array.map(fake.keys(target.name), (k) => k.name)).toEqual(["ci"]);
    }),
);
