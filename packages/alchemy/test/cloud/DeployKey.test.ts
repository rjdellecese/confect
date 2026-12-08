import * as Convex from "@confect/alchemy/Convex";
import * as DeployKey from "@confect/alchemy/DeployKey";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import { assert, expect } from "@effect/vitest";
import { Unowned } from "alchemy/AdoptPolicy";
import * as Provider from "alchemy/Provider";
import { createPhysicalName } from "alchemy/PhysicalName";
import { noopSession } from "alchemy/Report";
import { ResourceContext } from "alchemy/ResourceContext";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Network from "../fixtures/Network.js";
import * as Cloud from "./Cloud.js";
import * as OutOfBand from "./OutOfBand.js";

const { test, sandbox } = Cloud.make();

const resourceIdentity = {
  id: "Key",
  fqn: "Key",
  instanceId: "0123456789abcdef0123456789abcdef",
};

const lifecycle = { ...resourceIdentity, session: noopSession, bindings: [] };

/**
 * The context that names a generated key after the resource's logical ID and
 * instance ID, as the engine provides it around each lifecycle call.
 */
const keyResourceContext = {
  logicalId: resourceIdentity.id,
  fqn: resourceIdentity.fqn,
  instanceId: resourceIdentity.instanceId,
  type: Convex.DeployKey.Type,
};

/**
 * A key name that no other key in the team uses yet. Convex suffixes a
 * requested name with ` (<uuid>)` while another key in the team has it, even a
 * key of a deleted deployment or project.
 */
const uniqueKeyName = (label: string) => `${label}-${OutOfBand.randomId(8)}`;

const keyMutations = (calls: ReadonlyArray<Network.Operation>) =>
  Array.filter(
    calls,
    (operation) =>
      operation === "createDeployKey" || operation === "deleteDeployKey",
  );

const sortKeyIds = (keyIds: ReadonlyArray<number>) =>
  Array.sort(keyIds, Order.Number);

const IssuedDeployKey = Schema.Struct({ deployKey: Schema.String });

const DeleteDeployKeyBody = Schema.fromJsonString(
  Schema.Struct({ id: Schema.String }),
);

/**
 * Reads the key name or secret that a `deleteDeployKey` request names.
 */
const readRevokedKeyId = (request: HttpClientRequest.HttpClientRequest) =>
  Schema.decodeUnknownEffect(DeleteDeployKeyBody)(
    request.body._tag === "Uint8Array"
      ? new TextDecoder().decode(request.body.body)
      : undefined,
  ).pipe(Effect.map((deleteDeployKeyBody) => deleteDeployKeyBody.id));

/**
 * Checks a `DeployKeyRecoveryRequired` without letting a failed assertion print
 * the issued secret.
 */
const expectRecoveryRequired = (
  error: unknown,
  expected: {
    readonly deploymentName: string;
    readonly keyName: string;
    readonly keyIds: ReadonlyArray<number>;
    readonly reason: DeployKey.DeployKeyRecoveryRequired["reason"];
    readonly advice: string;
    readonly issuedSecret: Redacted.Redacted<string>;
  },
) => {
  assert(DeployKey.DeployKeyRecoveryRequired.is(error));
  expect(error).toMatchObject({
    _tag: "DeployKeyRecoveryRequired",
    deploymentName: expected.deploymentName,
    keyName: expected.keyName,
    reason: expected.reason,
  });
  expect(sortKeyIds(error.keyIds)).toEqual(sortKeyIds(expected.keyIds));
  expect(error.message).toContain(expected.advice);
  const printedError = error.pipe(Cause.fail, Cause.pretty);
  expect(
    String.includes(Redacted.value(expected.issuedSecret))(printedError),
  ).toBe(false);
};

/**
 * The key provider, and a project with a development deployment referenced as
 * `hosting`, created outside the stack.
 */
const makeProvider = (cloudSandbox: Cloud.Sandbox) =>
  Effect.gen(function* () {
    const provider = yield* Provider.findProvider(Convex.DeployKey);
    const projectId = yield* OutOfBand.createProject(cloudSandbox, "keys");
    const createDeployment = (reference: string) =>
      cloudSandbox.managementClient.createDeployment(projectId, {
        type: "dev",
        reference,
      });
    const hostingDeployment = yield* createDeployment("hosting");
    const listKeyIds = (deploymentName: DeploymentName.DeploymentName) =>
      cloudSandbox.managementClient
        .listDeployKeys(deploymentName)
        .pipe(
          Effect.map((deploymentKeys) =>
            sortKeyIds(
              Array.map(deploymentKeys, (deploymentKey) => deploymentKey.id),
            ),
          ),
        );
    return {
      provider,
      read: Cloud.readThrough(provider),
      projectId,
      hostingDeployment,
      createDeployment,
      listKeyIds,
    };
  });

test.provider(
  "reads a saved key by ID even without its secret, an unsaved key with its name as unowned, and a revoked key as absent",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { read, projectId, hostingDeployment } =
        yield* makeProvider(cloudSandbox);
      const keyName = uniqueKeyName("writer");
      const deployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: keyName,
        allowedActions: ["deployment:deploy"],
      } satisfies DeployKey.DeployKeyProps;
      const { deployKey } =
        yield* cloudSandbox.managementClient.createDeployKey(
          hostingDeployment.name,
          { name: keyName, allowedActions: ["deployment:deploy"] },
        );
      const [issuedKey] = yield* cloudSandbox.managementClient.listDeployKeys(
        hostingDeployment.name,
      );
      assert(issuedKey !== undefined);
      const trackedAttributes = {
        deploymentName: hostingDeployment.name,
        projectId,
        name: issuedKey.name,
        keyId: issuedKey.id,
        deployKey,
        allowedActions: issuedKey.allowedActions,
      } satisfies DeployKey.DeployKeyAttributes;
      const missingSecret = deployKey.pipe(Redacted.value, Redacted.make);
      Redacted.wipeUnsafe(missingSecret);
      const readKey = (
        savedAttributes: DeployKey.DeployKeyAttributes | undefined,
      ) =>
        read({
          ...resourceIdentity,
          olds: deployKeyProps,
          output: savedAttributes,
        });
      const withoutSecret = yield* readKey({
        ...trackedAttributes,
        deployKey: missingSecret,
      });
      expect(withoutSecret).toMatchObject({ keyId: issuedKey.id });
      const unsaved = yield* readKey(undefined);
      expect(Unowned.is(unsaved)).toBe(true);
      expect(unsaved).toMatchObject({
        keyId: issuedKey.id,
        name: keyName,
        projectId,
      });
      yield* cloudSandbox.managementClient.deleteDeployKey(
        hostingDeployment.name,
        { id: deployKey },
      );
      const revoked = yield* readKey(trackedAttributes);
      expect(revoked).toBeUndefined();
      const revokedWithoutSecret = yield* readKey({
        ...trackedAttributes,
        deployKey: missingSecret,
      });
      expect(revokedWithoutSecret).toBeUndefined();
      const revokedUnsaved = yield* readKey(undefined);
      expect(revokedUnsaved).toBeUndefined();
      expect(cloudSandbox.network.calls).toEqual([
        "listDeployKeys",
        "listDeployKeys",
        "getDeployment",
        "listDeployKeys",
        "listDeployKeys",
        "listDeployKeys",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "reads a key whose create response was lost as unowned, and rotates it when it is adopted",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, read, hostingDeployment, listKeyIds } =
        yield* makeProvider(cloudSandbox);
      const keyName = uniqueKeyName("writer");
      const deployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: keyName,
        allowedActions: ["deployment:deploy"],
      } satisfies DeployKey.DeployKeyProps;
      cloudSandbox.network.on("createDeployKey", Network.loseResponse);
      const lostResponse = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: undefined,
        output: undefined,
      }).pipe(Effect.flip);
      expect(lostResponse).toMatchObject({
        _tag: "TransportError",
        operation: "createDeployKey",
      });
      cloudSandbox.network.on("createDeployKey", undefined);
      const unreceivedKeyIds = yield* listKeyIds(hostingDeployment.name);
      expect(unreceivedKeyIds).toHaveLength(1);
      const recovered = yield* read({
        ...resourceIdentity,
        olds: deployKeyProps,
        output: undefined,
      });
      assert(recovered !== undefined);
      expect(Unowned.is(recovered)).toBe(true);
      expect(recovered.keyId).toBe(unreceivedKeyIds[0]);
      const rotated = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: deployKeyProps,
        output: recovered,
      });
      expect(unreceivedKeyIds).not.toContain(rotated.keyId);
      expect(rotated.name).toBe(keyName);
      expect(Redacted.value(rotated.deployKey)).not.toBe("");
      const keyIdsAfterAdoption = yield* listKeyIds(hostingDeployment.name);
      expect(keyIdsAfterAdoption).toEqual([rotated.keyId]);
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
        "createDeployKey",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const scenario of [
  "absent metadata",
  "ambiguous metadata",
  "wrong permissions",
] as const) {
  test.provider(
    `revokes a newly issued key that it cannot verify: ${scenario}`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const { provider, hostingDeployment, listKeyIds } =
          yield* makeProvider(cloudSandbox);
        const deploymentName = hostingDeployment.name;
        const keyName = uniqueKeyName("writer");
        let issuedSecret = Redacted.make("");
        let keyIdsAtIssuance: ReadonlyArray<number> = [];
        const revokedKeyIds: Array<string> = [];
        const recordIssuance = (deployKey: Redacted.Redacted<string>) =>
          Effect.gen(function* () {
            issuedSecret = deployKey;
            keyIdsAtIssuance = yield* listKeyIds(deploymentName);
          });
        const issueThen =
          (
            afterIssue: (
              deployKey: Redacted.Redacted<string>,
            ) => Effect.Effect<void, unknown>,
          ): Network.Handler =>
          (forward) =>
            forward.pipe(
              Effect.tap((issuedResponse) =>
                issuedResponse.json.pipe(
                  Effect.flatMap(Schema.decodeUnknownEffect(IssuedDeployKey)),
                  Effect.map(({ deployKey }) => Redacted.make(deployKey)),
                  Effect.tap(afterIssue),
                  Effect.flatMap(recordIssuance),
                  Effect.orDie,
                ),
              ),
            );
        const handlers: Record<typeof scenario, Network.Handler> = {
          "absent metadata": issueThen((deployKey) =>
            cloudSandbox.managementClient.deleteDeployKey(deploymentName, {
              id: deployKey,
            }),
          ),
          "ambiguous metadata": issueThen(() =>
            cloudSandbox.managementClient.createDeployKey(deploymentName, {
              name: keyName,
              allowedActions: ["deployment:deploy"],
            }),
          ),
          "wrong permissions": (_forward, request) =>
            cloudSandbox.managementClient
              .createDeployKey(deploymentName, {
                name: keyName,
                allowedActions: ["deployment:env:view"],
              })
              .pipe(
                Effect.tap(({ deployKey }) => recordIssuance(deployKey)),
                Effect.map(({ deployKey }) =>
                  HttpClientResponse.fromWeb(
                    request,
                    Response.json({ deployKey: Redacted.value(deployKey) }),
                  ),
                ),
                Effect.orDie,
              ),
        };
        cloudSandbox.network.on("createDeployKey", handlers[scenario]);
        cloudSandbox.network.on("deleteDeployKey", (forward, request) =>
          readRevokedKeyId(request).pipe(
            Effect.flatMap((revokedKeyId) =>
              Effect.sync(() => revokedKeyIds.push(revokedKeyId)),
            ),
            Effect.orDie,
            Effect.andThen(forward),
          ),
        );
        const refused = yield* Cloud.reconcileThrough(provider)({
          ...lifecycle,
          news: {
            deployment: { name: deploymentName },
            name: keyName,
            allowedActions: ["deployment:deploy"],
          },
          olds: undefined,
          output: undefined,
        }).pipe(Effect.flip);
        const remainingKeyIds = yield* listKeyIds(deploymentName);
        expectRecoveryRequired(refused, {
          deploymentName,
          keyName,
          keyIds: keyIdsAtIssuance,
          ...(scenario === "wrong permissions"
            ? {
                reason: "issued permissions differ",
                advice: "Verify the requested actions",
              }
            : {
                reason: "unverifiable issuance metadata",
                advice: "Check for matching key names",
              }),
          issuedSecret,
        });
        expect(keyIdsAtIssuance).toHaveLength(
          {
            "absent metadata": 0,
            "ambiguous metadata": 2,
            "wrong permissions": 1,
          }[scenario],
        );
        expect(remainingKeyIds).toHaveLength(
          scenario === "ambiguous metadata" ? 1 : 0,
        );
        expect(revokedKeyIds).toHaveLength(1);
        expect(revokedKeyIds[0] === Redacted.value(issuedSecret)).toBe(true);
        expect(keyMutations(cloudSandbox.network.calls)).toEqual([
          "createDeployKey",
          "deleteDeployKey",
        ]);
        yield* stack.destroy();
      }).pipe(Effect.scoped),
  );
}

test.provider(
  "revokes only the key it just issued when the key list fails afterward, then issues one on retry",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, hostingDeployment, listKeyIds } =
        yield* makeProvider(cloudSandbox);
      yield* cloudSandbox.managementClient.createDeployKey(
        hostingDeployment.name,
        { name: uniqueKeyName("unrelated") },
      );
      const unrelatedKeyIds = yield* listKeyIds(hostingDeployment.name);
      let keyListCount = 0;
      cloudSandbox.network.on("listDeployKeys", (forward, request) => {
        keyListCount += 1;
        return keyListCount === 1
          ? forward
          : Network.loseResponse(forward, request);
      });
      const issue = Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: {
          deployment: { name: hostingDeployment.name },
          name: uniqueKeyName("writer"),
        },
        olds: undefined,
        output: undefined,
      });
      const failure = yield* Effect.flip(issue);
      expect(failure).toMatchObject({
        _tag: "TransportError",
        operation: "listDeployKeys",
      });
      cloudSandbox.network.on("listDeployKeys", undefined);
      const keyIdsAfterFailure = yield* listKeyIds(hostingDeployment.name);
      expect(keyIdsAfterFailure).toEqual(unrelatedKeyIds);
      const issued = yield* issue;
      const keyIdsAfterRetry = yield* listKeyIds(hostingDeployment.name);
      expect(keyIdsAfterRetry).toEqual(
        sortKeyIds([...unrelatedKeyIds, issued.keyId]),
      );
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
        "createDeployKey",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "keeps an issued key and its one-time secret under Convex's uniquified name without reissuing",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, read, hostingDeployment, createDeployment } =
        yield* makeProvider(cloudSandbox);
      const keyName = uniqueKeyName("writer");
      const neighborDeployment = yield* createDeployment("neighbor");
      yield* cloudSandbox.managementClient.createDeployKey(
        neighborDeployment.name,
        { name: keyName },
      );
      const deployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: keyName,
      } satisfies DeployKey.DeployKeyProps;
      const issued = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: undefined,
        output: undefined,
      });
      expect(issued.name).not.toBe(keyName);
      expect(DeployKey.isIssuedKeyName(keyName, issued.name)).toBe(true);
      const hostedKeys = yield* cloudSandbox.managementClient.listDeployKeys(
        hostingDeployment.name,
      );
      expect(
        Array.map(hostedKeys, (hostedKey) => ({
          id: hostedKey.id,
          name: hostedKey.name,
        })),
      ).toEqual([{ id: issued.keyId, name: issued.name }]);
      const planned = yield* Cloud.diffThrough(provider)({
        ...resourceIdentity,
        news: deployKeyProps,
        olds: deployKeyProps,
        output: issued,
        oldBindings: [],
        newBindings: [],
      });
      expect(planned).toBeUndefined();
      const reconciled = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: deployKeyProps,
        output: issued,
      });
      const observed = yield* read({
        ...resourceIdentity,
        olds: deployKeyProps,
        output: issued,
      });
      assert(observed !== undefined);
      for (const keptAttributes of [reconciled, observed]) {
        expect(keptAttributes).toMatchObject({
          keyId: issued.keyId,
          name: issued.name,
        });
        expect(Redacted.isRedacted(keptAttributes.deployKey)).toBe(true);
        expect(
          Redacted.value(keptAttributes.deployKey) ===
            Redacted.value(issued.deployKey),
        ).toBe(true);
      }
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

for (const keyNaming of ["named", "generated"] as const) {
  test.provider(
    `reads a ${keyNaming} key whose saved state was lost as unowned instead of issuing another`,
    (stack) =>
      Effect.gen(function* () {
        const cloudSandbox = yield* sandbox(stack);
        yield* stack.destroy();
        const { provider, read, hostingDeployment, listKeyIds } =
          yield* makeProvider(cloudSandbox);
        const deployKeyProps: DeployKey.DeployKeyProps =
          keyNaming === "named"
            ? {
                deployment: { name: hostingDeployment.name },
                name: uniqueKeyName("writer"),
              }
            : { deployment: { name: hostingDeployment.name } };
        const issued = yield* Cloud.reconcileThrough(provider)({
          ...lifecycle,
          news: deployKeyProps,
          olds: undefined,
          output: undefined,
        });
        const unrecorded = yield* read({
          ...resourceIdentity,
          olds: deployKeyProps,
          output: undefined,
        });
        assert(unrecorded !== undefined);
        expect(Unowned.is(unrecorded)).toBe(true);
        expect(unrecorded).toMatchObject({
          keyId: issued.keyId,
          name: issued.name,
        });
        const requestedName =
          deployKeyProps.name ??
          (yield* createPhysicalName({
            id: resourceIdentity.id,
            lowercase: true,
          }));
        expect(DeployKey.isIssuedKeyName(requestedName, issued.name)).toBe(
          true,
        );
        const keyIds = yield* listKeyIds(hostingDeployment.name);
        expect(keyIds).toEqual([issued.keyId]);
        expect(keyMutations(cloudSandbox.network.calls)).toEqual([
          "createDeployKey",
        ]);
        yield* stack.destroy();
      }).pipe(
        Effect.provideService(ResourceContext, keyResourceContext),
        Effect.scoped,
      ),
  );
}

test.provider(
  "claims only a key with exactly the requested name, before or after Convex uniquifies it",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, read, hostingDeployment, listKeyIds } =
        yield* makeProvider(cloudSandbox);
      const keyName = uniqueKeyName("writer");
      const deployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: keyName,
      } satisfies DeployKey.DeployKeyProps;
      const issueOutOfBand = (names: ReadonlyArray<string>) =>
        Effect.forEach(
          names,
          (existingName) =>
            cloudSandbox.managementClient.createDeployKey(
              hostingDeployment.name,
              { name: existingName },
            ),
          { concurrency: 1, discard: true },
        );
      const readUnsaved = read({
        ...resourceIdentity,
        olds: deployKeyProps,
        output: undefined,
      });
      yield* issueOutOfBand([
        `${keyName}-extra`,
        `${keyName}-extra`,
        `${keyName} (copy)`,
      ]);
      const unclaimed = yield* readUnsaved;
      expect(unclaimed).toBeUndefined();
      const resemblingKeyIds = yield* listKeyIds(hostingDeployment.name);
      yield* issueOutOfBand([keyName, keyName]);
      const keyIdsWithExactNames = yield* listKeyIds(hostingDeployment.name);
      const exactKeyIds = Array.difference(
        keyIdsWithExactNames,
        resemblingKeyIds,
      );
      expect(exactKeyIds).toHaveLength(2);
      const claimed = yield* readUnsaved;
      assert(claimed !== undefined);
      expect(Unowned.is(claimed)).toBe(true);
      expect(exactKeyIds).toContain(claimed.keyId);
      const issued = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: undefined,
        output: undefined,
      });
      expect([...resemblingKeyIds, ...exactKeyIds]).not.toContain(issued.keyId);
      expect(DeployKey.isIssuedKeyName(keyName, issued.name)).toBe(true);
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "plans a replacement for a renamed, retargeted, or re-permissioned key without calling Convex, and revokes only its own key on destroy",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, hostingDeployment, createDeployment, listKeyIds } =
        yield* makeProvider(cloudSandbox);
      const otherDeployment = yield* createDeployment("other");
      const oldDeployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: uniqueKeyName("writer"),
        allowedActions: ["deployment:deploy"],
      } satisfies DeployKey.DeployKeyProps;
      const issued = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: oldDeployKeyProps,
        olds: undefined,
        output: undefined,
      });
      const callsBeforePlanning = cloudSandbox.network.calls.length;
      const plans = yield* Effect.forEach(
        [
          { ...oldDeployKeyProps, name: uniqueKeyName("renamed") },
          {
            ...oldDeployKeyProps,
            deployment: { name: otherDeployment.name },
          },
          {
            ...oldDeployKeyProps,
            allowedActions: ["deployment:env:view"],
          },
        ] satisfies ReadonlyArray<DeployKey.DeployKeyProps>,
        (newDeployKeyProps) =>
          Cloud.diffThrough(provider)({
            ...resourceIdentity,
            news: newDeployKeyProps,
            olds: oldDeployKeyProps,
            output: issued,
            oldBindings: [],
            newBindings: [],
          }),
        { concurrency: 1 },
      );
      expect(plans).toEqual([
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: false },
        { action: "replace", deleteFirst: true },
      ]);
      expect(cloudSandbox.network.calls).toHaveLength(callsBeforePlanning);
      yield* cloudSandbox.managementClient.createDeployKey(
        hostingDeployment.name,
        { name: uniqueKeyName("neighbor") },
      );
      const keyIdsBeforeDestroy = yield* listKeyIds(hostingDeployment.name);
      const neighborKeyIds = Array.filter(
        keyIdsBeforeDestroy,
        (keyId) => keyId !== issued.keyId,
      );
      expect(neighborKeyIds).toHaveLength(1);
      const destroy = Cloud.deleteThrough(provider)({
        ...lifecycle,
        olds: oldDeployKeyProps,
        output: issued,
      });
      yield* destroy;
      yield* destroy;
      const keyIdsAfterDestroy = yield* listKeyIds(hostingDeployment.name);
      expect(keyIdsAfterDestroy).toEqual(neighborKeyIds);
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
      ]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);

test.provider(
  "revokes a key whose saved secret was lost by its name rather than by the placeholder, and leaves a key it only found by name",
  (stack) =>
    Effect.gen(function* () {
      const cloudSandbox = yield* sandbox(stack);
      yield* stack.destroy();
      const { provider, read, hostingDeployment, listKeyIds } =
        yield* makeProvider(cloudSandbox);
      const deployKeyProps = {
        deployment: { name: hostingDeployment.name },
        name: uniqueKeyName("writer"),
      } satisfies DeployKey.DeployKeyProps;
      const issued = yield* Cloud.reconcileThrough(provider)({
        ...lifecycle,
        news: deployKeyProps,
        olds: undefined,
        output: undefined,
      });
      const lostAttributes = { ...issued };
      Reflect.set(lostAttributes, "deployKey", "<redacted>");
      const destroy = Cloud.deleteThrough(provider)({
        ...lifecycle,
        olds: deployKeyProps,
        output: lostAttributes,
      });
      const foundByName = yield* read({
        ...resourceIdentity,
        olds: deployKeyProps,
        output: undefined,
      });
      assert(foundByName !== undefined);
      yield* Cloud.deleteThrough(provider)({
        ...lifecycle,
        olds: deployKeyProps,
        output: foundByName,
      });
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
      ]);
      yield* destroy;
      yield* destroy;
      expect(keyMutations(cloudSandbox.network.calls)).toEqual([
        "createDeployKey",
        "deleteDeployKey",
      ]);
      const remainingKeyIds = yield* listKeyIds(hostingDeployment.name);
      expect(remainingKeyIds).toEqual([]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
);
