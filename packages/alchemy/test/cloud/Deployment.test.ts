import * as Deployment from "@confect/alchemy/Deployment";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, layer } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Network from "../fixtures/Network.js";
import * as Cloud from "./Cloud.js";

type Sandbox = Effect.Success<typeof Cloud.sandbox>;

const resourceIdentity = {
  id: "Deployment",
  fqn: "Deployment",
  instanceId: "01",
};

const notesReference = DeploymentReference.DeploymentReference.make("notes");

/**
 * Finds a project of another team among the IDs just below `projectId`. Convex
 * answers 404 `TeamNotFound` for another team's project and `ProjectNotFound`
 * for a deleted one.
 */
const findUnreachableProjectId = (
  sandbox: Sandbox,
  projectId: ProjectId.ProjectId,
) =>
  Effect.findFirst(
    Array.makeBy(50, (offset) =>
      ProjectId.ProjectId.make(projectId - offset - 1),
    ),
    (candidateProjectId) =>
      sandbox.managementClient.getProject(candidateProjectId).pipe(
        Effect.as(false),
        Effect.catchTag("NotFound", (notFoundError) =>
          Effect.succeed(notFoundError.code === "TeamNotFound"),
        ),
      ),
  ).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.die("No project of another team is near the test's project"),
        onSome: Effect.succeed,
      }),
    ),
  );

const makeProvider = Effect.gen(function* () {
  const sandbox = yield* Cloud.sandbox;
  const services = yield* Layer.build(sandbox.layer);
  const provider = yield* Effect.provide(Deployment.provider, services);
  const createProject = (label: string) =>
    sandbox.managementClient
      .createProject(sandbox.teamId, {
        projectName: sandbox.projectName(label),
      })
      .pipe(Effect.map(({ projectId }) => projectId));
  const createNotesDeployment = (projectId: ProjectId.ProjectId) =>
    Effect.gen(function* () {
      const deploymentProps = {
        projectId,
        type: "prod",
        reference: notesReference,
      } as const;
      const liveDeployment = yield* sandbox.managementClient.createDeployment(
        projectId,
        { type: "prod", reference: notesReference },
      );
      const savedAttributes = yield* Effect.fromResult(
        Deployment.deploymentAttributesFromConvexDeployment(
          liveDeployment,
          deploymentProps,
          notesReference,
        ),
      );
      return { liveDeployment, deploymentProps, savedAttributes };
    });
  return { sandbox, services, provider, createProject, createNotesDeployment };
});

layer(Cloud.layer, { excludeTestServices: true })(
  "Convex.Deployment against Convex",
  (it) => {
    it.effect(
      "counts a deployment as deleted only when its project confirms it",
      () =>
        Effect.gen(function* () {
          const { sandbox, services, createProject } = yield* makeProvider;
          const { accessToken } = yield* Cloud.credentials;
          const managementClient = yield* ManagementClient.make(
            accessToken,
          ).pipe(Effect.provide(services));
          const projectId = yield* createProject("notes");
          const lookup = (
            deploymentName: DeploymentName.DeploymentName,
            savedProjectId = projectId,
          ) =>
            Deployment.lookupDeployment(managementClient, {
              name: deploymentName,
              projectId: savedProjectId,
            }).pipe(Effect.map((deploymentLookup) => deploymentLookup._tag));
          const first = yield* sandbox.managementClient.createDeployment(
            projectId,
            { type: "dev", reference: "first" },
          );
          const found = yield* lookup(first.name);
          yield* sandbox.managementClient.deleteDeployment(first.name);
          const deleted = yield* lookup(first.name);
          const unreachableProjectId = yield* findUnreachableProjectId(
            sandbox,
            projectId,
          );
          const hidden = yield* lookup(first.name, unreachableProjectId);
          const second = yield* sandbox.managementClient.createDeployment(
            projectId,
            { type: "dev", reference: "second" },
          );
          sandbox.network.on("getDeployment", Network.respond(404));
          const listed = yield* lookup(second.name);
          sandbox.network.on("listDeployments", Network.respond(404));
          const unexplained = yield* lookup(second.name);
          sandbox.network.on("getDeployment", undefined);
          sandbox.network.on("listDeployments", undefined);
          yield* sandbox.managementClient.deleteProject(projectId);
          const cascaded = yield* lookup(second.name);
          expect([
            found,
            deleted,
            hidden,
            listed,
            unexplained,
            cascaded,
          ]).toEqual([
            "Found",
            "Missing",
            "Inaccessible",
            "Found",
            "Inaccessible",
            "Missing",
          ]);
          expect(sandbox.network.calls).toEqual([
            "getDeployment",
            ...Array.flatten(
              Array.replicate(["getDeployment", "listDeployments"] as const, 5),
            ),
          ]);
        }),
    );

    it.effect(
      "finds nothing to recover from an interrupted create once its project is deleted",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, createProject, createNotesDeployment } =
            yield* makeProvider;
          const projectId = yield* createProject("notes");
          const { deploymentProps } = yield* createNotesDeployment(projectId);
          yield* sandbox.managementClient.deleteProject(projectId);
          const recovered = yield* provider.read({
            ...resourceIdentity,
            olds: deploymentProps,
            output: undefined,
          });
          expect(recovered).toBeUndefined();
          expect(sandbox.network.calls).toEqual(["getProjectDeployment"]);
        }),
    );

    it.effect(
      "refuses to delete a deployment that moved to another project",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, createProject, createNotesDeployment } =
            yield* makeProvider;
          const projectId = yield* createProject("notes");
          const otherProjectId = yield* createProject("other");
          const { liveDeployment, deploymentProps, savedAttributes } =
            yield* createNotesDeployment(projectId);
          yield* sandbox.managementClient.transferDeployment(
            liveDeployment.name,
            { destinationProjectId: otherProjectId },
          );
          const error = yield* provider
            .delete({
              ...resourceIdentity,
              olds: deploymentProps,
              output: savedAttributes,
              session: noopSession,
              bindings: [],
            })
            .pipe(Effect.flip);
          expect(error).toMatchObject({
            _tag: "DeploymentIdentityChange",
            deploymentName: liveDeployment.name,
            field: "projectId",
            current: `${otherProjectId}`,
            requested: `${projectId}`,
          });
          expect(sandbox.network.calls).toEqual(["getDeployment"]);
          const remainingDeployment =
            yield* sandbox.managementClient.getDeployment(liveDeployment.name);
          expect(remainingDeployment.projectId).toBe(otherProjectId);
        }),
    );

    it.effect(
      "plans from the live deployment whether it is unchanged, in another project, or deleted",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, createProject, createNotesDeployment } =
            yield* makeProvider;
          const projectId = yield* createProject("notes");
          const otherProjectId = yield* createProject("other");
          const { liveDeployment, deploymentProps, savedAttributes } =
            yield* createNotesDeployment(projectId);
          const plan = () =>
            provider.diff({
              ...resourceIdentity,
              olds: deploymentProps,
              news: deploymentProps,
              output: savedAttributes,
              oldBindings: [],
              newBindings: [],
            });
          const unchanged = yield* plan();
          yield* sandbox.managementClient.transferDeployment(
            liveDeployment.name,
            { destinationProjectId: otherProjectId },
          );
          const moved = yield* plan().pipe(Effect.flip);
          yield* sandbox.managementClient.deleteDeployment(liveDeployment.name);
          const deleted = yield* plan();
          expect(unchanged).toBeUndefined();
          expect(moved).toMatchObject({
            _tag: "DeploymentIdentityChange",
            field: "projectId",
            current: `${otherProjectId}`,
            requested: `${projectId}`,
          });
          expect(deleted).toEqual({ action: "update" });
          expect(sandbox.network.calls).toEqual([
            "getDeployment",
            "getDeployment",
            "getDeployment",
            "listDeployments",
          ]);
        }),
    );
  },
);
