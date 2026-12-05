import * as DeployKey from "@confect/alchemy/DeployKey";
import type * as DeploymentName from "@confect/platform/DeploymentName";
import { assert, expect, layer } from "@effect/vitest";
import { noopSession } from "alchemy/Report";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { physicalName } from "../../src/internal/PhysicalName.js";
import * as Network from "../fixtures/Network.js";
import * as Cloud from "./Cloud.js";

const resourceIdentity = { id: "Key", fqn: "Key", instanceId: "first" };

const lifecycle = { ...resourceIdentity, session: noopSession, bindings: [] };

/**
 * A key name that no other key in the team uses yet. Convex suffixes a
 * requested name with ` (<uuid>)` while another key in the team has it, even a
 * key of a deleted deployment or project.
 */
const uniqueKeyName = (label: string) => `${label}-${Cloud.randomId()}`;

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

const makeProvider = Effect.gen(function* () {
  const sandbox = yield* Cloud.sandbox;
  const services = yield* Layer.build(sandbox.layer);
  const provider = yield* Effect.provide(DeployKey.provider, services);
  const { projectId } = yield* sandbox.managementClient.createProject(
    sandbox.teamId,
    { projectName: sandbox.projectName("keys") },
  );
  const createDeployment = (reference: string) =>
    sandbox.managementClient.createDeployment(projectId, {
      type: "dev",
      reference,
    });
  const hostingDeployment = yield* createDeployment("hosting");
  const listKeyIds = (deploymentName: DeploymentName.DeploymentName) =>
    sandbox.managementClient
      .listDeployKeys(deploymentName)
      .pipe(
        Effect.map((deploymentKeys) =>
          sortKeyIds(
            Array.map(deploymentKeys, (deploymentKey) => deploymentKey.id),
          ),
        ),
      );
  return {
    sandbox,
    provider,
    projectId,
    hostingDeployment,
    createDeployment,
    listKeyIds,
  };
});

layer(Cloud.layer, { excludeTestServices: true })(
  "Convex.DeployKey against Convex",
  (it) => {
    it.effect(
      "reports a missing saved secret and reads an unsaved or unlisted key as absent",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, projectId, hostingDeployment } =
            yield* makeProvider;
          const keyName = uniqueKeyName("writer");
          const deployKeyProps = {
            deployment: { name: hostingDeployment.name },
            name: keyName,
            allowedActions: ["deployment:deploy"],
          } satisfies DeployKey.DeployKeyProps;
          const { deployKey } = yield* sandbox.managementClient.createDeployKey(
            hostingDeployment.name,
            { name: keyName, allowedActions: ["deployment:deploy"] },
          );
          const [issuedKey] = yield* sandbox.managementClient.listDeployKeys(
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
          const read = (
            savedAttributes: DeployKey.DeployKeyAttributes | undefined,
          ) =>
            provider.read({
              ...resourceIdentity,
              olds: deployKeyProps,
              output: savedAttributes,
            });
          const refused = yield* Effect.flip(
            read({ ...trackedAttributes, deployKey: missingSecret }),
          );
          expectRecoveryRequired(refused, {
            deploymentName: hostingDeployment.name,
            keyName: issuedKey.name,
            keyIds: [issuedKey.id],
            reason: "missing saved secret",
            advice: "Restore its protected state",
            issuedSecret: deployKey,
          });
          const unsaved = yield* read(undefined);
          expect(unsaved).toBeUndefined();
          yield* sandbox.managementClient.deleteDeployKey(
            hostingDeployment.name,
            { id: deployKey },
          );
          const revoked = yield* read(trackedAttributes);
          expect(revoked).toBeUndefined();
          const revokedWithoutSecret = yield* read({
            ...trackedAttributes,
            deployKey: missingSecret,
          });
          expect(revokedWithoutSecret).toBeUndefined();
          expect(sandbox.network.calls).toEqual([
            "listDeployKeys",
            "listDeployKeys",
            "listDeployKeys",
          ]);
        }),
    );

    it.effect(
      "issues another key after a lost response and leaves the unreceived key in place",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
          const keyName = uniqueKeyName("writer");
          const issue = provider.reconcile({
            ...lifecycle,
            news: {
              deployment: { name: hostingDeployment.name },
              name: keyName,
              allowedActions: ["deployment:deploy"],
            },
            olds: undefined,
            output: undefined,
          });
          sandbox.network.on("createDeployKey", Network.loseResponse);
          const lostResponse = yield* Effect.flip(issue);
          expect(lostResponse).toMatchObject({
            _tag: "TransportError",
            operation: "createDeployKey",
          });
          sandbox.network.on("createDeployKey", undefined);
          const unreceivedKeyIds = yield* listKeyIds(hostingDeployment.name);
          expect(unreceivedKeyIds).toHaveLength(1);
          const retried = yield* issue;
          expect(DeployKey.isIssuedKeyName(keyName, retried.name)).toBe(true);
          const keyIdsAfterRetry = yield* listKeyIds(hostingDeployment.name);
          expect(keyIdsAfterRetry).toEqual(
            sortKeyIds([...unreceivedKeyIds, retried.keyId]),
          );
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
            "createDeployKey",
          ]);
        }),
    );

    it.effect.each([
      "absent metadata",
      "ambiguous metadata",
      "wrong permissions",
    ] as const)(
      "revokes a newly issued key that it cannot verify: %s",
      (scenario) =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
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
              sandbox.managementClient.deleteDeployKey(deploymentName, {
                id: deployKey,
              }),
            ),
            "ambiguous metadata": issueThen(() =>
              sandbox.managementClient.createDeployKey(deploymentName, {
                name: keyName,
                allowedActions: ["deployment:deploy"],
              }),
            ),
            "wrong permissions": (_forward, request) =>
              sandbox.managementClient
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
          sandbox.network.on("createDeployKey", handlers[scenario]);
          sandbox.network.on("deleteDeployKey", (forward, request) =>
            readRevokedKeyId(request).pipe(
              Effect.flatMap((revokedKeyId) =>
                Effect.sync(() => revokedKeyIds.push(revokedKeyId)),
              ),
              Effect.orDie,
              Effect.andThen(forward),
            ),
          );
          const refused = yield* provider
            .reconcile({
              ...lifecycle,
              news: {
                deployment: { name: deploymentName },
                name: keyName,
                allowedActions: ["deployment:deploy"],
              },
              olds: undefined,
              output: undefined,
            })
            .pipe(Effect.flip);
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
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
            "deleteDeployKey",
          ]);
        }),
    );

    it.effect(
      "revokes only the key it just issued when the key list fails afterward, then issues one on retry",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
          yield* sandbox.managementClient.createDeployKey(
            hostingDeployment.name,
            { name: uniqueKeyName("unrelated") },
          );
          const unrelatedKeyIds = yield* listKeyIds(hostingDeployment.name);
          let keyListCount = 0;
          sandbox.network.on("listDeployKeys", (forward, request) => {
            keyListCount += 1;
            return keyListCount === 2
              ? Network.loseResponse(forward, request)
              : forward;
          });
          const issue = provider.reconcile({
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
          const keyIdsAfterFailure = yield* listKeyIds(hostingDeployment.name);
          expect(keyIdsAfterFailure).toEqual(unrelatedKeyIds);
          const issued = yield* issue;
          const keyIdsAfterRetry = yield* listKeyIds(hostingDeployment.name);
          expect(keyIdsAfterRetry).toEqual(
            sortKeyIds([...unrelatedKeyIds, issued.keyId]),
          );
          expect(keyMutations(sandbox.network.calls)).toEqual([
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
          const { sandbox, provider, hostingDeployment, createDeployment } =
            yield* makeProvider;
          const keyName = uniqueKeyName("writer");
          const neighborDeployment = yield* createDeployment("neighbor");
          yield* sandbox.managementClient.createDeployKey(
            neighborDeployment.name,
            { name: keyName },
          );
          const deployKeyProps = {
            deployment: { name: hostingDeployment.name },
            name: keyName,
          } satisfies DeployKey.DeployKeyProps;
          const issued = yield* provider.reconcile({
            ...lifecycle,
            news: deployKeyProps,
            olds: undefined,
            output: undefined,
          });
          expect(issued.name).not.toBe(keyName);
          expect(DeployKey.isIssuedKeyName(keyName, issued.name)).toBe(true);
          const hostedKeys = yield* sandbox.managementClient.listDeployKeys(
            hostingDeployment.name,
          );
          expect(
            Array.map(hostedKeys, (hostedKey) => ({
              id: hostedKey.id,
              name: hostedKey.name,
            })),
          ).toEqual([{ id: issued.keyId, name: issued.name }]);
          const planned = yield* provider.diff({
            ...resourceIdentity,
            news: deployKeyProps,
            olds: deployKeyProps,
            output: issued,
            oldBindings: [],
            newBindings: [],
          });
          expect(planned).toBeUndefined();
          const reconciled = yield* provider.reconcile({
            ...lifecycle,
            news: deployKeyProps,
            olds: deployKeyProps,
            output: issued,
          });
          const observed = yield* provider.read({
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
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
          ]);
        }),
    );

    it.effect.each(["named", "generated"] as const)(
      "issues a separate %s key once its saved state is lost and leaves the earlier key in place",
      (keyNaming) =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
          const keyName = uniqueKeyName("writer");
          const deployKeyProps: DeployKey.DeployKeyProps =
            keyNaming === "named"
              ? { deployment: { name: hostingDeployment.name }, name: keyName }
              : { deployment: { name: hostingDeployment.name } };
          const requestedName =
            keyNaming === "named"
              ? keyName
              : physicalName(
                  "key",
                  resourceIdentity.fqn,
                  resourceIdentity.instanceId,
                );
          const issue = provider.reconcile({
            ...lifecycle,
            news: deployKeyProps,
            olds: undefined,
            output: undefined,
          });
          const issued = yield* issue;
          const unrecorded = yield* provider.read({
            ...resourceIdentity,
            olds: deployKeyProps,
            output: undefined,
          });
          expect(unrecorded).toBeUndefined();
          const reissued = yield* issue;
          expect(reissued.keyId).not.toBe(issued.keyId);
          expect(DeployKey.isIssuedKeyName(requestedName, issued.name)).toBe(
            true,
          );
          expect(DeployKey.isIssuedKeyName(requestedName, reissued.name)).toBe(
            true,
          );
          const keyIds = yield* listKeyIds(hostingDeployment.name);
          expect(keyIds).toEqual(sortKeyIds([issued.keyId, reissued.keyId]));
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
            "createDeployKey",
          ]);
        }),
    );

    it.effect(
      "issues its own key beside keys that already use or resemble the requested name",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
          const keyName = uniqueKeyName("writer");
          const deployKeyProps = {
            deployment: { name: hostingDeployment.name },
            name: keyName,
          } satisfies DeployKey.DeployKeyProps;
          yield* Effect.forEach(
            [
              `${keyName}-extra`,
              `${keyName}-extra`,
              `${keyName} (copy)`,
              keyName,
              keyName,
            ],
            (existingName) =>
              sandbox.managementClient.createDeployKey(hostingDeployment.name, {
                name: existingName,
              }),
            { concurrency: 1, discard: true },
          );
          const existingKeyIds = yield* listKeyIds(hostingDeployment.name);
          expect(existingKeyIds).toHaveLength(5);
          const unclaimed = yield* provider.read({
            ...resourceIdentity,
            olds: deployKeyProps,
            output: undefined,
          });
          expect(unclaimed).toBeUndefined();
          const issued = yield* provider.reconcile({
            ...lifecycle,
            news: deployKeyProps,
            olds: undefined,
            output: undefined,
          });
          expect(existingKeyIds).not.toContain(issued.keyId);
          expect(DeployKey.isIssuedKeyName(keyName, issued.name)).toBe(true);
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
          ]);
        }),
    );

    it.effect(
      "refuses a renamed, retargeted, or re-permissioned key and revokes only its own key on destroy",
      () =>
        Effect.gen(function* () {
          const {
            sandbox,
            provider,
            hostingDeployment,
            createDeployment,
            listKeyIds,
          } = yield* makeProvider;
          const otherDeployment = yield* createDeployment("other");
          const oldDeployKeyProps = {
            deployment: { name: hostingDeployment.name },
            name: uniqueKeyName("writer"),
            allowedActions: ["deployment:deploy"],
          } satisfies DeployKey.DeployKeyProps;
          const issued = yield* provider.reconcile({
            ...lifecycle,
            news: oldDeployKeyProps,
            olds: undefined,
            output: undefined,
          });
          for (const [field, newDeployKeyProps] of [
            ["name", { ...oldDeployKeyProps, name: uniqueKeyName("renamed") }],
            [
              "deployment",
              {
                ...oldDeployKeyProps,
                deployment: { name: otherDeployment.name },
              },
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
                output: issued,
              })
              .pipe(Effect.flip);
            expect(refused).toMatchObject({
              _tag: "DeployKeyChangeRequiresNewResource",
              field,
              keyId: issued.keyId,
            });
          }
          yield* sandbox.managementClient.createDeployKey(
            hostingDeployment.name,
            { name: uniqueKeyName("neighbor") },
          );
          const keyIdsBeforeDestroy = yield* listKeyIds(hostingDeployment.name);
          const neighborKeyIds = Array.filter(
            keyIdsBeforeDestroy,
            (keyId) => keyId !== issued.keyId,
          );
          expect(neighborKeyIds).toHaveLength(1);
          const destroy = provider.delete({
            ...lifecycle,
            olds: oldDeployKeyProps,
            output: issued,
          });
          yield* destroy;
          yield* destroy;
          const keyIdsAfterDestroy = yield* listKeyIds(hostingDeployment.name);
          expect(keyIdsAfterDestroy).toEqual(neighborKeyIds);
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
            "deleteDeployKey",
          ]);
        }),
    );

    it.effect(
      "refuses to revoke a key whose saved secret was lost and never sends the placeholder to Convex",
      () =>
        Effect.gen(function* () {
          const { sandbox, provider, hostingDeployment, listKeyIds } =
            yield* makeProvider;
          const deployKeyProps = {
            deployment: { name: hostingDeployment.name },
            name: uniqueKeyName("writer"),
          } satisfies DeployKey.DeployKeyProps;
          const issued = yield* provider.reconcile({
            ...lifecycle,
            news: deployKeyProps,
            olds: undefined,
            output: undefined,
          });
          const lostAttributes = { ...issued };
          Reflect.set(lostAttributes, "deployKey", "<redacted>");
          const destroy = provider.delete({
            ...lifecycle,
            olds: deployKeyProps,
            output: lostAttributes,
          });
          const refused = yield* Effect.flip(destroy);
          expect(refused).toMatchObject({
            _tag: "DeployKeyRecoveryRequired",
            reason: "missing saved secret",
            keyIds: [issued.keyId],
          });
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
          ]);
          yield* sandbox.managementClient.deleteDeployKey(
            hostingDeployment.name,
            { id: issued.deployKey },
          );
          yield* destroy;
          expect(keyMutations(sandbox.network.calls)).toEqual([
            "createDeployKey",
          ]);
          const remainingKeyIds = yield* listKeyIds(hostingDeployment.name);
          expect(remainingKeyIds).toEqual([]);
        }),
    );
  },
);
