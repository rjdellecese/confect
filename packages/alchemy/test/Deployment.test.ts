import type * as Deployment from "@confect/alchemy/Deployment";
import * as Api from "@confect/alchemy/ConvexClient";
import * as DeploymentModule from "../src/Deployment";
import type * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, expectTypeOf, it } from "@effect/vitest";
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
