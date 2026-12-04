import type * as Deployment from "@confect/alchemy/Deployment";
import * as DeploymentModule from "../src/Deployment";
import type { ManagementApi } from "@confect/platform";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as PlatformError from "@confect/platform/PlatformError";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as ConvexFake from "./fixtures/ConvexFake";
import * as RuntimeMarker from "./RuntimeMarker";

it("outputs a branded reference but accepts a chosen one as a string", () => {
  expectTypeOf<
    Deployment.DeploymentAttributes["reference"]
  >().toEqualTypeOf<DeploymentReference.DeploymentReference>();
  expectTypeOf<
    NonNullable<Deployment.DeploymentProps["reference"]>
  >().toEqualTypeOf<string>();
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/Deployment"),
      );
      yield* RuntimeMarker.verify({
        original: DeploymentModule.DeploymentIdentityChange,
        copy: copy.DeploymentIdentityChange,
        typeId: "~@confect/alchemy/Deployment/DeploymentIdentityChange",
        fields: {
          deploymentName: "happy-otter-123",
          field: "region",
          current: "aws-us-east-1",
          requested: "aws-eu-west-1",
        },
        wire: {
          _tag: "DeploymentIdentityChange",
          deploymentName: "happy-otter-123",
          field: "region",
          current: "aws-us-east-1",
          requested: "aws-eu-west-1",
        },
      });
      yield* RuntimeMarker.verify({
        original: DeploymentModule.UnsupportedLocalDeployment,
        copy: copy.UnsupportedLocalDeployment,
        typeId: "~@confect/alchemy/Deployment/UnsupportedLocalDeployment",
        fields: { deploymentName: "local-notes" },
        wire: {
          _tag: "UnsupportedLocalDeployment",
          deploymentName: "local-notes",
        },
      });
      yield* RuntimeMarker.verify({
        original: DeploymentModule.AmbiguousDeployment,
        copy: copy.AmbiguousDeployment,
        typeId: "~@confect/alchemy/Deployment/AmbiguousDeployment",
        fields: { projectId: 1, reference: "dev/notes" },
        wire: {
          _tag: "AmbiguousDeployment",
          projectId: 1,
          reference: "dev/notes",
        },
      });
    }),
);

const reference = (value: string) =>
  DeploymentReference.DeploymentReference.make(value);

const outcome = <A, E>(result: Result.Result<A, E>) =>
  Result.isSuccess(result) ? result.success : result.failure;

it("keeps a deployment's identity while it exists and recreates it once Convex confirms deletion", () => {
  const { planDeploymentConvergence, DeploymentObservation, DeploymentPlan } =
    DeploymentModule;
  const fake = ConvexFake.make();
  const project = fake.addProject("Notes");
  const live = fake.addDeployment(project.id, { reference: "notes" });
  const moved = ProjectId.ProjectId.make(99);
  const desired = {
    projectId: project.id,
    type: "prod",
    reference: reference("notes"),
  } as const;
  const saved = Result.getOrThrow(
    DeploymentModule.deploymentAttributesFromConvexDeployment(
      live,
      desired,
      reference("notes"),
    ),
  );
  expect(
    outcome(
      planDeploymentConvergence(
        desired,
        saved,
        DeploymentObservation.Tracked({ convexDeployment: live }),
      ),
    ),
  ).toEqual(DeploymentPlan.Keep({ deploymentAttributes: saved }));
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desired, reference: reference("renamed") },
        saved,
        DeploymentObservation.Tracked({ convexDeployment: live }),
      ),
    ),
  ).toEqual(
    DeploymentPlan.Rereference({
      deploymentAttributes: {
        ...saved,
        managedReference: reference("renamed"),
      },
    }),
  );
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desired, projectId: moved },
        saved,
        DeploymentObservation.Tracked({ convexDeployment: live }),
      ),
    ),
  ).toMatchObject({ _tag: "DeploymentIdentityChange", field: "projectId" });
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desired, projectId: moved },
        saved,
        DeploymentObservation.Untracked({ candidateDeployment: Option.none() }),
      ),
    ),
  ).toEqual(DeploymentPlan.Create());
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desired, type: "dev" },
        undefined,
        DeploymentObservation.Untracked({
          candidateDeployment: Option.some(live),
        }),
      ),
    ),
  ).toMatchObject({ _tag: "DeploymentIdentityChange", field: "type" });
  const hidden = PlatformError.NotFound.make({
    operation: "getDeployment",
    status: 404,
  });
  expect(
    outcome(
      planDeploymentConvergence(
        desired,
        saved,
        DeploymentObservation.Hidden({ notFoundError: hidden }),
      ),
    ),
  ).toBe(hidden);
});

it.effect(
  "counts a deployment as deleted only when its project confirms it",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const lookup = (deployment: ManagementApi.PlatformDeploymentResponse) =>
        DeploymentModule.lookupDeployment(fake.client.managementClient, {
          name: deployment.name,
          projectId: project.id,
        }).pipe(Effect.map((found) => found._tag));
      const first = fake.addDeployment(project.id, { reference: "first" });
      const found = yield* lookup(first);
      fake.useTeam(6);
      const hidden = yield* lookup(first);
      fake.useTeam(5);
      fake.deleteDeployment(first.name);
      const deleted = yield* lookup(first);
      const second = fake.addDeployment(project.id, { reference: "second" });
      fake.on("getDeployment", () => Effect.fail(ConvexFake.httpError(404)));
      const listed = yield* lookup(second);
      fake.on("listDeployments", () => Effect.fail(ConvexFake.httpError(404)));
      const unexplained = yield* lookup(second);
      fake.on("getDeployment", undefined);
      fake.on("listDeployments", undefined);
      fake.deleteProject(project.id);
      const cascaded = yield* lookup(second);
      expect([found, hidden, deleted, listed, unexplained, cascaded]).toEqual([
        "Found",
        "Inaccessible",
        "Missing",
        "Found",
        "Inaccessible",
        "Missing",
      ]);
    }),
);

const resourceIdentity = {
  id: "Deployment",
  fqn: "Deployment",
  instanceId: "01",
};

const notesDeployment = (fake: ConvexFake.ConvexFake) => {
  const project = fake.addProject("Notes");
  const live = fake.addDeployment(project.id, { reference: "notes" });
  const deploymentProps = {
    projectId: project.id,
    type: "prod",
    reference: reference("notes"),
  } as const;
  const saved = Result.getOrThrow(
    DeploymentModule.deploymentAttributesFromConvexDeployment(
      live,
      deploymentProps,
      reference("notes"),
    ),
  );
  return { project, live, props: deploymentProps, saved };
};

const movedToProject = (
  fake: ConvexFake.ConvexFake,
  projectId: ProjectId.ProjectId,
) =>
  fake.on("getDeployment", (proceed) =>
    proceed.pipe(Effect.map((deployment) => ({ ...deployment, projectId }))),
  );

it.effect(
  "finds nothing to recover from an interrupted create once its project is deleted",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const { project, props: deploymentProps } = notesDeployment(fake);
      fake.deleteProject(project.id);
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(
        DeploymentModule.provider,
        services,
      );
      const recovered = yield* provider.read({
        ...resourceIdentity,
        olds: deploymentProps,
        output: undefined,
      });
      expect(recovered).toBeUndefined();
      expect(fake.calls).toEqual(["listDeployments"]);
    }),
);

it.effect("refuses to delete a deployment that moved to another project", () =>
  Effect.gen(function* () {
    const fake = ConvexFake.make();
    const {
      project,
      live,
      props: deploymentProps,
      saved,
    } = notesDeployment(fake);
    const otherProject = fake.addProject("Other");
    movedToProject(fake, otherProject.id);
    const services = yield* Layer.build(fake.layer);
    const provider = yield* Effect.provide(DeploymentModule.provider, services);
    const error = yield* provider
      .delete({
        ...resourceIdentity,
        olds: deploymentProps,
        output: saved,
        session: noopSession,
        bindings: [],
      })
      .pipe(Effect.flip);
    expect(error).toMatchObject({
      _tag: "DeploymentIdentityChange",
      deploymentName: live.name,
      field: "projectId",
      current: `${otherProject.id}`,
      requested: `${project.id}`,
    });
    expect(fake.calls).toEqual(["getDeployment"]);
    expect(fake.deployments()).toEqual([live]);
  }),
);

it.effect(
  "plans from the live deployment whether it is unchanged, in another project, or deleted",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const { live, props: deploymentProps, saved } = notesDeployment(fake);
      const otherProject = fake.addProject("Other");
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(
        DeploymentModule.provider,
        services,
      );
      const plan = () =>
        provider.diff({
          ...resourceIdentity,
          olds: deploymentProps,
          news: deploymentProps,
          output: saved,
          oldBindings: [],
          newBindings: [],
        });
      const unchanged = yield* plan();
      movedToProject(fake, otherProject.id);
      const moved = yield* plan().pipe(Effect.flip);
      fake.on("getDeployment", undefined);
      fake.deleteDeployment(live.name);
      const deleted = yield* plan();
      expect(unchanged).toBeUndefined();
      expect(moved).toMatchObject({
        _tag: "DeploymentIdentityChange",
        field: "projectId",
      });
      expect(deleted).toEqual({ action: "update" });
      expect(fake.calls).toEqual([
        "getDeployment",
        "getDeployment",
        "getDeployment",
        "listDeployments",
      ]);
    }),
);
