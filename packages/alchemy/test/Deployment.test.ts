import type * as Deployment from "@confect/alchemy/Deployment";
import * as DeploymentModule from "../src/Deployment";
import type { ManagementApi } from "@confect/platform";
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as PlatformError from "@confect/platform/PlatformError";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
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
    }),
);

const reference = (value: string) =>
  DeploymentReference.DeploymentReference.make(value);

const outcome = <A, E>(result: Result.Result<A, E>) =>
  Result.isSuccess(result) ? result.success : result.failure;

it("keeps a deployment's identity while it exists and recreates it once Convex confirms deletion", () => {
  const { planDeploymentConvergence, DeploymentObservation, DeploymentPlan } =
    DeploymentModule;
  const projectId = ProjectId.ProjectId.make(12);
  const liveDeployment: ManagementApi.PlatformDeploymentResponse = {
    kind: "cloud",
    id: DeploymentId.DeploymentId.make(13),
    name: DeploymentName.DeploymentName.make("happy-otter-13"),
    deploymentUrl: "https://happy-otter-13.convex.cloud",
    reference: reference("notes"),
    region: "aws-us-east-1",
    deploymentType: "prod",
    class: "s16",
    projectId,
    createTime: 1,
    isDefault: false,
  };
  const otherProjectId = ProjectId.ProjectId.make(99);
  const desiredDeployment = {
    projectId,
    type: "prod",
    reference: reference("notes"),
  } as const;
  const savedAttributes = Result.getOrThrow(
    DeploymentModule.deploymentAttributesFromConvexDeployment(
      liveDeployment,
      desiredDeployment,
      reference("notes"),
    ),
  );
  expect(
    outcome(
      planDeploymentConvergence(
        desiredDeployment,
        savedAttributes,
        DeploymentObservation.Tracked({ convexDeployment: liveDeployment }),
      ),
    ),
  ).toEqual(DeploymentPlan.Keep({ deploymentAttributes: savedAttributes }));
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desiredDeployment, reference: reference("renamed") },
        savedAttributes,
        DeploymentObservation.Tracked({ convexDeployment: liveDeployment }),
      ),
    ),
  ).toEqual(
    DeploymentPlan.Rereference({
      deploymentAttributes: {
        ...savedAttributes,
        managedReference: reference("renamed"),
      },
    }),
  );
  expect(
    outcome(
      planDeploymentConvergence(
        { ...desiredDeployment, projectId: otherProjectId },
        savedAttributes,
        DeploymentObservation.Tracked({ convexDeployment: liveDeployment }),
      ),
    ),
  ).toMatchObject({ _tag: "DeploymentIdentityChange", field: "projectId" });
  for (const savedDeploymentAttributes of [savedAttributes, undefined]) {
    expect(
      outcome(
        planDeploymentConvergence(
          { ...desiredDeployment, projectId: otherProjectId },
          savedDeploymentAttributes,
          DeploymentObservation.Untracked(),
        ),
      ),
    ).toEqual(DeploymentPlan.Create());
  }
  const hiddenError = PlatformError.NotFound.make({
    operation: "getDeployment",
    status: 404,
  });
  expect(
    outcome(
      planDeploymentConvergence(
        desiredDeployment,
        savedAttributes,
        DeploymentObservation.Hidden({ notFoundError: hiddenError }),
      ),
    ),
  ).toBe(hiddenError);
});
