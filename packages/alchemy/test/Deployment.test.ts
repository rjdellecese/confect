import type * as Deployment from "@confect/alchemy/Deployment";
import * as Api from "@confect/alchemy/ConvexClient";
import * as DeploymentModule from "../src/Deployment";
import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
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

const outcome = <A, E>(result: Result.Result<A, E>) =>
  Result.isSuccess(result) ? result.success : result.failure;

it("keeps a deployment's identity while it exists and recreates it once Convex confirms deletion", () => {
  const { decide, Observation, Plan } = DeploymentModule;
  const fake = ConvexFake.make();
  const project = fake.addProject("Notes");
  const live = fake.addDeployment(project.id, { reference: "notes" });
  const moved = ProjectId.ProjectId.make(99);
  const desired = {
    projectId: project.id,
    type: "prod",
    reference: "notes",
  } as const;
  const saved = Result.getOrThrow(
    DeploymentModule.attributesOf(live, desired, "notes"),
  );
  expect(
    outcome(decide(desired, saved, Observation.Tracked({ deployment: live }))),
  ).toEqual(Plan.Keep({ attributes: saved }));
  expect(
    outcome(
      decide(
        { ...desired, reference: "renamed" },
        saved,
        Observation.Tracked({ deployment: live }),
      ),
    ),
  ).toEqual(
    Plan.Rereference({ attributes: { ...saved, managedReference: "renamed" } }),
  );
  expect(
    outcome(
      decide(
        { ...desired, projectId: moved },
        saved,
        Observation.Tracked({ deployment: live }),
      ),
    ),
  ).toMatchObject({ _tag: "DeploymentIdentityChange", field: "projectId" });
  expect(
    outcome(
      decide(
        { ...desired, projectId: moved },
        saved,
        Observation.Untracked({ candidate: Option.none() }),
      ),
    ),
  ).toEqual(Plan.Create());
  expect(
    outcome(
      decide(
        { ...desired, type: "dev" },
        undefined,
        Observation.Untracked({ candidate: Option.some(live) }),
      ),
    ),
  ).toMatchObject({ _tag: "DeploymentIdentityChange", field: "type" });
  const hidden = Api.ConvexNotFound.make({ operation: "getDeployment" });
  expect(
    outcome(decide(desired, saved, Observation.Hidden({ error: hidden }))),
  ).toBe(hidden);
});

it.effect(
  "counts a deployment as deleted only when its project confirms it",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const project = fake.addProject("Notes");
      const lookup = (deployment: Api.Deployment) =>
        DeploymentModule.lookupDeployment(fake.client, {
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
      fake.deleteProject(project.id);
      const cascaded = yield* lookup(second);
      expect([found, hidden, deleted, cascaded]).toEqual([
        "Found",
        "Inaccessible",
        "Missing",
        "Missing",
      ]);
    }),
);

const at = { id: "Deployment", fqn: "Deployment", instanceId: "01" };

const notesDeployment = (fake: ConvexFake.ConvexFake) => {
  const project = fake.addProject("Notes");
  const live = fake.addDeployment(project.id, { reference: "notes" });
  const props = {
    projectId: project.id,
    type: "prod",
    reference: "notes",
  } as const;
  const saved = Result.getOrThrow(
    DeploymentModule.attributesOf(live, props, "notes"),
  );
  return { project, live, props, saved };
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
      const { project, props } = notesDeployment(fake);
      fake.deleteProject(project.id);
      const provider = yield* DeploymentModule.provider.pipe(
        Effect.provideService(Api.ConvexClient, fake.client),
      );
      const recovered = yield* provider.read({
        ...at,
        olds: props,
        output: undefined,
      });
      expect(recovered).toBeUndefined();
      expect(fake.calls).toEqual(["listDeployments"]);
    }),
);

it.effect("refuses to delete a deployment that moved to another project", () =>
  Effect.gen(function* () {
    const fake = ConvexFake.make();
    const { project, live, props, saved } = notesDeployment(fake);
    const other = fake.addProject("Other");
    movedToProject(fake, other.id);
    const provider = yield* DeploymentModule.provider.pipe(
      Effect.provideService(Api.ConvexClient, fake.client),
    );
    const error = yield* provider
      .delete({
        ...at,
        olds: props,
        output: saved,
        session: noopSession,
        bindings: [],
      })
      .pipe(Effect.flip);
    expect(error).toMatchObject({
      _tag: "DeploymentIdentityChange",
      deploymentName: live.name,
      field: "projectId",
      current: `${other.id}`,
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
      const { live, props, saved } = notesDeployment(fake);
      const other = fake.addProject("Other");
      const provider = yield* DeploymentModule.provider.pipe(
        Effect.provideService(Api.ConvexClient, fake.client),
      );
      const plan = () =>
        provider.diff({
          ...at,
          olds: props,
          news: props,
          output: saved,
          oldBindings: [],
          newBindings: [],
        });
      const unchanged = yield* plan();
      movedToProject(fake, other.id);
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
