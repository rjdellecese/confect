import * as Key from "@confect/alchemy/DeployKey";
import * as KeyModule from "../src/DeployKey";
import type { InvalidTarget } from "../src/Errors";
import * as OfflineProvider from "./fixtures/OfflineProvider";
import { stackContext } from "./fixtures/StackContext";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as AccessTokenId from "@confect/platform/AccessTokenId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as ProjectId from "@confect/platform/ProjectId";

const deploymentName = DeploymentName.DeploymentName.make("test-37");
const deployKeyProps = {
  deployment: { name: deploymentName },
  name: "writer",
  allowedActions: ["deployment:deploy"],
} satisfies Key.DeployKeyProps;
const projectId = ProjectId.ProjectId.make(12);
const material = "private-test-deploy-key";
const savedDeployKeyAttributes = {
  deploymentName,
  projectId,
  name: deployKeyProps.name,
  keyId: AccessTokenId.AccessTokenId.make(41),
  deployKey: Redacted.make(material),
  allowedActions: deployKeyProps.allowedActions,
} satisfies Key.DeployKeyAttributes;

it.effect(
  "replaces a key whose deployment, name, or permissions change or are unresolved, revoking first only to reuse its name",
  () =>
    Effect.gen(function* () {
      const provider = yield* OfflineProvider.build(
        KeyModule.DeployKey.Provider,
        KeyModule.DeployKeyProvider(),
      );
      const diff = OfflineProvider.diffThrough<
        KeyModule.DeployKeyProps,
        KeyModule.DeployKeyAttributes,
        InvalidTarget | KeyModule.EmptyAllowedActions
      >(provider);
      const diffs = yield* Effect.forEach(
        [
          deployKeyProps,
          { ...deployKeyProps, allowedActions: ["deployment:deploy"] },
          { ...deployKeyProps, deployment: { name: "test-37", url: "unused" } },
          { ...deployKeyProps, name: "deployer" },
          { ...deployKeyProps, allowedActions: ["deployment:env:write"] },
          { deployment: deployKeyProps.deployment, name: "writer" },
          { ...deployKeyProps, deployment: { name: "other-38" } },
          {
            ...deployKeyProps,
            deployment: Output.fromEffect(Effect.succeed({ name: "other-38" })),
          },
        ] as const,
        (newDeployKeyProps) =>
          diff({
            olds: deployKeyProps,
            news: newDeployKeyProps,
            output: savedDeployKeyAttributes,
          }),
        { concurrency: 1 },
      );
      expect(diffs).toEqual([
        undefined,
        undefined,
        undefined,
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: true },
        { action: "replace", deleteFirst: true },
        { action: "replace", deleteFirst: false },
        { action: "replace" },
      ]);
      const unnamedDiff = yield* diff({
        olds: { deployment: deployKeyProps.deployment },
        news: {
          deployment: deployKeyProps.deployment,
          allowedActions: ["deployment:deploy"],
        },
        output: savedDeployKeyAttributes,
      });
      expect(unnamedDiff).toEqual({ action: "replace", deleteFirst: false });
      const invalidTarget = yield* diff({
        olds: deployKeyProps,
        news: { deployment: { name: "Not A Name" } },
        output: savedDeployKeyAttributes,
      }).pipe(Effect.flip);
      expect(invalidTarget).toMatchObject({
        _tag: "InvalidTarget",
        field: "deploymentName",
      });
      expect(Cause.pretty(Cause.fail(invalidTarget))).not.toContain(material);
    }).pipe(Effect.provide(stackContext)),
);

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/DeployKey"),
      );
      yield* RuntimeMarker.verify({
        original: KeyModule.DeployKeyRecoveryRequired,
        copy: copy.DeployKeyRecoveryRequired,
        typeId: "~@confect/alchemy/DeployKey/DeployKeyRecoveryRequired",
        fields: {
          deploymentName: "happy-otter-123",
          keyName: "ci",
          keyIds: [7],
          reason: "missing saved secret",
        },
        wire: {
          _tag: "DeployKeyRecoveryRequired",
          deploymentName: "happy-otter-123",
          keyName: "ci",
          keyIds: [7],
          reason: "missing saved secret",
        },
      });
      yield* RuntimeMarker.verify({
        original: KeyModule.EmptyAllowedActions,
        copy: copy.EmptyAllowedActions,
        typeId: "~@confect/alchemy/DeployKey/EmptyAllowedActions",
        fields: { deploymentName: "happy-otter-123" },
        wire: {
          _tag: "EmptyAllowedActions",
          deploymentName: "happy-otter-123",
        },
      });
    }),
);

it("matches only Convex's uniqueness suffix on a requested key name", () => {
  const suffix = " (0b7e2f4c-5d1a-4c3e-9f80-2a6b1c9d7e35)";
  expect(Key.isIssuedKeyName("writer", "writer")).toBe(true);
  expect(Key.isIssuedKeyName("writer", `writer${suffix}`)).toBe(true);
  expect(Key.isIssuedKeyName("writer", "writer (copy)")).toBe(false);
  expect(Key.isIssuedKeyName("writer", `writer-ci${suffix}`)).toBe(false);
  expect(
    Key.isIssuedKeyName("writer", `writer${String.toUpperCase(suffix)}`),
  ).toBe(false);
});

it("refuses an empty action list or a malformed deployment name before calling Convex", () => {
  const none: ReadonlyArray<Key.DeployKeyAction> = [];
  const empty = Key.validateDeployKeyTarget({
    deployment: { name: "test-37" },
    allowedActions: none as NonNullable<Key.DeployKeyProps["allowedActions"]>,
  });
  expect(empty).toMatchObject({ failure: { _tag: "EmptyAllowedActions" } });
  expect(
    Key.validateDeployKeyTarget({ deployment: { name: "Not A Name" } }),
  ).toMatchObject({
    failure: { _tag: "InvalidTarget", field: "deploymentName" },
  });
});
