import * as Key from "@confect/alchemy/DeployKey";
import * as KeyModule from "../src/DeployKey";
import * as ConvexFake from "./fixtures/ConvexFake";
import * as RuntimeMarker from "./RuntimeMarker";
import { assert, expect, it } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import type { ResourceState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
const expectedRecovery = (
  error: unknown,
  issued: { readonly deploymentName: string; readonly secret: string },
  reason: Key.DeployKeyRecoveryRequired["reason"],
  keyIds: ReadonlyArray<number>,
  advice: string,
) => {
  assert.instanceOf(error, Key.DeployKeyRecoveryRequired);
  expect(error).toMatchObject({
    _tag: "DeployKeyRecoveryRequired",
    deploymentName: issued.deploymentName,
    keyName: deployKeyProps.name,
    keyIds,
    reason,
  });
  expect(error.message).toContain(advice);
  expect(Cause.pretty(Cause.fail(error))).not.toContain(issued.secret);
};

const hosted = () => {
  const fake = ConvexFake.make();
  const project = fake.addProject("Notes");
  const hosting = fake.addDeployment(project.id, { reference: "notes" });
  return { fake, project, hosting };
};

it.effect(
  "distinguishes a missing saved secret, a missing remote key, and an existing unowned name",
  () =>
    Effect.gen(function* () {
      const { fake, project, hosting } = hosted();
      const oldDeployKeyProps = {
        ...deployKeyProps,
        deployment: { name: hosting.name },
      };
      const { metadata, deployKey } = fake.issueKey(
        hosting.name,
        deployKeyProps.name,
        deployKeyProps.allowedActions,
      );
      const issued = {
        deploymentName: hosting.name,
        secret: Redacted.value(deployKey),
      };
      const tracked = {
        deploymentName: hosting.name,
        projectId: project.id,
        name: deployKeyProps.name,
        keyId: metadata.id,
        deployKey,
        allowedActions: deployKeyProps.allowedActions,
      } satisfies Key.DeployKeyAttributes;
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(Key.provider, services);
      const missing = Redacted.make(issued.secret);
      Redacted.wipeUnsafe(missing);
      const read = (attributes: Key.DeployKeyAttributes | undefined) =>
        provider
          .read({
            ...resourceIdentity,
            olds: oldDeployKeyProps,
            output: attributes,
          })
          .pipe(Effect.flip);
      const saved = yield* read({ ...tracked, deployKey: missing });
      expectedRecovery(
        saved,
        issued,
        "missing saved secret",
        [metadata.id],
        "Restore its protected state",
      );
      const collision = yield* read(undefined);
      expectedRecovery(
        collision,
        issued,
        "key name already exists",
        [metadata.id],
        "choose a different name",
      );
      yield* fake.client.managementClient.deleteDeployKey(hosting.name, {
        id: deployKey,
      });
      const notFound = yield* read(tracked);
      expectedRecovery(
        notFound,
        issued,
        "key not found",
        [metadata.id],
        "Verify the deployment and key ID",
      );
    }),
);

it.effect(
  "requires a new resource for a requested change to an already tracked key's permissions",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const services = yield* Layer.build(fake.layer);
      const provider = yield* Effect.provide(Key.provider, services);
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
      expect(fake.calls).toEqual([]);
    }),
);

it.effect(
  "retries an uncertain issuance that left no key and distinguishes ambiguous metadata and unexpectedly granted permissions",
  () =>
    Effect.gen(function* () {
      for (const scenario of [
        "lost response",
        "absent metadata",
        "ambiguous metadata",
        "wrong permissions",
      ] as const) {
        const { fake, hosting } = hosted();
        const newDeployKeyProps = {
          ...deployKeyProps,
          deployment: { name: hosting.name },
        };
        let issues = 0;
        let issued = "";
        let minted: ReadonlyArray<number> = [];
        const revoked: Array<string> = [];
        fake.on("createDeployKey", (proceed, name, request) => {
          issues++;
          const respond = (): Effect.Effect<
            { readonly deployKey: Redacted.Redacted<string> },
            ConvexFake.Failure
          > => {
            switch (scenario) {
              case "lost response":
                return issues === 1
                  ? Effect.fail(ConvexFake.transportError())
                  : proceed;
              case "absent metadata":
                return Effect.succeed({ deployKey: Redacted.make(material) });
              case "ambiguous metadata":
                return proceed.pipe(
                  Effect.tap(() =>
                    Effect.sync(() => fake.issueKey(name, request.name)),
                  ),
                );
              case "wrong permissions":
                return Effect.sync(() =>
                  fake.issueKey(name, request.name, ["deployment:env:view"]),
                );
            }
          };
          return respond().pipe(
            Effect.tap(({ deployKey }) =>
              Effect.sync(() => {
                issued = Redacted.value(deployKey);
                minted = Array.map(
                  fake.keys(name),
                  (issuedKey) => issuedKey.id,
                );
              }),
            ),
          );
        });
        fake.on(
          "deleteDeployKey",
          (proceed, _deploymentName, keyNameOrSecret) =>
            Effect.sync(() => revoked.push(keyNameOrSecret)).pipe(
              Effect.andThen(proceed),
            ),
        );
        const resourceState: ResourceState = {
          ...resourceIdentity,
          logicalId: resourceIdentity.id,
          status: "creating",
          resourceType: Key.DeployKey.Type,
          namespace: undefined,
          downstream: [],
          bindings: [],
          providerVersion: 0,
          props: newDeployKeyProps,
        };
        const services = yield* Layer.build(
          Layer.mergeAll(
            Layer.succeed(Stack, {
              name: "fixture",
              stage: "test",
              resources: {},
              actions: {},
              bindings: {},
            }),
            inMemoryState({ fixture: { test: { Key: resourceState } } }),
            fake.layer,
          ),
        );
        const provider = yield* Effect.provide(Key.provider, services);
        const issue = provider
          .reconcile({
            ...resourceIdentity,
            news: newDeployKeyProps,
            olds: undefined,
            output: undefined,
            session: noopSession,
            bindings: [],
          })
          .pipe(Effect.provide(services));
        const first = yield* Effect.flip(issue);
        if (scenario === "lost response") {
          expect(first).toMatchObject({
            _tag: "TransportError",
            operation: "createDeployKey",
          });
          const uncertain = Key.markKeyIssuing(newDeployKeyProps);
          const recover = provider.read({
            ...resourceIdentity,
            olds: { ...newDeployKeyProps, ...uncertain },
            output: undefined,
          });
          const absent = yield* recover;
          expect(absent).toBeUndefined();
          const retry = yield* issue;
          expect(retry).toMatchObject({ name: deployKeyProps.name });
          expect(minted).toEqual([retry.keyId]);
          const uncertainKey = yield* Effect.flip(recover);
          expectedRecovery(
            uncertainKey,
            { deploymentName: hosting.name, secret: issued },
            "issuance uncertain",
            [retry.keyId],
            "Check the deployment's keys",
          );
          expect(revoked).toEqual([]);
        } else {
          const recovery = { deploymentName: hosting.name, secret: issued };
          if (scenario === "wrong permissions") {
            expectedRecovery(
              first,
              recovery,
              "issued permissions differ",
              minted,
              "Verify the requested actions",
            );
          } else {
            expectedRecovery(
              first,
              recovery,
              "unverifiable issuance metadata",
              minted,
              "Check for matching key names",
            );
          }
          expect(minted).toHaveLength(
            {
              "absent metadata": 0,
              "ambiguous metadata": 2,
              "wrong permissions": 1,
            }[scenario],
          );
          expect(revoked).toEqual([issued]);
        }
        expect(issues).toBe(scenario === "lost response" ? 2 : 1);
      }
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
          reason: "key not found",
        },
        wire: {
          _tag: "DeployKeyRecoveryRequired",
          deploymentName: "happy-otter-123",
          keyName: "ci",
          keyIds: [7],
          reason: "key not found",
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

const lifecycle = { ...resourceIdentity, session: noopSession, bindings: [] };

const resourceState = {
  ...resourceIdentity,
  logicalId: resourceIdentity.id,
  resourceType: Key.DeployKey.Type,
  namespace: undefined,
  downstream: [],
  bindings: [],
  providerVersion: 0,
};

const engine = (fake: ConvexFake.ConvexFake, current: ResourceState) =>
  Layer.build(
    Layer.mergeAll(
      Layer.succeed(Stack, {
        name: "fixture",
        stage: "test",
        resources: {},
        actions: {},
        bindings: {},
      }),
      inMemoryState({ fixture: { test: { [resourceIdentity.fqn]: current } } }),
      fake.layer,
    ),
  );

const issuedKeyOps = (fake: ConvexFake.ConvexFake) =>
  Array.filter(
    fake.calls,
    (calledOperation) =>
      calledOperation === "createDeployKey" ||
      calledOperation === "deleteDeployKey",
  );

it.effect(
  "revokes only the key it just issued when the key list fails afterward, then issues one on retry",
  () =>
    Effect.gen(function* () {
      const { fake, hosting } = hosted();
      const unrelated = fake.issueKey(hosting.name, "unrelated");
      const newDeployKeyProps = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      let lists = 0;
      fake.on("listDeployKeys", (proceed) =>
        ++lists === 2 ? Effect.fail(ConvexFake.transportError()) : proceed,
      );
      const services = yield* engine(fake, {
        ...resourceState,
        status: "creating",
        props: newDeployKeyProps,
      });
      const provider = yield* Effect.provide(Key.provider, services);
      const issue = provider
        .reconcile({
          ...lifecycle,
          news: newDeployKeyProps,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(services));
      const failure = yield* Effect.flip(issue);
      expect(failure).toMatchObject({
        _tag: "TransportError",
        operation: "listDeployKeys",
      });
      expect(fake.keys(hosting.name)).toEqual([unrelated.metadata]);
      const attributes = yield* issue;
      expect(fake.keys(hosting.name)).toEqual([
        unrelated.metadata,
        expect.objectContaining({ id: attributes.keyId, name: "writer" }),
      ]);
      expect(issuedKeyOps(fake)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
        "createDeployKey",
      ]);
    }),
);

it.effect(
  "keeps an issued key and its one-time secret under Convex's uniquified name without reissuing",
  () =>
    Effect.gen(function* () {
      const { fake, project, hosting } = hosted();
      const neighbor = fake.addDeployment(project.id, { reference: "other" });
      fake.issueKey(neighbor.name, "writer");
      const newDeployKeyProps = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      const services = yield* engine(fake, {
        ...resourceState,
        status: "creating",
        props: newDeployKeyProps,
      });
      const provider = yield* Effect.provide(Key.provider, services);
      const attributes = yield* provider
        .reconcile({
          ...lifecycle,
          news: newDeployKeyProps,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(services));
      expect(attributes.name).not.toBe("writer");
      expect(Key.isIssuedKeyName("writer", attributes.name)).toBe(true);
      expect(fake.keys(hosting.name)).toEqual([
        expect.objectContaining({
          id: attributes.keyId,
          name: attributes.name,
        }),
      ]);
      const planned = yield* provider.diff({
        ...resourceIdentity,
        news: newDeployKeyProps,
        olds: newDeployKeyProps,
        output: attributes,
        oldBindings: [],
        newBindings: [],
      });
      expect(planned).toBeUndefined();
      const reconciled = yield* provider
        .reconcile({
          ...lifecycle,
          news: newDeployKeyProps,
          olds: newDeployKeyProps,
          output: attributes,
        })
        .pipe(Effect.provide(services));
      const observed = yield* provider.read({
        ...resourceIdentity,
        olds: newDeployKeyProps,
        output: attributes,
      });
      assert(observed !== undefined);
      for (const kept of [reconciled, observed]) {
        expect(kept).toMatchObject({
          keyId: attributes.keyId,
          name: attributes.name,
        });
        expect(Redacted.isRedacted(kept.deployKey)).toBe(true);
        expect(Redacted.value(kept.deployKey)).toBe(
          Redacted.value(attributes.deployKey),
        );
      }
      expect(issuedKeyOps(fake)).toEqual(["createDeployKey"]);
    }),
);

it.effect(
  "refuses to claim an issued key again once its saved state is lost, whether named or generated",
  () =>
    Effect.gen(function* () {
      for (const name of ["writer", undefined]) {
        const { fake, hosting } = hosted();
        const newDeployKeyProps: Key.DeployKeyProps =
          name === undefined
            ? { deployment: { name: hosting.name } }
            : { deployment: { name: hosting.name }, name };
        const services = yield* engine(fake, {
          ...resourceState,
          status: "creating",
          props: newDeployKeyProps,
        });
        const provider = yield* Effect.provide(Key.provider, services);
        const issue = provider
          .reconcile({
            ...lifecycle,
            news: newDeployKeyProps,
            olds: undefined,
            output: undefined,
          })
          .pipe(Effect.provide(services));
        const issued = yield* issue;
        const unrecorded = yield* Effect.flip(
          provider.read({
            ...resourceIdentity,
            olds: newDeployKeyProps,
            output: undefined,
          }),
        );
        const reissued = yield* Effect.flip(issue);
        for (const error of [unrecorded, reissued]) {
          expect(error).toMatchObject({
            _tag: "DeployKeyRecoveryRequired",
            reason: "key name already exists",
            keyName: issued.name,
            keyIds: [issued.keyId],
          });
        }
        expect(issuedKeyOps(fake)).toEqual(["createDeployKey"]);
      }
    }),
);

it.effect(
  "ignores similar key labels and refuses, without rotating, every key that already uses the requested name",
  () =>
    Effect.gen(function* () {
      const { fake, hosting } = hosted();
      const newDeployKeyProps = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      for (const similar of ["writer-extra", "writer-extra", "writer (copy)"]) {
        fake.issueKey(hosting.name, similar);
      }
      const services = yield* engine(fake, {
        ...resourceState,
        status: "creating",
        props: newDeployKeyProps,
      });
      const provider = yield* Effect.provide(Key.provider, services);
      const read = provider.read({
        ...resourceIdentity,
        olds: newDeployKeyProps,
        output: undefined,
      });
      const unclaimed = yield* read;
      expect(unclaimed).toBeUndefined();
      const taken = [
        fake.issueKey(hosting.name, "writer").metadata.id,
        fake.issueKey(hosting.name, "writer").metadata.id,
      ];
      const observed = yield* Effect.flip(read);
      const issued = yield* provider
        .reconcile({
          ...lifecycle,
          news: newDeployKeyProps,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(services), Effect.flip);
      for (const error of [observed, issued]) {
        expect(error).toMatchObject({
          _tag: "DeployKeyRecoveryRequired",
          reason: "key name already exists",
          keyIds: taken,
        });
      }
      expect(issuedKeyOps(fake)).toEqual([]);
    }),
);

it.effect(
  "refuses a renamed, retargeted, or re-permissioned key and revokes only its own key on destroy",
  () =>
    Effect.gen(function* () {
      const { fake, project, hosting } = hosted();
      const otherDeployment = fake.addDeployment(project.id, {
        reference: "other",
      });
      const oldDeployKeyProps = {
        deployment: { name: hosting.name },
        name: "writer",
        allowedActions: ["deployment:deploy"],
      } satisfies Key.DeployKeyProps;
      const services = yield* engine(fake, {
        ...resourceState,
        status: "creating",
        props: oldDeployKeyProps,
      });
      const provider = yield* Effect.provide(Key.provider, services);
      const attributes = yield* provider
        .reconcile({
          ...lifecycle,
          news: oldDeployKeyProps,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(services));
      for (const [field, newDeployKeyProps] of [
        ["name", { ...oldDeployKeyProps, name: "renamed" }],
        [
          "deployment",
          { ...oldDeployKeyProps, deployment: { name: otherDeployment.name } },
        ],
        [
          "allowedActions",
          { ...oldDeployKeyProps, allowedActions: ["deployment:env:view"] },
        ],
      ] as const) {
        const refused = yield* provider
          .reconcile({
            ...lifecycle,
            news: newDeployKeyProps,
            olds: oldDeployKeyProps,
            output: attributes,
          })
          .pipe(Effect.provide(services), Effect.flip);
        expect(refused).toMatchObject({
          _tag: "DeployKeyChangeRequiresNewResource",
          field,
          keyId: attributes.keyId,
        });
      }
      const neighbor = fake.issueKey(hosting.name, "neighbor");
      const deleting = yield* engine(fake, {
        ...resourceState,
        status: "deleting",
        attr: attributes,
      });
      const destroy = provider
        .delete({ ...lifecycle, olds: oldDeployKeyProps, output: attributes })
        .pipe(Effect.provide(deleting));
      yield* destroy;
      yield* destroy;
      expect(fake.keys(hosting.name)).toEqual([neighbor.metadata]);
      expect(issuedKeyOps(fake)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
      ]);
    }),
);

it.effect(
  "refuses to revoke a key whose saved secret was lost and never sends the placeholder to Convex",
  () =>
    Effect.gen(function* () {
      const { fake, hosting } = hosted();
      const newDeployKeyProps = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      const services = yield* engine(fake, {
        ...resourceState,
        status: "creating",
        props: newDeployKeyProps,
      });
      const provider = yield* Effect.provide(Key.provider, services);
      const attributes = yield* provider
        .reconcile({
          ...lifecycle,
          news: newDeployKeyProps,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(services));
      const placeholder = "<redacted>";
      const lost = { ...attributes };
      Reflect.set(lost, "deployKey", placeholder);
      const lookalike = fake.issueKey(hosting.name, placeholder);
      const deleting = yield* engine(fake, {
        ...resourceState,
        status: "deleting",
        attr: lost,
      });
      const destroy = provider
        .delete({ ...lifecycle, olds: newDeployKeyProps, output: lost })
        .pipe(Effect.provide(deleting));
      const refused = yield* Effect.flip(destroy);
      expect(refused).toMatchObject({
        _tag: "DeployKeyRecoveryRequired",
        reason: "missing saved secret",
        keyIds: [attributes.keyId],
      });
      expect(issuedKeyOps(fake)).toEqual(["createDeployKey"]);
      yield* fake.client.managementClient.deleteDeployKey(hosting.name, {
        id: attributes.deployKey,
      });
      yield* destroy;
      expect(fake.keys(hosting.name)).toEqual([lookalike.metadata]);
    }),
);
