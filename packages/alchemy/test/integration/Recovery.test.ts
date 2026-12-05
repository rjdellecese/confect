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
import * as String from "effect/String";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { renderStackFailure, stackFixture } from "../fixtures/StackFixture.js";
import type * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";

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

it.effect(
  "issues another key after losing the create response and leaves the unreceived key in place",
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
      const lost = yield* renderStackFailure(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      const [, unreceivedKey] = fake.keys(target.name);
      fake.on("createDeployKey", undefined);
      yield* fixture.deploy(declared);
      yield* fixture.deploy(Effect.void);
      expect(fake.keys(target.name)).toMatchObject([
        { name: "ci" },
        { id: unreceivedKey?.id },
      ]);
      expect([
        count(fake, "createDeployKey"),
        count(fake, "deleteDeployKey"),
      ]).toEqual([2, 1]);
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
        const unavailableKey = yield* renderStackFailure(
          fixture.deploy(declared),
        );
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
      const declaredProject = yield* Convex.Project("Project", {
        teamId: project.teamId,
        name: project.name,
      });
      yield* Convex.Deployment("Deployment", {
        projectId: declaredProject.projectId,
        type: "dev",
        reference: "notes",
      }).pipe(RemovalPolicy.destroy());
    }).pipe(adopt());
    const mismatch = yield* renderStackFailure(fixture.deploy(declared));
    expect(mismatch).toContain("DeploymentReferenceAlreadyExists");
    yield* fixture.deploy(Effect.void);
    expect(
      Array.filter(fake.calls, (calledOperation) =>
        /^(?:create|update|delete)/u.test(calledOperation),
      ),
    ).toEqual(["updateProject", "createDeployment"]);
  }),
);

it.effect(
  "recognizes a project whose create response was lost by its ownership tag, then resumes or destroys it",
  () =>
    Effect.gen(function* () {
      for (const next of ["resume", "destroy"] as const) {
        const fake = ConvexFake.make({ teamId: 3 });
        fake.on("createProject", (proceed) =>
          proceed.pipe(
            Effect.andThen(Effect.fail(ConvexFake.transportError())),
          ),
        );
        const fixture = stackFixture({
          fetch: fake.fetch,
          config: fake.config,
        });
        const declare = Convex.Project("Project", {
          teamId: TeamId.TeamId.make(3),
          name: "Retained",
        }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
        const lost = yield* renderStackFailure(fixture.deploy(declare));
        expect(lost).toContain("TransportError");
        fake.on("createProject", undefined);
        if (next === "resume") {
          yield* fixture.deploy(declare);
          expect(Array.map(fake.projects(), (project) => project.name)).toEqual(
            ["Retained"],
          );
        }
        yield* fixture.deploy(Effect.void);
        expect(fake.projects()).toEqual([]);
        expect([
          count(fake, "createProject"),
          count(fake, "deleteProject"),
        ]).toEqual([1, 1]);
      }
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

it.effect("redeploys a value whose destroy failed before it finished", () =>
  Effect.gen(function* () {
    const { fake, target, deployKey } = existingDeployment();
    let unavailable = true;
    const writes: Array<string | null> = [];
    fake.on(
      "updateEnvironmentVariables",
      (proceed, _deploymentUrl, _deployKey, changes) =>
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
    const interrupted = yield* renderStackFailure(fixture.deploy(Effect.void));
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
    const deployment = yield* Convex.Deployment("Deployment", {
      projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deployment,
      name: "ci",
      allowedActions,
    });
  });

it.effect(
  "corrects a key whose first attempt was refused before it issued anything",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const empty = yield* renderStackFailure(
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
    const team = yield* renderStackFailure(projects.deploy(notesProject(99)));
    expect(team).toContain("BadRequest");
    yield* projects.deploy(notesProject(5));
    const regions = ConvexFake.make();
    const project = regions.addProject("Notes");
    regions.on("createDeployment", (proceed, _projectId, deploymentInput) =>
      deploymentInput.region === "aws-eu-west-1"
        ? Effect.fail(ConvexFake.httpError(400))
        : proceed,
    );
    const deployments = stackFixture({
      fetch: regions.fetch,
      config: regions.config,
    });
    const region = yield* renderStackFailure(
      deployments.deploy(regionalDeployment(project.id, "aws-eu-west-1")),
    );
    expect(region).toContain("BadRequest");
    yield* deployments.deploy(regionalDeployment(project.id, "aws-us-east-1"));
  }),
);

const notes = (logicalId: string) =>
  Effect.gen(function* () {
    const project = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    });
    const deployment = yield* Convex.Deployment(logicalId, {
      projectId: project.projectId,
      type: "prod",
      reference: "notes",
    });
    const deployKey = yield* Convex.DeployKey("Key", {
      deployment,
      name: "ci",
      allowedActions: ["deployment:env:write"],
    });
    yield* Convex.EnvironmentVariable("Token", {
      deployment,
      deployKey: deployKey.deployKey,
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
        expect(Array.map(fake.projects(), (project) => project.name)).toEqual([
          "Notes",
        ]);
        expect(
          Array.map(fake.deployments(), (deployment) => deployment.name),
        ).toEqual([second]);
        expect(
          Array.map(fake.keys(second), (issuedKey) => issuedKey.name),
        ).toEqual(["ci"]);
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
      const moved = yield* renderStackFailure(fixture.plan(notesProject(6)));
      expect(moved).toContain("ProjectTeamChange");
      fake.deleteProject(fake.projects()[0].id);
      fake.useTeam(6);
      yield* fixture.deploy(notesProject(6));
      expect(Array.map(fake.projects(), (project) => project.teamId)).toEqual([
        6,
      ]);
    }),
);

const anchored = (team: "Five" | "Six", renamed: string) =>
  Effect.gen(function* () {
    const projectFive = yield* Convex.Project("Five", {
      teamId: TeamId.TeamId.make(5),
      name: team === "Five" ? renamed : "Five",
    });
    const projectSix = yield* Convex.Project("Six", {
      teamId: TeamId.TeamId.make(6),
      name: team === "Six" ? renamed : "Six",
    });
    yield* Convex.Project("Project", {
      teamId: team === "Five" ? projectFive.teamId : projectSix.teamId,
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
      const moved = yield* renderStackFailure(
        fixture.deploy(anchored("Six", "Six 2")),
      );
      expect(moved).toContain("ProjectTeamChange");
      yield* fixture.plan(anchored("Five", "Five 2"));
      yield* fixture.deploy(anchored("Five", "Five 2"));
      expect(
        Array.map(
          Array.filter(fake.projects(), (project) => project.name === "Notes"),
          (project) => project.teamId,
        ),
      ).toEqual([5]);
    }),
);

const keyed = (name: string, plain = false) =>
  Effect.gen(function* () {
    const project = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    });
    const deployment = yield* Convex.Deployment("Deployment", {
      projectId: project.projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deployment: plain ? { name: deployment.name } : deployment,
      name,
    });
  });

it.effect(
  "issues a key after a lost response only once Convex lists the deployment's keys",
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
        const lost = yield* renderStackFailure(
          fixture.deploy(keyed("ci", plain)),
        );
        expect(lost).toContain("TransportError");
        fake.on("createDeployKey", undefined);
        if (next === "hidden") {
          fake.on("listDeployKeys", () =>
            Effect.fail(ConvexFake.httpError(404, "DeploymentNotFound")),
          );
          const hidden = yield* renderStackFailure(fixture.deploy(keyed("ci")));
          expect(hidden).toMatch(/\bNotFound\b/u);
          expect(count(fake, "createDeployKey")).toBe(1);
          fake.on("listDeployKeys", undefined);
          yield* fixture.deploy(keyed("ci-2"));
          expect(
            Array.map(
              fake.keys(fake.deployments()[0].name),
              (issuedKey) => issuedKey.name,
            ),
          ).toEqual(["ci", "ci-2"]);
        } else {
          fake.deleteProject(fake.projects()[0].id);
          yield* fixture.deploy(keyed("ci", plain));
          const recreated = fake.deployments()[0].name;
          expect(
            Array.map(fake.keys(recreated), (issuedKey) => issuedKey.name),
          ).toEqual(["ci"]);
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
        const refused = yield* renderStackFailure(fixture.deploy(declared));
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
      const reused = yield* renderStackFailure(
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
      expect(Array.map(fake.projects(), (project) => project.name)).toEqual([
        "Notes",
      ]);
    }),
);

it.effect(
  "lets a resource's adoption setting override the run's --adopt default, and refuses a deployment that appears after planning",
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
            const project = yield* Convex.Project("Project", {
              teamId: existing.teamId,
              name: "Notes",
            }).pipe(adopt());
            const declaration = Convex.Deployment("Deployment", {
              projectId: project.projectId,
              type: "prod",
              reference: "notes",
            });
            const deployment = yield* resource === undefined
              ? declaration
              : declaration.pipe(adopt(resource));
            return deployment.name;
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
          if (discovery === "planned" && adopted) {
            const first = yield* deploy;
            const second = yield* deploy;
            expect([first, second]).toEqual([hosted.name, hosted.name]);
          } else {
            const refused = yield* renderStackFailure(deploy);
            expect(refused).toContain(
              discovery === "late"
                ? "DeploymentReferenceAlreadyExists"
                : "OwnedBySomeoneElse",
            );
          }
          expect(hidden).toBe(false);
          expect(fake.deployments()).toEqual([hosted]);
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

const backendOnNewDeployment = (backendEnv: { readonly ORIGIN: string }) =>
  Effect.gen(function* () {
    const project = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    }).pipe(RemovalPolicy.destroy());
    const deployment = yield* Convex.Deployment("Deployment", {
      projectId: project.projectId,
      type: "prod",
      reference: "notes",
    }).pipe(RemovalPolicy.destroy());
    const deployKey = yield* Convex.DeployKey("Key", {
      deployment,
      name: "ci",
    });
    const backend = yield* Confect.Backend("Backend", {
      deployment: { name: deployment.name, url: deployment.url },
      deployKey: deployKey.deployKey,
      cwd: backendDirectory,
      env: backendEnv,
    });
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
              env: readEnvironmentValues(fake, name),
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
        const unavailableKey = yield* renderStackFailure(
          fixture.deploy(declared),
        );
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
          expect(readEnvironmentValues(fake, hosted.name)).toEqual({
            ORIGIN: "https://example.com",
          });
        }
        yield* fixture.deploy(Effect.void);
        expect([fake.projects(), fake.deployments()]).toEqual([[], []]);
        expect(removed).toEqual([
          {
            env: { ORIGIN: retry ? "https://example.com" : "original" },
            keys: [],
          },
        ]);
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
