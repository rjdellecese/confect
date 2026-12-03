import { Confect, Convex } from "@confect/alchemy";
import * as Api from "@confect/alchemy/ConvexClient";
import { expect, it } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Rename from "alchemy/Rename";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { failureOf, stackFixture } from "./StackFixture.js";
import * as AccessTokenId from "@confect/platform/AccessTokenId";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";

const key = Redacted.make("prod:lemon-12|deploy");
const url = "https://lemon-12.convex.cloud";
const deployment = {
  name: DeploymentName.DeploymentName.make("lemon-12"),
  url,
};
const cloudDeployment = {
  kind: "cloud",
  name: deployment.name,
  deploymentUrl: url,
  reference: DeploymentReference.DeploymentReference.make("notes"),
  region: "aws-us-east-1",
  deploymentType: "prod",
  class: "s16",
  id: DeploymentId.DeploymentId.make(21),
  projectId: ProjectId.ProjectId.make(12),
  createTime: 1,
  isDefault: false,
} as const;

it.effect(
  "never reissues or revokes a one-time credential after losing the create response",
  () =>
    Effect.gen(function* () {
      const keys: Array<Api.DeployKey> = [];
      let creates = 0,
        revokes = 0;
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          listDeployKeys: () => Effect.succeed(keys),
          getDeployment: () => Effect.succeed(cloudDeployment),
          createDeployKey: (_deployment, input) =>
            Effect.gen(function* () {
              creates++;
              keys.push({
                id: AccessTokenId.AccessTokenId.make(7),
                name: input.name,
                creationTime: 1,
                allowedActions: ["deployment:deploy"],
              });
              return yield* Api.ConvexApiError.make({
                operation: "createDeployKey",
                code: "TransportError",
              });
            }),
          deleteDeployKey: () =>
            Effect.sync(() => {
              revokes++;
            }),
        }),
      });
      const declared = Convex.DeployKey("Key", {
        deployment,
      }).pipe(Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      const retry = yield* failureOf(fixture.deploy(declared));
      expect(retry).toContain("DeployKeyRecoveryRequired");
      const destroy = yield* Effect.exit(fixture.deploy(Effect.void));
      expect(destroy._tag).toBe("Failure");
      expect([creates, revokes]).toEqual([1, 0]);
    }),
);

it.effect(
  "retries or destroys a deploy key whose unavailable create left no key",
  () =>
    Effect.gen(function* () {
      for (const next of ["retry", "destroy"] as const) {
        const keys: Array<Api.DeployKey> = [];
        let creates = 0,
          revokes = 0;
        const fixture = stackFixture({
          client: Layer.mock(Api.ConvexClient)({
            listDeployKeys: () => Effect.succeed([...keys]),
            getDeployment: () => Effect.succeed(cloudDeployment),
            createDeployKey: (_deployment, input) =>
              Effect.gen(function* () {
                creates++;
                if (creates === 1) {
                  return yield* Api.ConvexApiError.make({
                    operation: "createDeployKey",
                    code: "HttpError",
                    status: 503,
                  });
                }
                keys.push({
                  id: AccessTokenId.AccessTokenId.make(8),
                  name: input.name,
                  creationTime: 1,
                  allowedActions: ["deployment:deploy"],
                });
                return { deployKey: key };
              }),
            deleteDeployKey: () =>
              Effect.sync(() => {
                revokes++;
                keys.length = 0;
              }),
          }),
        });
        const declared = Convex.DeployKey("Key", {
          deployment,
        }).pipe(Effect.asVoid);
        const unavailable = yield* failureOf(fixture.deploy(declared));
        expect(unavailable).toContain("503");
        if (next === "retry") {
          yield* fixture.deploy(declared);
        }
        yield* fixture.deploy(Effect.void);
        expect([creates, revokes]).toEqual(next === "retry" ? [2, 1] : [1, 0]);
      }
    }),
);

it.effect("destroys after refusing to adopt a deployment of another type", () =>
  Effect.gen(function* () {
    let mutations = 0;
    const project: Api.Project = {
      id: cloudDeployment.projectId,
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
      slug: ProjectSlug.ProjectSlug.make("notes"),
      teamSlug: TeamSlug.TeamSlug.make("team"),
      createTime: 1,
      tags: [],
    };
    const fixture = stackFixture({
      client: Layer.mock(Api.ConvexClient)({
        streamProjects: () => Stream.fromIterable([project]),
        getProject: () => Effect.succeed(project),
        listDeployments: () => Effect.succeed([cloudDeployment]),
        getDeployment: () => Effect.succeed(cloudDeployment),
        createDeployment: () =>
          Effect.sync(() => {
            mutations++;
            return cloudDeployment;
          }),
        deleteDeployment: () =>
          Effect.sync(() => {
            mutations++;
          }),
      }),
    });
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
    expect(mutations).toBe(0);
  }),
);

it.effect(
  "destroys a new deployment after refusing variables it does not have",
  () =>
    Effect.gen(function* () {
      let exists = false,
        deletes = 0,
        writes = 0;
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          listDeployments: () =>
            Effect.sync(() => (exists ? [cloudDeployment] : [])),
          getDeployment: () => Effect.succeed(cloudDeployment),
          createDeployment: () =>
            Effect.sync(() => {
              exists = true;
              return cloudDeployment;
            }),
          deleteDeployment: () =>
            Effect.sync(() => {
              exists = false;
              deletes++;
            }),
          listEnvironmentVariables: () => Effect.succeed({}),
          updateEnvironmentVariables: () =>
            Effect.sync(() => {
              writes++;
            }),
        }),
      });
      const declared = Effect.gen(function* () {
        const d = yield* Convex.Deployment("Deployment", {
          projectId: cloudDeployment.projectId,
          type: "prod",
          reference: "notes",
        }).pipe(RemovalPolicy.destroy());
        yield* Convex.BorrowedEnvironmentVariables("Variables", {
          deployment: d,
          deployKey: key,
          variables: { A: "new" },
        }).pipe(adopt());
      });
      const missing = yield* failureOf(fixture.deploy(declared));
      expect(missing).toContain("UnreadableEnvironmentVariable");
      yield* fixture.deploy(Effect.void);
      expect([exists, deletes, writes]).toEqual([false, 1, 0]);
    }),
);

it.effect(
  "restores originals after a successful write whose response was lost",
  () =>
    Effect.gen(function* () {
      const live: globalThis.Record<string, Redacted.Redacted<string>> = {
        TOKEN: Redacted.make("before"),
      };
      let lose = true;
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          listEnvironmentVariables: () => Effect.succeed(live),
          updateEnvironmentVariables: (_url, _key, changes) =>
            Effect.gen(function* () {
              for (const [name, value] of Record.toEntries(changes)) {
                if (value === null) {
                  delete live[name];
                } else {
                  live[name] =
                    typeof value === "string" ? Redacted.make(value) : value;
                }
              }
              if (lose) {
                lose = false;
                return yield* Api.ConvexApiError.make({
                  operation: "updateEnvironmentVariables",
                  code: "TransportError",
                });
              }
            }),
        }),
      });
      const declared = Convex.BorrowedEnvironmentVariables("Borrow", {
        deployment,
        deployKey: key,
        variables: { TOKEN: "after" },
      }).pipe(adopt(), Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declared));
      expect(lost).toContain("TransportError");
      expect(Redacted.value(live.TOKEN)).toBe("after");
      yield* fixture.deploy(Effect.void);
      expect(Redacted.value(live.TOKEN)).toBe("before");
    }),
);

it.effect(
  "never deletes or adopts an unknown project after an interrupted create",
  () =>
    Effect.gen(function* () {
      let deletes = 0;
      const projects: Array<Api.Project> = [];
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          streamProjects: () => Stream.fromIterable(projects),
          createProject: (teamId, p) =>
            Effect.gen(function* () {
              projects.push({
                teamId,
                id: ProjectId.ProjectId.make(9),
                name: p.projectName,
                slug: ProjectSlug.ProjectSlug.make("project"),
                teamSlug: TeamSlug.TeamSlug.make("team"),
                createTime: 1,
                tags: [],
              });
              return yield* Api.ConvexApiError.make({
                operation: "createProject",
                code: "TransportError",
              });
            }),
          deleteProject: () =>
            Effect.sync(() => {
              deletes++;
            }),
        }),
      });
      const declare = Convex.Project("Project", {
        teamId: TeamId.TeamId.make(3),
        name: "Retained",
      }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
      const lost = yield* failureOf(fixture.deploy(declare));
      expect(lost).toContain("TransportError");
      const retry = yield* failureOf(fixture.deploy(declare));
      expect(retry).toContain("adopt");
      yield* fixture.deploy(Effect.void);
      expect(deletes).toBe(0);
    }),
);

const teamProject = (logicalId: string) =>
  Convex.Project(logicalId, { teamId: TeamId.TeamId.make(7) });

it.effect(
  "keeps generated names distinct when a logical ID is reused after renaming",
  () =>
    Effect.gen(function* () {
      const projects: Array<Api.Project> = [];
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          streamProjects: () => Stream.fromIterable(projects),
          getProject: (id) => Effect.succeed(projects[id - 1]),
          createProject: (teamId, p) =>
            Effect.sync(() => {
              const id = ProjectId.ProjectId.make(projects.length + 1);
              projects.push({
                id,
                teamId,
                name: p.projectName,
                slug: ProjectSlug.ProjectSlug.make(p.projectName),
                teamSlug: TeamSlug.TeamSlug.make("t"),
                createTime: 1,
                tags: [],
              });
              return {
                id,
                projectId: id,
                slug: ProjectSlug.ProjectSlug.make(p.projectName),
              };
            }),
        }),
      });
      yield* fixture.deploy(teamProject("Old").pipe(Effect.asVoid));
      const original = projects[0].name;
      yield* fixture.deploy(
        Effect.gen(function* () {
          yield* teamProject("New").pipe(Rename.renamedFrom("Old"));
          yield* teamProject("Old");
        }),
      );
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

const authoritativeWriter = (name: string) =>
  Convex.EnvironmentVariable("W", {
    deployment,
    deployKey: key,
    name,
    value: "initial",
  }).pipe(RemovalPolicy.destroy());

const borrowedVariables = (origin: string) =>
  Convex.BorrowedEnvironmentVariables("E", {
    deployment: { name: deployment.name, url: origin },
    deployKey: key,
    variables: { A: "new" },
  }).pipe(adopt());

it.effect("identity changes cannot replace or delete a managed value", () =>
  Effect.gen(function* () {
    let writes = 0;
    const client = Layer.mock(Api.ConvexClient)({
      listEnvironmentVariables: () =>
        Effect.succeed(Record.fromEntries([["A", Redacted.make("x")]])),
      updateEnvironmentVariables: () =>
        Effect.sync(() => {
          writes++;
        }),
    });
    const fixture = stackFixture({ client });
    yield* fixture.deploy(authoritativeWriter("A").pipe(Effect.asVoid));
    const refused = yield* failureOf(
      fixture.deploy(authoritativeWriter("B").pipe(Effect.asVoid)),
    );
    expect(refused).toContain("EnvironmentVariableNameChange");
    expect(writes).toBe(1);
    yield* fixture.deploy(borrowedVariables(url).pipe(Effect.asVoid));
    const before = writes;
    const moved = yield* failureOf(
      fixture.plan(
        borrowedVariables("https://lemon-12.eu-west-1.convex.cloud"),
      ),
    );
    expect(moved).toContain("EnvironmentTargetChange");
    expect(writes).toBe(before);
  }),
);

it.effect("redeploys a value whose destroy failed before it finished", () =>
  Effect.gen(function* () {
    let unavailable = true;
    const writes: Array<string | null> = [];
    const fixture = stackFixture({
      client: Layer.mock(Api.ConvexClient)({
        updateEnvironmentVariables: (_url, _key, changes) =>
          Effect.gen(function* () {
            const value = Record.values(changes)[0];
            if (value === null && unavailable) {
              unavailable = false;
              return yield* Api.ConvexApiError.make({
                operation: "updateEnvironmentVariables",
                code: "HttpError",
                status: 503,
              });
            }
            writes.push(
              value === null || value === undefined
                ? null
                : typeof value === "string"
                  ? value
                  : Redacted.value(value),
            );
          }),
      }),
    });
    const declared = Convex.EnvironmentVariable("Write", {
      deployment,
      deployKey: key,
      name: "SECRET",
      value: "new",
    }).pipe(RemovalPolicy.destroy(), Effect.asVoid);
    yield* fixture.deploy(declared);
    const interrupted = yield* failureOf(fixture.deploy(Effect.void));
    expect(interrupted).toContain("503");
    yield* fixture.deploy(declared);
    yield* fixture.deploy(Effect.void);
    expect(writes).toEqual(["new", "new", null]);
  }),
);

const newDeployment = () => {
  let exists = false;
  return {
    listDeployments: () => Effect.sync(() => (exists ? [cloudDeployment] : [])),
    getDeployment: () => Effect.succeed(cloudDeployment),
    createDeployment: () =>
      Effect.sync(() => {
        exists = true;
        return cloudDeployment;
      }),
  };
};

const keyOnNewDeployment = (
  allowedActions: Input<NonNullable<Convex.DeployKeyProps["allowedActions"]>>,
) =>
  Effect.gen(function* () {
    const d = yield* Convex.Deployment("Deployment", {
      projectId: cloudDeployment.projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deployment: d,
      name: "ci",
      allowedActions,
    });
  });

const variablesOnNewDeployment = (deployKey: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const d = yield* Convex.Deployment("Deployment", {
      projectId: cloudDeployment.projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.BorrowedEnvironmentVariables("Variables", {
      deployment: d,
      deployKey,
      variables: { A: "new" },
    }).pipe(adopt());
  });

it.effect(
  "corrects a key whose first attempt was refused before it issued anything",
  () =>
    Effect.gen(function* () {
      const keys: Array<Api.DeployKey> = [];
      let creates = 0;
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          ...newDeployment(),
          listDeployKeys: () => Effect.sync(() => [...keys]),
          createDeployKey: (_deployment, input) =>
            Effect.sync(() => {
              creates++;
              keys.push({
                id: AccessTokenId.AccessTokenId.make(9),
                name: input.name,
                creationTime: 1,
                allowedActions: [...(input.allowedActions ?? [])],
              });
              return { deployKey: key };
            }),
          deleteDeployKey: () =>
            Effect.sync(() => {
              keys.length = 0;
            }),
        }),
      });
      const empty = yield* failureOf(
        fixture.deploy(
          keyOnNewDeployment(
            Output.fromEffect(Effect.succeed([])).as<
              NonNullable<Convex.DeployKeyProps["allowedActions"]>
            >(),
          ),
        ),
      );
      expect(empty).toContain("EmptyAllowedActions");
      yield* fixture.deploy(keyOnNewDeployment(["deployment:deploy"]));
      yield* fixture.deploy(Effect.void);
      expect([creates, keys.length]).toEqual([1, 0]);
    }),
);

it.effect(
  "corrects a variable map whose key was refused before it wrote anything",
  () =>
    Effect.gen(function* () {
      const live: globalThis.Record<string, Redacted.Redacted<string>> = {
        A: Redacted.make("old"),
      };
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          ...newDeployment(),
          listEnvironmentVariables: () => Effect.sync(() => ({ ...live })),
          updateEnvironmentVariables: (_url, _key, changes) =>
            Effect.sync(() => {
              for (const [name, value] of Record.toEntries(changes)) {
                if (typeof value === "string") {
                  live[name] = Redacted.make(value);
                } else if (value !== null && value !== undefined) {
                  live[name] = value;
                }
              }
            }),
        }),
      });
      const mismatch = yield* failureOf(
        fixture.deploy(
          variablesOnNewDeployment(Redacted.make("prod:other-9|key")),
        ),
      );
      expect(mismatch).toContain("InvalidTarget");
      yield* fixture.deploy(variablesOnNewDeployment(key));
      expect(Redacted.value(live.A)).toBe("new");
      yield* fixture.deploy(Effect.void);
      expect(Redacted.value(live.A)).toBe("old");
    }),
);

const notesProject = (teamId: number) =>
  Convex.Project("Project", {
    teamId: TeamId.TeamId.make(teamId),
    name: "Notes",
  }).pipe(Effect.asVoid);

const regionalDeployment = (
  region: NonNullable<Convex.DeploymentProps["region"]>,
) =>
  Convex.Deployment("Deployment", {
    projectId: cloudDeployment.projectId,
    type: "prod",
    reference: "notes",
    region,
  }).pipe(Effect.asVoid);

const rejected = (operation: "createProject" | "createDeployment") =>
  Api.ConvexApiError.make({ operation, code: "HttpError", status: 400 });

it.effect("lets a rejected create request another team or region", () =>
  Effect.gen(function* () {
    const projects = stackFixture({
      client: Layer.mock(Api.ConvexClient)({
        streamProjects: () => Stream.fromIterable([]),
        createProject: (teamId) =>
          teamId === TeamId.TeamId.make(99)
            ? Effect.fail(rejected("createProject"))
            : Effect.succeed({
                id: cloudDeployment.projectId,
                projectId: cloudDeployment.projectId,
                slug: ProjectSlug.ProjectSlug.make("notes"),
              }),
      }),
    });
    const team = yield* failureOf(projects.deploy(notesProject(99)));
    expect(team).toContain("400");
    yield* projects.deploy(notesProject(5));
    const remote = newDeployment();
    const deployments = stackFixture({
      client: Layer.mock(Api.ConvexClient)({
        ...remote,
        createDeployment: (_projectId, input) =>
          input.region === "aws-eu-west-1"
            ? Effect.fail(rejected("createDeployment"))
            : remote.createDeployment(),
      }),
    });
    const region = yield* failureOf(
      deployments.deploy(regionalDeployment("aws-eu-west-1")),
    );
    expect(region).toContain("400");
    yield* deployments.deploy(regionalDeployment("aws-us-east-1"));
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
        const fixture = stackFixture({ client: fake.layer });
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
      const fixture = stackFixture({ client: fake.layer });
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
      const fixture = stackFixture({ client: fake.layer });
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
        const fixture = stackFixture({ client: fake.layer });
        fake.on("createDeployKey", (proceed) =>
          proceed.pipe(
            Effect.andThen(
              Api.ConvexApiError.make({
                operation: "createDeployKey",
                code: "TransportError",
              }),
            ),
          ),
        );
        const lost = yield* failureOf(fixture.deploy(keyed("ci", plain)));
        expect(lost).toContain("TransportError");
        fake.on("createDeployKey", undefined);
        if (next === "hidden") {
          fake.on("listDeployKeys", () =>
            Effect.fail(
              Api.ConvexNotFound.make({
                operation: "listDeployKeys",
                convexCode: "DeploymentNotFound",
              }),
            ),
          );
          const hidden = yield* failureOf(fixture.deploy(keyed("ci")));
          expect(hidden).toContain("ConvexNotFound");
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
        const fixture = stackFixture({ client: fake.layer });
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
        expect(refused).toContain("ConvexNotFound");
        fake.useTeam(5);
        yield* fixture.deploy(declared);
        expect(
          Array.filter(fake.calls, String.startsWith("create")),
        ).toHaveLength(1);
      }
    }),
);

const backendDirectory = import.meta.dirname;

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
          client: fake.layer,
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
      const fixture = stackFixture({ client: fake.layer });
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
          const deploy = stackFixture({ client: fake.layer })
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
            return Effect.fail(
              Api.ConvexApiError.make({
                operation: "createDeployKey",
                code: "HttpError",
                status: 503,
              }),
            );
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
          client: fake.layer,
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
        expect(unavailableKey).toContain("503");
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
            Effect.andThen(
              Api.ConvexApiError.make({
                operation: "updateEnvironmentVariables",
                code: "TransportError",
              }),
            ),
          );
        }),
      );
      const fixture = stackFixture({
        client: fake.layer,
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
                Api.ConvexApiError.make(
                  status === undefined
                    ? {
                        operation: "updateEnvironmentVariables",
                        code: "TransportError",
                      }
                    : {
                        operation: "updateEnvironmentVariables",
                        code: "HttpError",
                        status,
                      },
                ),
              ),
            );
          }),
        );
        const fixture = stackFixture({ client: fake.layer });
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
        expect(lost).toContain(status === undefined ? "TransportError" : "503");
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
    const fixture = stackFixture({ client: fake.layer });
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
          client: fake.layer,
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
      const fixture = stackFixture({ client: fake.layer });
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
        Effect.fail(
          Api.ConvexApiError.make({
            operation: "listEnvironmentVariables",
            code: "HttpError",
            status: 403,
          }),
        ),
      );
      const fixture = stackFixture({ client: fake.layer });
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
      expect(denied).toContain("403");
      yield* fixture.deploy(Effect.void);
      expect(fake.calls).not.toContain("updateEnvironmentVariables");
      expect(Array.map(fake.keys(target.name), (k) => k.name)).toEqual(["ci"]);
    }),
);
