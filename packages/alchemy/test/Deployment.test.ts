import type * as Deployment from "@confect/alchemy/Deployment";
import * as DeploymentModule from "../src/Deployment";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as OfflineProvider from "./fixtures/OfflineProvider";
import { stackContext } from "./fixtures/StackContext";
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
        original: DeploymentModule.DeploymentIdentityChanged,
        copy: copy.DeploymentIdentityChanged,
        typeId: "~@confect/alchemy/Deployment/DeploymentIdentityChanged",
        fields: {
          deploymentName: "happy-otter-123",
          field: "region",
          current: "aws-us-east-1",
          requested: "aws-eu-west-1",
        },
        wire: {
          _tag: "DeploymentIdentityChanged",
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

const projectId = ProjectId.ProjectId.make(12);
const savedDeployment = {
  projectId,
  name: DeploymentName.DeploymentName.make("happy-otter-123"),
  reference: DeploymentReference.DeploymentReference.make("notes"),
  type: "prod",
  url: "https://happy-otter-123.convex.cloud",
  region: "aws-us-east-1",
} satisfies Deployment.DeploymentAttributes;

it.effect(
  "replaces a deployment that Convex still has when its project, type, or region changes, deleting first only to reuse a reference in the same project, and updates it while one is unresolved",
  () =>
    Effect.gen(function* () {
      const provider = yield* OfflineProvider.buildAnswering(
        DeploymentModule.Deployment.Provider,
        DeploymentModule.DeploymentProvider(),
        () =>
          Response.json({
            kind: "cloud",
            id: 7,
            name: savedDeployment.name,
            createTime: 100,
            deploymentType: savedDeployment.type,
            projectId: savedDeployment.projectId,
            creator: 5,
            previewIdentifier: null,
            region: savedDeployment.region,
            isDefault: true,
            reference: savedDeployment.reference,
            dashboardEditConfirmation: null,
            deploymentUrl: savedDeployment.url,
            class: "s16",
            sendLogsToClient: null,
          }),
      );
      const diff = OfflineProvider.diffThrough<
        DeploymentModule.DeploymentProps,
        DeploymentModule.DeploymentAttributes
      >(provider);
      const declared = { projectId, type: "prod" } as const;
      const diffs = yield* Effect.forEach(
        [
          declared,
          { ...declared, region: "aws-us-east-1" },
          { ...declared, reference: "notes" },
          { ...declared, reference: "renamed" },
          { ...declared, projectId: ProjectId.ProjectId.make(13) },
          {
            ...declared,
            projectId: ProjectId.ProjectId.make(13),
            reference: "notes",
          },
          { ...declared, type: "dev" },
          { ...declared, type: "dev", reference: "notes" },
          { ...declared, region: "aws-eu-west-1", reference: "notes" },
          {
            ...declared,
            projectId: Output.fromEffect(
              Effect.succeed(ProjectId.ProjectId.make(13)),
            ),
          },
        ] as const,
        (newDeploymentProps) =>
          diff({
            olds: declared,
            news: newDeploymentProps,
            output: savedDeployment,
          }),
        { concurrency: 1 },
      );
      expect(diffs).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: true },
        { action: "replace", deleteFirst: true },
        { action: "update" },
      ]);
    }).pipe(Effect.provide(stackContext)),
);

it.effect(
  "plans to recreate a saved deployment that Convex no longer has, with no stable output, and plans a replacement without asking Convex",
  () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const provider = yield* OfflineProvider.buildAnswering(
        DeploymentModule.Deployment.Provider,
        DeploymentModule.DeploymentProvider(),
        (methodAndPath) => {
          requests.push(methodAndPath);
          return OfflineProvider.projectNotFound();
        },
      );
      const diff = OfflineProvider.diffThrough<
        DeploymentModule.DeploymentProps,
        DeploymentModule.DeploymentAttributes
      >(provider);
      const declared = { projectId, type: "prod" } as const;
      const replaced = yield* diff({
        olds: declared,
        news: { ...declared, type: "dev" },
        output: savedDeployment,
      });
      const unsaved = yield* diff({
        olds: declared,
        news: declared,
        output: undefined,
      });
      expect([replaced, unsaved]).toEqual([
        { action: "replace", deleteFirst: false },
        undefined,
      ]);
      expect(requests).toEqual([]);
      const vanished = yield* diff({
        olds: declared,
        news: declared,
        output: savedDeployment,
      });
      expect(vanished).toEqual({ action: "update", stables: [] });
      expect(requests).toEqual([
        "GET /v1/deployments/happy-otter-123",
        "GET /v1/projects/12/list_deployments",
      ]);
    }).pipe(Effect.provide(stackContext)),
);
