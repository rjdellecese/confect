import { Convex } from "@confect/alchemy";
import * as Api from "@confect/alchemy/ConvexClient";
import { it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { adopt } from "alchemy/AdoptPolicy";
import { stackFixture, failureOf } from "./StackFixture.js";
import * as AccessTokenId from "@confect/platform/AccessTokenId";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamId from "@confect/platform/TeamId";
import * as TeamSlug from "@confect/platform/TeamSlug";

const deployment = {
  name: DeploymentName.DeploymentName.make("convergence-12"),
  url: "https://convergence-12.convex.cloud",
};
const opaque = Redacted.make("opaque-issued-key");
const hosting: Api.Deployment = {
  kind: "cloud",
  name: deployment.name,
  deploymentUrl: deployment.url,
  reference: DeploymentReference.DeploymentReference.make("notes"),
  region: "aws-us-east-1",
  deploymentType: "prod",
  class: "s16",
  id: DeploymentId.DeploymentId.make(21),
  projectId: ProjectId.ProjectId.make(12),
  createTime: 1,
  isDefault: false,
};

it.effect(
  "refreshes project output drift and an externally deleted project",
  () =>
    Effect.gen(function* () {
      let project: Api.Project | undefined;
      let created = 0,
        renames = 0;
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          streamProjects: () =>
            Stream.fromIterable(project === undefined ? [] : [project]),
          getProject: () =>
            project === undefined
              ? Effect.fail(
                  Api.ConvexNotFound.make({
                    operation: "getProject",
                    convexCode: "ProjectNotFound",
                  }),
                )
              : Effect.succeed(project),
          createProject: (teamId, { projectName }) =>
            Effect.sync(() => {
              created++;
              project = {
                id: ProjectId.ProjectId.make(created),
                name: projectName,
                teamId,
                slug: ProjectSlug.ProjectSlug.make("first"),
                teamSlug: TeamSlug.TeamSlug.make("team"),
                createTime: 1,
                tags: [],
              };
              return {
                id: ProjectId.ProjectId.make(created),
                projectId: ProjectId.ProjectId.make(created),
                slug: project.slug,
              };
            }),
          updateProject: (id, { name }) =>
            Effect.sync(() => {
              renames++;
              project = {
                id,
                name: name ?? "invalid",
                teamId: TeamId.TeamId.make(1),
                slug: ProjectSlug.ProjectSlug.make("updated"),
                teamSlug: TeamSlug.TeamSlug.make("team"),
                createTime: 1,
                tags: [],
              };
              return project;
            }),
        }),
      });
      const declared = Convex.Project("P", {
        teamId: TeamId.TeamId.make(1),
        name: "Managed",
      }).pipe(Effect.map((p) => p.slug));
      yield* fixture.deploy(declared);
      const seed: Api.Project = {
        name: "Managed",
        slug: ProjectSlug.ProjectSlug.make("externally-edited"),
        teamId: TeamId.TeamId.make(1),
        teamSlug: TeamSlug.TeamSlug.make("team"),
        createTime: 1,
        tags: [],
        id: ProjectId.ProjectId.make(1),
      };
      project = seed;
      const slug = yield* fixture.deploy(declared);
      expect(slug).toBe("externally-edited");
      project = { ...seed, name: "renamed" };
      yield* fixture.deploy(declared);
      expect(renames).toBe(1);
      project = undefined;
      yield* fixture.deploy(declared);
      expect(created).toBe(2);
    }),
);

it.effect(
  "checks the live deployment reference, location and immutable region during ordinary planning",
  () =>
    Effect.gen(function* () {
      const base = {
        kind: "cloud",
        name: deployment.name,
        deploymentUrl: deployment.url,
        reference: DeploymentReference.DeploymentReference.make("notes"),
        region: "aws-us-east-1",
        deploymentType: "prod",
        class: "s16",
        id: DeploymentId.DeploymentId.make(21),
        projectId: ProjectId.ProjectId.make(12),
        createTime: 1,
        isDefault: false,
      } as const;
      let live: Extract<Api.Deployment, { kind: "cloud" }> = { ...base };
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          listDeployments: () => Effect.sync(() => [live]),
          getDeployment: () => Effect.sync(() => live),
          updateDeployment: (_name, { reference }) =>
            Effect.sync(() => {
              live = {
                ...live,
                reference: DeploymentReference.DeploymentReference.make(
                  reference ?? "missing",
                ),
              };
            }),
        }),
      });
      const d = Convex.Deployment("D", {
        type: "prod",
        projectId: ProjectId.ProjectId.make(12),
        reference: "notes",
      }).pipe(
        adopt(),
        Effect.map((r) => r.url),
      );
      yield* fixture.deploy(d);
      live = {
        ...live,
        reference: DeploymentReference.DeploymentReference.make("changed"),
      };
      let plan = yield* fixture.plan(d);
      expect(plan.resources.D.action).toBe("update");
      yield* fixture.deploy(d);
      expect(live.reference).toBe("notes");
      live = {
        ...live,
        deploymentUrl: `https://${deployment.name}.us-east-1.convex.cloud`,
      };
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
      const foreign = {
        id: ProjectId.ProjectId.make(5),
        teamId: TeamId.TeamId.make(9),
        teamSlug: TeamSlug.TeamSlug.make("team"),
        name: "Found",
        slug: ProjectSlug.ProjectSlug.make("found"),
        createTime: 1,
        tags: [],
      };
      for (const allowed of [false, true]) {
        let reads = 0,
          creates = 0;
        const fixture = stackFixture({
          client: Layer.mock(Api.ConvexClient)({
            streamProjects: () =>
              Stream.fromIterableEffect(
                Effect.sync(() => (++reads === 1 ? [] : [foreign])),
              ),
            createProject: () =>
              Effect.sync(() => {
                creates++;
                return {
                  id: ProjectId.ProjectId.make(6),
                  projectId: ProjectId.ProjectId.make(6),
                  slug: ProjectSlug.ProjectSlug.make("new"),
                };
              }),
          }),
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
          expect(id).toBe(5);
        } else {
          const diagnostic = yield* failureOf(fixture.deploy(declared));
          expect(diagnostic).toContain("adoption");
        }
        expect(creates).toBe(0);
      }
    }),
);

it.effect(
  "borrows with an opaque key and repairs managed drift before pushing code without writing unrelated names",
  () =>
    Effect.gen(function* () {
      let value = "initial",
        foreign = "not owned";
      const log: Array<string> = [];
      const fixture = stackFixture({
        client: Layer.mock(Api.ConvexClient)({
          listEnvironmentVariables: () =>
            Effect.sync(() => ({
              MANAGED: Redacted.make(value),
              OTHER: Redacted.make(foreign),
            })),
          updateEnvironmentVariables: (_url, _key, changes) =>
            Effect.sync(() => {
              expect(Record.keys(changes)).toEqual(["MANAGED"]);
              const v = changes.MANAGED;
              value =
                v === null || v === undefined
                  ? ""
                  : typeof v === "string"
                    ? v
                    : Redacted.value(v);
              log.push("env");
            }),
          getCanonicalUrls: (url) =>
            Effect.succeed({ convexCloudUrl: url, convexSiteUrl: url }),
        }),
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
          deployKey: Redacted.make("prod:convergence-12|cli"),
          cwd: import.meta.dirname,
        });
      });
      yield* fixture.deploy(declared);
      foreign = "other changed";
      yield* fixture.deploy(declared);
      value = "managed drift";
      yield* fixture.deploy(declared);
      expect(log).toEqual(["env", "code", "code", "env", "code"]);
      expect(foreign).toBe("other changed");
    }),
);

it.effect(
  "tracks a uniquified key by ID and revokes only a newly issued opaque key when its metadata cannot be verified",
  () =>
    Effect.gen(function* () {
      for (const ambiguous of [false, true]) {
        const metadata: Array<Api.DeployKey> = [
          {
            id: AccessTokenId.AccessTokenId.make(11),
            name: "preexisting",
            allowedActions: [],
            creationTime: 1,
          },
        ];
        const revoked: Array<string | Redacted.Redacted<string>> = [];
        const fixture = stackFixture({
          client: Layer.mock(Api.ConvexClient)({
            listDeployKeys: () => Effect.sync(() => [...metadata]),
            getDeployment: () => Effect.succeed(hosting),
            createDeployKey: () =>
              Effect.sync(() => {
                metadata.push({
                  id: AccessTokenId.AccessTokenId.make(12),
                  name: "writer (48653637-8a31-4615-be9a-b381ea0d0599)",
                  allowedActions: ["deployment:deploy"],
                  creationTime: 1,
                });
                if (ambiguous) {
                  metadata.push({
                    id: AccessTokenId.AccessTokenId.make(13),
                    name: "writer (0b7e2f4c-5d1a-4c3e-9f80-2a6b1c9d7e35)",
                    allowedActions: ["deployment:deploy"],
                    creationTime: 1,
                  });
                }
                return { deployKey: opaque };
              }),
            deleteDeployKey: (_name, id) =>
              Effect.sync(() => {
                revoked.push(id);
              }),
          }),
        });
        const declared = Convex.DeployKey("K", {
          name: "writer",
          deployment,
          allowedActions: ["deployment:deploy"],
        }).pipe(Effect.map((k) => k.name));
        if (ambiguous) {
          const message = yield* failureOf(fixture.deploy(declared));
          expect(message).toContain("DeployKeyRecoveryRequired");
          expect(message).not.toContain(Redacted.value(opaque));
          expect(revoked).toEqual([opaque]);
        } else {
          const actual = yield* fixture.deploy(declared);
          expect(actual).toBe("writer (48653637-8a31-4615-be9a-b381ea0d0599)");
          yield* fixture.deploy(declared);
          metadata[1] = {
            ...metadata[1],
            allowedActions: ["deployment:env:view"],
          };
          const message = yield* failureOf(fixture.plan(declared));
          expect(message).toContain("allowedActions");
          expect(revoked).toEqual([]);
        }
      }
    }),
);

const keysNamed = (names: ReadonlyArray<string>) =>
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
    const keys: Array<Api.DeployKey> = [];
    const fixture = stackFixture({
      client: Layer.mock(Api.ConvexClient)({
        listDeployKeys: () => Effect.sync(() => [...keys]),
        getDeployment: () => Effect.succeed(hosting),
        createDeployKey: (_deployment, input) =>
          Effect.sync(() => {
            keys.push({
              id: AccessTokenId.AccessTokenId.make(keys.length + 1),
              name: input.name,
              allowedActions: ["deployment:deploy"],
              creationTime: 1,
            });
            return { deployKey: opaque };
          }),
      }),
    });
    const names = ["ci-env", "ci_old", "ci"];
    yield* fixture.deploy(keysNamed(names.slice(0, 2)));
    yield* fixture.deploy(keysNamed(names));
    yield* fixture.deploy(keysNamed(names));
    expect(keys).toHaveLength(names.length);
    for (const name of names) {
      expect(keys).toContainEqual(expect.objectContaining({ name }));
    }
  }),
);
