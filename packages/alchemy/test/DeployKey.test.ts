import * as Client from "@confect/alchemy/ConvexClient";
import * as Key from "@confect/alchemy/DeployKey";
import * as KeyModule from "../src/DeployKey";
import * as Journal from "../src/internal/Journal";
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
import * as DeploymentId from "@confect/platform/DeploymentId";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ProjectId from "@confect/platform/ProjectId";

const deploymentName = DeploymentName.DeploymentName.make("test-37");
const props = {
  deployment: { name: deploymentName },
  name: "writer",
  allowedActions: ["deployment:deploy"],
} satisfies Key.DeployKeyProps;
const projectId = ProjectId.ProjectId.make(12);
const deployment: Client.Deployment = {
  kind: "cloud",
  id: DeploymentId.DeploymentId.make(21),
  name: deploymentName,
  deploymentUrl: "https://test-37.convex.cloud",
  reference: DeploymentReference.DeploymentReference.make("notes"),
  region: "aws-us-east-1",
  deploymentType: "prod",
  class: "s16",
  projectId,
  createTime: 1,
  isDefault: false,
};
const input = { id: "Key", fqn: "Key", instanceId: "first" };
const material = "private-test-deploy-key";
const metadata = {
  name: props.name,
  id: AccessTokenId.AccessTokenId.make(41),
  creationTime: 1,
  allowedActions: props.allowedActions,
};
const output = {
  deploymentName,
  projectId,
  name: props.name,
  keyId: metadata.id,
  deployKey: Redacted.make(material),
  allowedActions: props.allowedActions,
} satisfies Key.DeployKeyAttributes;
const expectedRecovery = (
  error: unknown,
  reason: Key.DeployKeyRecoveryRequired["reason"],
  keyIds: ReadonlyArray<number>,
  advice: string,
) => {
  assert.instanceOf(error, Key.DeployKeyRecoveryRequired);
  expect(error).toMatchObject({
    _tag: "DeployKeyRecoveryRequired",
    deploymentName,
    keyName: props.name,
    keyIds,
    reason,
  });
  expect(error.message).toContain(advice);
  expect(Cause.pretty(Cause.fail(error))).not.toContain(material);
};

it.effect(
  "distinguishes a missing saved secret, a missing remote key, and an existing unowned name",
  () =>
    Effect.gen(function* () {
      let remote: Array<Client.DeployKey> = [metadata];
      const ctx = yield* Layer.build(
        Layer.mock(Client.ConvexClient)({
          listDeployKeys: () => Effect.succeed(remote),
        }),
      );
      const provider = yield* Effect.provide(Key.provider, ctx);
      const missing = Redacted.make(material);
      Redacted.wipeUnsafe(missing);
      const read = (attributes: Key.DeployKeyAttributes | undefined) =>
        provider
          .read({ ...input, olds: props, output: attributes })
          .pipe(Effect.flip);
      const saved = yield* read({ ...output, deployKey: missing });
      expectedRecovery(
        saved,
        "missing saved secret",
        [41],
        "Restore its protected state",
      );
      const collision = yield* read(undefined);
      expectedRecovery(
        collision,
        "key name already exists",
        [41],
        "choose a different name",
      );
      remote = [];
      const notFound = yield* read(output);
      expectedRecovery(
        notFound,
        "key not found",
        [41],
        "Verify the deployment and key ID",
      );
    }),
);

it.effect(
  "requires a new resource for a requested change to an already tracked key's permissions",
  () =>
    Effect.gen(function* () {
      const ctx = yield* Layer.build(Layer.mock(Client.ConvexClient)({}));
      const provider = yield* Effect.provide(Key.provider, ctx);
      const error = yield* provider
        .diff({
          ...input,
          news: { ...props, allowedActions: ["deployment:env:write"] },
          olds: props,
          output,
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
  "retries an uncertain issuance that left no key and distinguishes ambiguous metadata and unexpectedly granted permissions",
  () =>
    Effect.gen(function* () {
      for (const scenario of [
        "lost response",
        "absent metadata",
        "ambiguous metadata",
        "wrong permissions",
      ] as const) {
        let issues = 0;
        const revoked: Array<string | Redacted.Redacted<string>> = [];
        const issued = Redacted.make(material);
        const remote: Array<Client.DeployKey> = [];
        const row: ResourceState = {
          ...input,
          logicalId: input.id,
          status: "creating",
          resourceType: Key.DeployKey.Type,
          namespace: undefined,
          downstream: [],
          bindings: [],
          providerVersion: 0,
          props,
        };
        const ctx = yield* Layer.build(
          Layer.mergeAll(
            Layer.succeed(Stack, {
              name: "fixture",
              stage: "test",
              resources: {},
              actions: {},
              bindings: {},
            }),
            inMemoryState({ fixture: { test: { Key: row } } }),
            Layer.mock(Client.ConvexClient)({
              listDeployKeys: () => Effect.succeed([...remote]),
              getDeployment: () => Effect.succeed(deployment),
              createDeployKey: () =>
                Effect.gen(function* () {
                  issues++;
                  if (scenario === "lost response") {
                    if (issues === 1) {
                      return yield* Client.ConvexApiError.make({
                        operation: "createDeployKey",
                        code: "TransportError",
                      });
                    }
                    remote.push(metadata);
                  }
                  if (scenario === "ambiguous metadata") {
                    remote.push(metadata, {
                      ...metadata,
                      id: AccessTokenId.AccessTokenId.make(42),
                      name: "writer (0b7e2f4c-5d1a-4c3e-9f80-2a6b1c9d7e35)",
                    });
                  }
                  if (scenario === "wrong permissions") {
                    remote.push({
                      ...metadata,
                      allowedActions: ["deployment:env:view"],
                    });
                  }
                  return { deployKey: issued };
                }),
              deleteDeployKey: (_name, id) =>
                Effect.sync(() => {
                  revoked.push(id);
                }),
            }),
          ),
        );
        const provider = yield* Effect.provide(Key.provider, ctx);
        const issue = provider
          .reconcile({
            ...input,
            news: props,
            olds: undefined,
            output: undefined,
            session: noopSession,
            bindings: [],
          })
          .pipe(Effect.provide(ctx));
        const first = yield* Effect.flip(issue);
        if (scenario === "lost response") {
          expect(first).toMatchObject({
            _tag: "ConvexApiError",
            code: "TransportError",
          });
          const uncertain = Journal.issuing(props);
          const recover = provider.read({
            ...input,
            olds: { ...props, ...uncertain },
            output: undefined,
          });
          const absent = yield* recover;
          expect(absent).toBeUndefined();
          const retry = yield* issue;
          expect(retry).toMatchObject({ keyId: 41, name: props.name });
          const uncertainKey = yield* Effect.flip(recover);
          expectedRecovery(
            uncertainKey,
            "issuance uncertain",
            [41],
            "Check the deployment's keys",
          );
          expect(revoked).toEqual([]);
        } else {
          if (scenario === "wrong permissions") {
            expectedRecovery(
              first,
              "issued permissions differ",
              [41],
              "Verify the requested actions",
            );
          } else {
            expectedRecovery(
              first,
              "unverifiable issuance metadata",
              scenario === "absent metadata" ? [] : [41, 42],
              "Check for matching key names",
            );
          }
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
  expect(Key.keyLabel("writer", "writer")).toBe(true);
  expect(Key.keyLabel("writer", `writer${suffix}`)).toBe(true);
  expect(Key.keyLabel("writer", "writer (copy)")).toBe(false);
  expect(Key.keyLabel("writer", `writer-ci${suffix}`)).toBe(false);
  expect(Key.keyLabel("writer", `writer${String.toUpperCase(suffix)}`)).toBe(
    false,
  );
});

it("refuses an empty action list or a malformed deployment name before calling Convex", () => {
  const none: ReadonlyArray<Key.DeployKeyAction> = [];
  const empty = Key.targetOf({
    deployment: { name: "test-37" },
    allowedActions: none as NonNullable<Key.DeployKeyProps["allowedActions"]>,
  });
  expect(empty).toMatchObject({ failure: { _tag: "EmptyAllowedActions" } });
  expect(Key.targetOf({ deployment: { name: "Not A Name" } })).toMatchObject({
    failure: { _tag: "InvalidTarget", field: "deploymentName" },
  });
});

const hosted = () => {
  const fake = ConvexFake.make();
  const project = fake.addProject("Notes");
  const hosting = fake.addDeployment(project.id, { reference: "notes" });
  return { fake, project, hosting };
};

const lifecycle = { ...input, session: noopSession, bindings: [] };

const row = {
  ...input,
  logicalId: input.id,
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
      inMemoryState({ fixture: { test: { [input.fqn]: current } } }),
      fake.layer,
    ),
  );

const issuedKeyOps = (fake: ConvexFake.ConvexFake) =>
  Array.filter(
    fake.calls,
    (op) => op === "createDeployKey" || op === "deleteDeployKey",
  );

it.effect(
  "revokes only the key it just issued when the key list fails afterward, then issues one on retry",
  () =>
    Effect.gen(function* () {
      const { fake, hosting } = hosted();
      const unrelated = fake.issueKey(hosting.name, "unrelated");
      const news = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      let lists = 0;
      fake.on("listDeployKeys", (proceed) =>
        ++lists === 2
          ? Effect.fail(
              Client.ConvexApiError.make({
                operation: "listDeployKeys",
                code: "TransportError",
              }),
            )
          : proceed,
      );
      const ctx = yield* engine(fake, {
        ...row,
        status: "creating",
        props: news,
      });
      const provider = yield* Effect.provide(Key.provider, ctx);
      const issue = provider
        .reconcile({ ...lifecycle, news, olds: undefined, output: undefined })
        .pipe(Effect.provide(ctx));
      const failure = yield* Effect.flip(issue);
      expect(failure).toMatchObject({
        _tag: "ConvexApiError",
        code: "TransportError",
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
      const news = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      const ctx = yield* engine(fake, {
        ...row,
        status: "creating",
        props: news,
      });
      const provider = yield* Effect.provide(Key.provider, ctx);
      const attributes = yield* provider
        .reconcile({ ...lifecycle, news, olds: undefined, output: undefined })
        .pipe(Effect.provide(ctx));
      expect(attributes.name).not.toBe("writer");
      expect(Key.keyLabel("writer", attributes.name)).toBe(true);
      expect(fake.keys(hosting.name)).toEqual([
        expect.objectContaining({
          id: attributes.keyId,
          name: attributes.name,
        }),
      ]);
      const planned = yield* provider.diff({
        ...input,
        news,
        olds: news,
        output: attributes,
        oldBindings: [],
        newBindings: [],
      });
      expect(planned).toBeUndefined();
      const reconciled = yield* provider
        .reconcile({ ...lifecycle, news, olds: news, output: attributes })
        .pipe(Effect.provide(ctx));
      const observed = yield* provider.read({
        ...input,
        olds: news,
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
        const news: Key.DeployKeyProps =
          name === undefined
            ? { deployment: { name: hosting.name } }
            : { deployment: { name: hosting.name }, name };
        const ctx = yield* engine(fake, {
          ...row,
          status: "creating",
          props: news,
        });
        const provider = yield* Effect.provide(Key.provider, ctx);
        const issue = provider
          .reconcile({ ...lifecycle, news, olds: undefined, output: undefined })
          .pipe(Effect.provide(ctx));
        const issued = yield* issue;
        const unrecorded = yield* Effect.flip(
          provider.read({ ...input, olds: news, output: undefined }),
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
      const news = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      for (const similar of ["writer-extra", "writer-extra", "writer (copy)"]) {
        fake.issueKey(hosting.name, similar);
      }
      const ctx = yield* engine(fake, {
        ...row,
        status: "creating",
        props: news,
      });
      const provider = yield* Effect.provide(Key.provider, ctx);
      const read = provider.read({ ...input, olds: news, output: undefined });
      const unclaimed = yield* read;
      expect(unclaimed).toBeUndefined();
      const taken = [
        fake.issueKey(hosting.name, "writer").metadata.id,
        fake.issueKey(hosting.name, "writer").metadata.id,
      ];
      const observed = yield* Effect.flip(read);
      const issued = yield* provider
        .reconcile({ ...lifecycle, news, olds: undefined, output: undefined })
        .pipe(Effect.provide(ctx), Effect.flip);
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
      const other = fake.addDeployment(project.id, { reference: "other" });
      const olds = {
        deployment: { name: hosting.name },
        name: "writer",
        allowedActions: ["deployment:deploy"],
      } satisfies Key.DeployKeyProps;
      const ctx = yield* engine(fake, {
        ...row,
        status: "creating",
        props: olds,
      });
      const provider = yield* Effect.provide(Key.provider, ctx);
      const attributes = yield* provider
        .reconcile({
          ...lifecycle,
          news: olds,
          olds: undefined,
          output: undefined,
        })
        .pipe(Effect.provide(ctx));
      for (const [field, news] of [
        ["name", { ...olds, name: "renamed" }],
        ["deployment", { ...olds, deployment: { name: other.name } }],
        [
          "allowedActions",
          { ...olds, allowedActions: ["deployment:env:view"] },
        ],
      ] as const) {
        const refused = yield* provider
          .reconcile({ ...lifecycle, news, olds, output: attributes })
          .pipe(Effect.provide(ctx), Effect.flip);
        expect(refused).toMatchObject({
          _tag: "DeployKeyChangeRequiresNewResource",
          field,
          keyId: attributes.keyId,
        });
      }
      const neighbor = fake.issueKey(hosting.name, "neighbor");
      const deleting = yield* engine(fake, {
        ...row,
        status: "deleting",
        attr: attributes,
      });
      const destroy = provider
        .delete({ ...lifecycle, olds, output: attributes })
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
      const news = {
        deployment: { name: hosting.name },
        name: "writer",
      } satisfies Key.DeployKeyProps;
      const ctx = yield* engine(fake, {
        ...row,
        status: "creating",
        props: news,
      });
      const provider = yield* Effect.provide(Key.provider, ctx);
      const attributes = yield* provider
        .reconcile({ ...lifecycle, news, olds: undefined, output: undefined })
        .pipe(Effect.provide(ctx));
      const placeholder = "<redacted>";
      const lost = { ...attributes };
      Reflect.set(lost, "deployKey", placeholder);
      const lookalike = fake.issueKey(hosting.name, placeholder);
      const deleting = yield* engine(fake, {
        ...row,
        status: "deleting",
        attr: lost,
      });
      const destroy = provider
        .delete({ ...lifecycle, olds: news, output: lost })
        .pipe(Effect.provide(deleting));
      const refused = yield* Effect.flip(destroy);
      expect(refused).toMatchObject({
        _tag: "DeployKeyRecoveryRequired",
        reason: "missing saved secret",
        keyIds: [attributes.keyId],
      });
      expect(issuedKeyOps(fake)).toEqual(["createDeployKey"]);
      yield* fake.client.deleteDeployKey(hosting.name, attributes.deployKey);
      yield* destroy;
      expect(fake.keys(hosting.name)).toEqual([lookalike.metadata]);
    }),
);
