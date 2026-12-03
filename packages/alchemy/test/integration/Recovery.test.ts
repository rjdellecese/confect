import { Convex } from "@confect/alchemy";
import * as Api from "@confect/alchemy/ConvexClient";
import { expect, it } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import * as Rename from "alchemy/Rename";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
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
        deploymentName: deployment.name,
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
          deploymentName: deployment.name,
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
        yield* Convex.EnvironmentVariables("Variables", {
          url: d.url,
          deployKey: key,
          variables: { A: "new" },
        }).pipe(adopt());
      });
      const missing = yield* failureOf(fixture.deploy(declared));
      expect(missing).toContain("unreadable name");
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
      const declared = Convex.EnvironmentVariables("Borrow", {
        url,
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
      const conflict = Convex.EnvironmentVariables("Map", {
        url,
        deployKey: key,
        variables: { Type: value, FQN: value },
      });
      const message = yield* failureOf(fixture.plan(conflict));
      expect(message).toContain("ConflictingEnvironmentNames");
      const unknown = Convex.EnvironmentVariables("Map", {
        url,
        deployKey: key,
        variables: Output.fromEffect(
          Effect.sync(() => {
            evaluated++;
            return { A: "private" };
          }),
        ).as<Convex.EnvironmentVariablesProps["variables"]>(),
      });
      const other = yield* failureOf(fixture.plan(unknown));
      expect(other).toContain("UnresolvedEnvironmentVariableNames");
      expect(evaluated).toBe(0);
    }),
);

const authoritativeWriter = (name: string) =>
  Convex.AuthoritativeEnvironmentVariable("W", {
    deployment,
    deployKey: key,
    name,
    value: "initial",
  }).pipe(RemovalPolicy.destroy());

const borrowedVariables = (origin: string) =>
  Convex.EnvironmentVariables("E", {
    url: origin,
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
    expect(refused).toContain("AuthoritativeEnvironmentVariableIdentityChange");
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
    const declared = Convex.AuthoritativeEnvironmentVariable("Write", {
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
  allowedActions: NonNullable<Convex.DeployKeyProps["allowedActions"]>,
) =>
  Effect.gen(function* () {
    const d = yield* Convex.Deployment("Deployment", {
      projectId: cloudDeployment.projectId,
      type: "prod",
      reference: "notes",
    });
    yield* Convex.DeployKey("Key", {
      deploymentName: d.name,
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
    yield* Convex.EnvironmentVariables("Variables", {
      url: d.url,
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
      const empty = yield* failureOf(fixture.deploy(keyOnNewDeployment([])));
      expect(empty).toContain("empty allowedActions");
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

const missing = (operation: string) => Api.ConvexNotFound.make({ operation });

interface Cloud {
  projects: ReadonlyArray<Api.Project>;
  deployments: ReadonlyArray<Api.Deployment>;
  visible: boolean;
  creates: number;
}

const cloudRecords = () => {
  const cloud: Cloud = {
    projects: [],
    deployments: [],
    visible: true,
    creates: 0,
  };
  let nextId = 12;
  const seen = <A>(
    operation: string,
    effect: () => Effect.Effect<A, Api.ConvexNotFound>,
  ) =>
    Effect.suspend(() =>
      cloud.visible ? effect() : Effect.fail(missing(operation)),
    );
  const find = <A>(operation: string, match: () => Option.Option<A>) =>
    seen(operation, () =>
      Effect.fromOption(match()).pipe(
        Effect.mapError(() => missing(operation)),
      ),
    );
  const client = Layer.mock(Api.ConvexClient)({
    streamProjects: () =>
      Stream.fromIterableEffect(
        seen("streamProjects", () => Effect.sync(() => [...cloud.projects])),
      ),
    getProject: (id) =>
      find("getProject", () =>
        Array.findFirst(cloud.projects, (p) => p.id === id),
      ),
    createProject: (teamId, { projectName }) =>
      seen("createProject", () =>
        Effect.sync(() => {
          const id = ProjectId.ProjectId.make(nextId++);
          const slug = ProjectSlug.ProjectSlug.make(`notes-${id}`);
          cloud.creates++;
          cloud.projects = Array.append(cloud.projects, {
            id,
            teamId,
            name: projectName,
            slug,
            teamSlug: TeamSlug.TeamSlug.make("team"),
            createTime: 1,
            tags: [],
          });
          return { id, projectId: id, slug };
        }),
      ),
    listDeployments: (projectId) =>
      find("listDeployments", () =>
        Array.findFirst(cloud.projects, (p) => p.id === projectId).pipe(
          Option.as(
            Array.filter(cloud.deployments, (d) => d.projectId === projectId),
          ),
        ),
      ),
    getDeployment: (name) =>
      find("getDeployment", () =>
        Array.findFirst(cloud.deployments, (d) => d.name === name),
      ),
    createDeployment: (projectId) =>
      seen("createDeployment", () =>
        Effect.sync(() => {
          const created = { ...cloudDeployment, projectId };
          cloud.creates++;
          cloud.deployments = Array.append(cloud.deployments, created);
          return created;
        }),
      ),
  });
  return { cloud, client };
};

const notesDeployment = (id: string) =>
  Effect.gen(function* () {
    const p = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    });
    const d = yield* Convex.Deployment(id, {
      projectId: p.projectId,
      type: "prod",
      reference: "notes",
    });
    return d.projectId;
  });

it.effect(
  "refuses a deployment in a recreated project until it gets a new logical ID",
  () =>
    Effect.gen(function* () {
      const { cloud, client } = cloudRecords();
      const fixture = stackFixture({ client });
      const first = yield* fixture.deploy(notesDeployment("Deployment"));
      expect(first).toBe(12);
      cloud.projects = [];
      cloud.deployments = [];
      const refused = yield* failureOf(
        fixture.deploy(notesDeployment("Deployment")),
      );
      expect(refused).toContain("DeploymentIdentityChange");
      const replaced = yield* fixture.deploy(notesDeployment("Replacement"));
      expect(replaced).toBe(13);
      expect(Array.map(cloud.deployments, (d) => d.projectId)).toEqual([13]);
    }),
);

it.effect(
  "keeps a project or deployment that a wrong-team token cannot see",
  () =>
    Effect.gen(function* () {
      for (const [declared, creates] of [
        [notesProject(5), 1],
        [regionalDeployment("aws-us-east-1"), 2],
      ] as const) {
        const { cloud, client } = cloudRecords();
        const fixture = stackFixture({ client });
        yield* fixture.deploy(notesProject(5));
        yield* fixture.deploy(declared);
        cloud.visible = false;
        const hidden = yield* failureOf(fixture.deploy(declared));
        expect(hidden).toContain("ConvexNotFound");
        cloud.visible = true;
        yield* fixture.deploy(declared);
        expect(cloud.creates).toBe(creates);
      }
    }),
);
