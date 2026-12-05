import { Convex } from "@confect/alchemy";
import { it, expect, vi } from "@effect/vitest";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Rename from "alchemy/Rename";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Exit from "effect/Exit";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ConvexFake from "../fixtures/ConvexFake.js";
import { stackFixture, renderStackFailure } from "../fixtures/StackFixture.js";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";

const name = DeploymentName.DeploymentName.make("wise-horse-42");
const deploymentUrl = `https://${name}.ca-central-1.convex.cloud`;
const deployKey = `prod:${name}|synthetic-value`;
const token = "test-only-management-token";
const KeyRequest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    allowedActions: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  }),
);
const project = {
  name: "Notes",
  id: ProjectId.ProjectId.make(12),
  slug: "notes",
  teamId: TeamId.TeamId.make(5),
  teamSlug: "workspace",
  createTime: 7,
  tags: Array.empty<string>(),
};
const ProjectTags = Schema.Struct({
  tags: Schema.Array(Schema.String).pipe(Schema.optionalKey),
});
const deployment = {
  kind: "cloud",
  deploymentType: "prod",
  name,
  id: 21,
  projectId: ProjectId.ProjectId.make(12),
  createTime: 15,
  reference: "production-notes",
  region: "aws-ca-central-1",
  isDefault: false,
  deploymentUrl,
  class: "s16",
};

const mockManagementApi = () => {
  const log: Array<string> = [];
  const projects = [project];
  const deployments = [deployment];
  let keys: Array<{
    id: number;
    name: string;
    allowedActions: ReadonlyArray<string>;
    creationTime: number;
  }> = [];
  const fetch = Effect.fn(function* (request: Request) {
    const target = new URL(request.url);
    expect(target.origin).toBe("https://api.convex.dev");
    expect(request.headers.get("Authorization")).toBe(`Bearer ${token}`);
    if (request.method !== "GET") {
      log.push(target.pathname);
    }
    return yield* Match.value(target.pathname).pipe(
      Match.when("/v1/teams/5/projects", () =>
        Effect.succeed(
          Response.json({
            items: projects,
            pagination: { hasMore: false },
          }),
        ),
      ),
      Match.when("/v1/teams/5/create_project", () =>
        Effect.gen(function* () {
          const text = yield* Effect.promise(() => request.text());
          expect(text).toContain('"projectName":"Notes"');
          const { tags = [] } = yield* Schema.decodeEffect(
            Schema.fromJsonString(ProjectTags),
          )(text);
          projects.push({ ...project, tags: [...tags] });
          return Response.json({
            projectId: ProjectId.ProjectId.make(12),
            id: 12,
            slug: "notes",
          });
        }),
      ),
      Match.when("/v1/projects/12", () =>
        Effect.gen(function* () {
          const found = Array.findFirstIndex(
            projects,
            (mockProject) => mockProject.id === project.id,
          );
          if (Option.isNone(found)) {
            return new Response(null, { status: 404 });
          }
          const index = found.value;
          if (request.method === "PATCH") {
            const { tags } = yield* Effect.promise(() => request.text()).pipe(
              Effect.flatMap(
                Schema.decodeEffect(Schema.fromJsonString(ProjectTags)),
              ),
            );
            projects[index] = {
              ...projects[index],
              tags: tags === undefined ? projects[index].tags : [...tags],
            };
          }
          return Response.json(projects[index]);
        }),
      ),
      Match.when("/v1/projects/12/list_deployments", () =>
        Effect.succeed(Response.json(deployments)),
      ),
      Match.when("/v1/projects/12/create_deployment", () =>
        Effect.gen(function* () {
          const body: unknown = yield* Effect.promise(() => request.json());
          expect(body).toEqual({
            type: "prod",
            reference: "production-notes",
            region: "aws-ca-central-1",
          });
          deployments.push(deployment);
          return Response.json(deployment);
        }),
      ),
      Match.when(`/v1/deployments/${name}`, () =>
        Effect.succeed(
          deployments.length > 0
            ? Response.json(deployment)
            : new Response(null, { status: 404 }),
        ),
      ),
      Match.when(`/v1/deployments/${name}/list_deploy_keys`, () =>
        Effect.succeed(Response.json(keys)),
      ),
      Match.when(`/v1/deployments/${name}/create_deploy_key`, () =>
        Effect.gen(function* () {
          const { name: keyName, allowedActions } = yield* Effect.promise(() =>
            request.text(),
          ).pipe(Effect.flatMap(Schema.decodeEffect(KeyRequest)));
          keys = [
            {
              id: 61,
              name: keyName,
              allowedActions: allowedActions ?? [],
              creationTime: 12,
            },
          ];
          return Response.json({ deployKey });
        }),
      ),
      Match.when(`/v1/deployments/${name}/delete_deploy_key`, () =>
        Effect.gen(function* () {
          const body: unknown = yield* Effect.promise(() => request.json());
          expect(body).toEqual({ id: deployKey });
          keys = [];
          return new Response(null);
        }),
      ),
      Match.when(`/v1/deployments/${name}/delete`, () =>
        Effect.sync(() => {
          deployments.length = 0;
          return new Response(null);
        }),
      ),
      Match.when("/v1/projects/12/delete", () =>
        Effect.sync(() => {
          projects.length = 0;
          return new Response(null);
        }),
      ),
      Match.orElse(() =>
        Effect.succeed(new Response("private response body", { status: 500 })),
      ),
    );
  });
  return {
    projects,
    deployments,
    log,
    fetch,
    forgetKey: () => {
      keys = [];
    },
  };
};

const provision = (destroy = false) =>
  Effect.gen(function* () {
    const removal = destroy ? RemovalPolicy.destroy() : identity;
    const declaredProject = yield* Convex.Project("Project", {
      teamId: TeamId.TeamId.make(5),
      name: "Notes",
    }).pipe(removal);
    const declaredDeployment = yield* Convex.Deployment("Deployment", {
      projectId: declaredProject.projectId,
      type: "prod",
      reference: "production-notes",
      region: "aws-ca-central-1",
    }).pipe(removal);
    yield* Convex.DeployKey("Key", {
      deployment: declaredDeployment,
      name: "writer",
      allowedActions: ["deployment:deploy"],
    });
    return declaredDeployment.url;
  });

it.effect(
  "provisions linked cloud resources with a scoped transport, revokes the key, and retains data",
  () =>
    Effect.gen(function* () {
      const cloud = mockManagementApi();
      cloud.projects.length = 0;
      cloud.deployments.length = 0;
      const fixture = stackFixture({
        config: { CONVEX_ACCESS_TOKEN: token },
        fetch: cloud.fetch,
      });
      yield* fixture.plan(provision());
      expect(cloud.log).toEqual([]);
      const deployedUrl = yield* fixture.deploy(provision());
      expect(deployedUrl).toBe(deploymentUrl);
      expect(cloud.log).toEqual([
        "/v1/teams/5/create_project",
        "/v1/projects/12/create_deployment",
        `/v1/deployments/${name}/create_deploy_key`,
      ]);
      yield* fixture.deploy(provision());
      expect(cloud.log).toHaveLength(3);
      yield* fixture.deploy(Effect.void);
      expect(cloud.projects).toHaveLength(1);
      expect(cloud.deployments).toHaveLength(1);
      expect(cloud.log.at(-1)).toBe(
        `/v1/deployments/${name}/delete_deploy_key`,
      );
      const rejected = yield* renderStackFailure(fixture.deploy(provision()));
      expect(rejected).toContain("OwnedBySomeoneElse");
      yield* fixture.deploy(provision(true).pipe(adopt()));
      yield* fixture.deploy(Effect.void);
      expect(cloud.log.slice(-3)).toEqual([
        `/v1/deployments/${name}/delete_deploy_key`,
        `/v1/deployments/${name}/delete`,
        "/v1/projects/12/delete",
      ]);
    }),
);

it.effect(
  "does not fetch another project page after the registered provider finds a duplicate",
  () =>
    Effect.gen(function* () {
      const cursors: Array<string | null> = [];
      const fixture = stackFixture({
        config: { CONVEX_ACCESS_TOKEN: token },
        fetch: (request) =>
          Effect.sync(() => {
            const cursor = new URL(request.url).searchParams.get("cursor");
            cursors.push(cursor);
            if (cursor !== null) {
              return new Response(null, { status: 500 });
            }
            return Response.json({
              items: [project, { ...project, id: 13 }],
              pagination: { hasMore: true, nextCursor: "unused" },
            });
          }),
      });
      const message = yield* renderStackFailure(
        fixture.plan(
          Convex.Project("Project", {
            teamId: project.teamId,
            name: project.name,
          }).pipe(Effect.asVoid),
        ),
      );
      expect(message).toContain("More than one project");
      expect(cursors).toEqual([null]);
    }),
);

const teamProject = (teamId: TeamId.TeamId) =>
  Convex.Project("Project", { teamId, name: "Notes" }).pipe(
    adopt(),
    Effect.asVoid,
  );

const changedDeployment = (
  projectId: ProjectId.ProjectId,
  type: "prod" | "dev",
  region: "aws-ca-central-1" | "aws-us-east-1",
) =>
  Convex.Deployment("Deployment", {
    projectId,
    type,
    region,
    reference: "production-notes",
  }).pipe(Effect.asVoid);

it.effect(
  "refuses ambiguous discovery and identity changes without modifying existing infrastructure",
  () =>
    Effect.gen(function* () {
      const cloud = mockManagementApi();
      const fixture = stackFixture({
        config: { CONVEX_ACCESS_TOKEN: token },
        fetch: cloud.fetch,
      });
      cloud.projects.push({ ...project, id: ProjectId.ProjectId.make(13) });
      const ambiguous = yield* renderStackFailure(
        fixture.plan(teamProject(TeamId.TeamId.make(5))),
      );
      expect(ambiguous).toContain("More than one");
      cloud.projects.pop();
      yield* fixture.deploy(teamProject(TeamId.TeamId.make(5)));
      const moved = yield* renderStackFailure(
        fixture.plan(teamProject(TeamId.TeamId.make(6))),
      );
      expect(moved).toContain("teamId");
      yield* fixture.deploy(provision().pipe(adopt()));
      for (const changedDeploymentStack of [
        changedDeployment(
          ProjectId.ProjectId.make(13),
          "prod",
          "aws-ca-central-1",
        ),
        changedDeployment(
          ProjectId.ProjectId.make(12),
          "dev",
          "aws-ca-central-1",
        ),
        changedDeployment(
          ProjectId.ProjectId.make(12),
          "prod",
          "aws-us-east-1",
        ),
      ]) {
        const message = yield* renderStackFailure(
          fixture.plan(changedDeploymentStack),
        );
        expect(message).toContain("conflicting");
      }
      expect(cloud.log).toEqual([
        "/v1/projects/12",
        `/v1/deployments/${name}/create_deploy_key`,
      ]);
    }),
);

it.effect(
  "requires a new key resource instead of replacing credentials on a prop change",
  () =>
    Effect.gen(function* () {
      const cloud = mockManagementApi();
      const fixture = stackFixture({
        config: { CONVEX_ACCESS_TOKEN: token },
        fetch: cloud.fetch,
      });
      const declare = (scope: "deployment:deploy" | "deployment:env:write") =>
        Convex.DeployKey("Key", {
          deployment: { name },
          name: "writer",
          allowedActions: [scope],
        }).pipe(Effect.asVoid);
      yield* fixture.deploy(declare("deployment:deploy"));
      const refused = yield* renderStackFailure(
        fixture.deploy(declare("deployment:env:write")),
      );
      expect(refused).toContain("DeployKeyChangeRequiresNewResource");
      expect(cloud.log).toEqual([`/v1/deployments/${name}/create_deploy_key`]);
    }),
);

it.effect(
  "refuses a key whose saved secret is lost and reissues one revoked outside the stack",
  () =>
    Effect.gen(function* () {
      for (const lose of ["state", "remote"]) {
        const cloud = mockManagementApi();
        const fixture = stackFixture({
          fetch: cloud.fetch,
          config: { CONVEX_ACCESS_TOKEN: token },
        });
        const declared = Convex.DeployKey("Key", {
          deployment: { name },
          name: "writer",
        }).pipe(Effect.asVoid);
        yield* fixture.deploy(declared);
        const deployKeyState = fixture.rows.Fixture.test.Key;
        if (lose === "remote") {
          cloud.forgetKey();
        } else if (deployKeyState.attr !== undefined) {
          delete deployKeyState.attr.deployKey;
        }
        const result = yield* Effect.exit(fixture.deploy(declared));
        if (lose === "remote") {
          expect(Exit.isSuccess(result)).toBe(true);
          expect(cloud.log).toEqual([
            `/v1/deployments/${name}/create_deploy_key`,
            `/v1/deployments/${name}/create_deploy_key`,
          ]);
        } else {
          expect(Exit.isFailure(result)).toBe(true);
          if (Exit.isFailure(result)) {
            const text = Cause.pretty(result.cause);
            expect(text).toContain("missing saved secret");
            expect(text).not.toContain(token);
            expect(text).not.toContain(deployKey);
          }
          expect(cloud.log).toHaveLength(1);
        }
      }
    }),
);

const loseResponse = <A>(proceed: Effect.Effect<A, ConvexFake.Failure>) =>
  proceed.pipe(Effect.andThen(Effect.fail(ConvexFake.transportError())));

const mutations = (fake: ConvexFake.ConvexFake) =>
  Array.filter(fake.calls, (calledOperation) =>
    /^(create|update|delete)/u.test(calledOperation),
  );

const references = (fake: ConvexFake.ConvexFake) =>
  Array.flatMap(fake.deployments(), (fakeDeployment) =>
    fakeDeployment.kind === "cloud" ? [fakeDeployment.reference] : [],
  );

it.effect(
  "manages an existing project or deployment only with adoption and refuses a duplicate",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const notes = fake.addProject("Notes");
      const live = fake.addDeployment(notes.id, { reference: "notes" });
      const existingProject = Convex.Project("Project", {
        teamId: notes.teamId,
        name: "Notes",
      }).pipe(Effect.map((projectAttributes) => projectAttributes.projectId));
      const existingDeployment = Convex.Deployment("Deployment", {
        projectId: notes.id,
        type: "prod",
        reference: "notes",
      }).pipe(Effect.map((deploymentAttributes) => deploymentAttributes.name));
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const unownedProject = yield* renderStackFailure(
        fixture.plan(existingProject),
      );
      expect(unownedProject).toContain("OwnedBySomeoneElse");
      const unownedDeployment = yield* renderStackFailure(
        fixture.plan(existingDeployment),
      );
      expect(unownedDeployment).toContain("OwnedBySomeoneElse");
      const adopted = yield* fixture.deploy(
        Effect.all([existingProject, existingDeployment], {
          concurrency: 1,
        }).pipe(adopt()),
      );
      expect(adopted).toEqual([notes.id, live.name]);
      fake.addProject("Notes");
      fake.addDeployment(notes.id, { reference: "notes" });
      const fresh = stackFixture({ fetch: fake.fetch, config: fake.config });
      const projects = yield* renderStackFailure(
        fresh.plan(existingProject.pipe(adopt())),
      );
      expect(projects).toContain("AmbiguousProject");
      const deployments = yield* renderStackFailure(
        fresh.plan(existingDeployment.pipe(adopt())),
      );
      expect(deployments).toContain("AmbiguousDeployment");
      expect(mutations(fake)).toEqual(["updateProject"]);
      expect(fake.projects()[0].tags).toEqual([
        expect.stringMatching(/^alchemy-[\da-f]{24}$/u),
      ]);
    }),
);

const generated = Effect.gen(function* () {
  const declaredProject = yield* Convex.Project("Project", {
    teamId: TeamId.TeamId.make(5),
  });
  yield* Convex.Deployment("Deployment", {
    projectId: declaredProject.projectId,
    type: "prod",
  });
});

it.effect.each(["createProject", "createDeployment"] as const)(
  "finds a %s whose response was lost by its generated name, resuming a tagged project and refusing an untagged deployment without adoption",
  (lost) =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      if (lost === "createProject") {
        fake.on("createProject", loseResponse);
      } else {
        fake.on("createDeployment", loseResponse);
      }
      const interrupted = yield* renderStackFailure(fixture.deploy(generated));
      expect(interrupted).toContain("TransportError");
      fake.on(lost, undefined);
      if (lost === "createProject") {
        yield* fixture.deploy(generated);
      } else {
        const retried = yield* renderStackFailure(fixture.deploy(generated));
        expect(retried).toContain("OwnedBySomeoneElse");
      }
      expect(
        Array.filter(fake.calls, (calledOperation) => calledOperation === lost),
      ).toHaveLength(1);
      expect(
        Array.map(fake.projects(), (fakeProject) => fakeProject.name),
      ).toEqual([expect.stringMatching(/^alchemy-project-/u)]);
      expect(references(fake)).toEqual([
        expect.stringMatching(/^alchemy-deployment-/u),
      ]);
    }),
);

it.effect(
  "finishes destroying a deployment and project after losing their delete responses",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(
        Effect.gen(function* () {
          const declaredProject = yield* Convex.Project("Project", {
            teamId: TeamId.TeamId.make(5),
            name: "Notes",
          }).pipe(RemovalPolicy.destroy());
          yield* Convex.Deployment("Deployment", {
            projectId: declaredProject.projectId,
            type: "prod",
            reference: "notes",
          }).pipe(RemovalPolicy.destroy());
        }),
      );
      fake.on("deleteDeployment", loseResponse);
      fake.on("deleteProject", loseResponse);
      const first = yield* renderStackFailure(fixture.deploy(Effect.void));
      const second = yield* renderStackFailure(fixture.deploy(Effect.void));
      yield* fixture.deploy(Effect.void);
      expect([first, second]).toEqual([
        expect.stringContaining("TransportError"),
        expect.stringContaining("TransportError"),
      ]);
      expect(mutations(fake)).toEqual([
        "createProject",
        "createDeployment",
        "deleteDeployment",
        "deleteProject",
      ]);
      expect(fake.projects()).toEqual([]);
      expect(fake.deployments()).toEqual([]);
    }),
);

const declareNotes = (moved: boolean, chosen: string | undefined) =>
  Effect.gen(function* () {
    const teamId = TeamId.TeamId.make(5);
    const declaredProject = yield* Convex.Project(
      moved ? "MovedProject" : "Project",
      chosen === undefined ? { teamId } : { teamId, name: chosen },
    ).pipe(moved ? Rename.renamedFrom("Project") : identity);
    const hosted = {
      projectId: declaredProject.projectId,
      type: "prod",
    } as const;
    yield* Convex.Deployment(
      moved ? "MovedDeployment" : "Deployment",
      chosen === undefined ? hosted : { ...hosted, reference: chosen },
    ).pipe(moved ? Rename.renamedFrom("Deployment") : identity);
  });

it.effect.each([undefined, "initial"])(
  "restores the managed name and reference after an outside change and a logical ID move, initial=%s",
  (chosen) =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      yield* fixture.deploy(declareNotes(false, chosen));
      const [managedProject] = fake.projects();
      const [managedDeployment] = fake.deployments();
      yield* fake.client.managementClient.updateProject(managedProject.id, {
        name: "external",
      });
      yield* fake.client.managementClient.updateDeployment(
        managedDeployment.name,
        {
          reference: "external",
        },
      );
      yield* fixture.deploy(declareNotes(true, undefined));
      const [movedProject] = fake.projects();
      expect(movedProject).toEqual({
        ...managedProject,
        tags: [expect.stringMatching(/^alchemy-[\da-f]{24}$/u)],
      });
      expect(movedProject.tags).not.toEqual(managedProject.tags);
      expect(fake.deployments()).toEqual([managedDeployment]);
      expect(mutations(fake)).toEqual([
        "createProject",
        "createDeployment",
        "updateProject",
        "updateDeployment",
        "updateProject",
        "updateDeployment",
      ]);
    }),
);

it.effect(
  "refuses to adopt or destroy a deployment with the requested reference in another region",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const owner = fake.addProject("Notes");
      const live = fake.addDeployment(owner.id, { reference: "notes" });
      const fixture = stackFixture({ fetch: fake.fetch, config: fake.config });
      const refused = yield* renderStackFailure(
        fixture.deploy(
          Convex.Deployment("Deployment", {
            projectId: owner.id,
            type: "prod",
            reference: "notes",
            region: "aws-eu-west-1",
          }).pipe(adopt(), Effect.asVoid),
        ),
      );
      expect(refused).toContain("DeploymentReferenceAlreadyExists");
      yield* fixture.deploy(Effect.void);
      expect(fake.deployments()).toEqual([live]);
      expect(mutations(fake)).toEqual(["createDeployment"]);
    }),
);

const unnamed = Effect.gen(function* () {
  const declaredProject = yield* Convex.Project("Project", {
    teamId: TeamId.TeamId.make(5),
  });
  const declaredDeployment = yield* Convex.Deployment("Deployment", {
    projectId: declaredProject.projectId,
    type: "prod",
  });
  yield* Convex.DeployKey("Key", { deployment: declaredDeployment });
});

it.effect(
  "generates distinct Convex names for each resource kind and each new instance",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      yield* stackFixture({ fetch: fake.fetch, config: fake.config }).deploy(
        unnamed,
      );
      yield* stackFixture({ fetch: fake.fetch, config: fake.config }).deploy(
        unnamed,
      );
      const names = [
        ...Array.map(fake.projects(), (fakeProject) => fakeProject.name),
        ...references(fake),
        ...Array.flatMap(fake.deployments(), (fakeDeployment) =>
          Array.map(
            fake.keys(fakeDeployment.name),
            (issuedKey) => issuedKey.name,
          ),
        ),
      ];
      expect(names).toEqual([
        expect.stringMatching(/^alchemy-project-/u),
        expect.stringMatching(/^alchemy-project-/u),
        expect.stringMatching(/^alchemy-deployment-/u),
        expect.stringMatching(/^alchemy-deployment-/u),
        expect.stringMatching(/^alchemy-key-/u),
        expect.stringMatching(/^alchemy-key-/u),
      ]);
      expect(new Set(names).size).toBe(6);
    }),
);

it.effect(
  "sends Convex a valid deployment reference for an all-numeric instance ID",
  () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
            if (array !== null) {
              new Uint8Array(
                array.buffer,
                array.byteOffset,
                array.byteLength,
              ).fill(0x12);
            }
            return array;
          }),
        ),
        (random) => Effect.sync(() => random.mockRestore()),
      );
      const fake = ConvexFake.make();
      const owner = fake.addProject("Notes");
      yield* stackFixture({ fetch: fake.fetch, config: fake.config }).deploy(
        Convex.Deployment("Deployment", {
          projectId: owner.id,
          type: "prod",
        }).pipe(Effect.asVoid),
      );
      const [reference] = references(fake);
      expect(reference).toContain("12121212121212121212121212121212");
      expect(reference).toMatch(/^[a-z0-9/-]{3,100}$/u);
      expect(reference).not.toMatch(/^[a-z]+-[a-z]+-[0-9]+$/u);
      expect(reference).not.toMatch(/^local-/u);
    }),
);
