import * as Key from "@confect/alchemy/DeployKey";
import * as KeyModule from "../src/DeployKey";
import { Credentials } from "../src/internal/Credentials";
import * as RuntimeMarker from "./RuntimeMarker";
import { assert, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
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
const resourceIdentity = { id: "Key", fqn: "Key", instanceId: "first" };
const material = "private-test-deploy-key";
const savedDeployKeyAttributes = {
  deploymentName,
  projectId,
  name: deployKeyProps.name,
  keyId: AccessTokenId.AccessTokenId.make(41),
  deployKey: Redacted.make(material),
  allowedActions: deployKeyProps.allowedActions,
} satisfies Key.DeployKeyAttributes;

const refusingHttpClient = HttpClient.make((request) =>
  Effect.die(`Unexpected request ${request.method} ${request.url}`),
);

it.effect(
  "requires a new resource for a requested change to an already tracked key's permissions",
  () =>
    Effect.gen(function* () {
      const provider = yield* Key.provider.pipe(
        Effect.provideService(HttpClient.HttpClient, refusingHttpClient),
        Effect.provideService(
          Credentials,
          Effect.die("Unexpected credentials resolution"),
        ),
      );
      const error = yield* provider
        .diff({
          ...resourceIdentity,
          news: { ...deployKeyProps, allowedActions: ["deployment:env:write"] },
          olds: deployKeyProps,
          output: savedDeployKeyAttributes,
          oldBindings: [],
          newBindings: [],
        })
        .pipe(Effect.flip);
      assert.instanceOf(error, Key.DeployKeyChangeRequiresNewResource);
      expect(error).toMatchObject({
        keyId: AccessTokenId.AccessTokenId.make(41),
        deploymentName,
        field: "allowedActions",
      });
      expect(Cause.pretty(Cause.fail(error))).not.toContain(material);
    }),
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
        original: KeyModule.DeployKeyChangeRequiresNewResource,
        copy: copy.DeployKeyChangeRequiresNewResource,
        typeId:
          "~@confect/alchemy/DeployKey/DeployKeyChangeRequiresNewResource",
        fields: { deploymentName: "happy-otter-123", keyId: 7, field: "name" },
        wire: {
          _tag: "DeployKeyChangeRequiresNewResource",
          deploymentName: "happy-otter-123",
          keyId: 7,
          field: "name",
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
