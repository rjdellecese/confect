import { Deployment } from "@confect/deploy";
import { DeployKeyName } from "@confect/platform";
import type { ManagementApi, ManagementClient } from "@confect/platform";
import * as InstanceId from "alchemy/InstanceId";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import * as CloudError from "./CloudError";
import * as CloudManagement from "./CloudManagement";
import type * as CloudTarget from "./CloudTarget";

const matchesName = (
  requested: ManagementApi.DeployKeyName,
  actual: ManagementApi.DeployKeyName,
) =>
  actual === requested ||
  (String.startsWith(requested)(actual) &&
    /^ \([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/u.test(
      String.slice(requested.length)(actual),
    ));

const issuedFor = (
  target: CloudTarget.Identity,
  credential: Redacted.Redacted<ManagementApi.DeployKey>,
  accessToken: Redacted.Redacted<string>,
  keys: ReadonlyArray<ManagementClient.DeployKey>,
) => {
  const fullKey = Redacted.value(credential);
  const [prefix, secret, ...extra] = String.split("|")(fullKey);
  const grant = Redacted.value(accessToken);
  return (
    (prefix === target.deploymentName ||
      prefix === `${target.type}:${target.deploymentName}`) &&
    secret !== undefined &&
    secret.length > 0 &&
    extra.length === 0 &&
    grant !== secret &&
    !String.endsWith(`|${secret}`)(grant) &&
    !Array.some(
      keys,
      (key) => Equivalence.String(key.name, fullKey) || key.name === secret,
    )
  );
};

/**
 * @internal
 */
export const withDeployKey = (
  client: ManagementClient.Service,
  accessToken: Redacted.Redacted<string>,
): typeof CloudTarget.WithDeployKey.Service =>
  Effect.fn("Cloud.withDeployKey")(
    function* (target, deploymentId, origin, session, push) {
      const { current, tokenId } = yield* CloudManagement.verifyDeployment(
        client,
        target,
        deploymentId,
        origin,
      );
      const keyName = DeployKeyName.DeployKeyName.make(
        `confect-${yield* InstanceId.generateInstanceId()}`,
      );
      const expiresAt = (yield* Clock.currentTimeMillis) + 60 * 60 * 1000;
      const keys = CloudManagement.request(
        "listDeployKeys",
        client.listDeployKeys(current.deploymentName),
      );
      const previous = yield* keys;
      const issuanceError = CloudError.IssuanceError.make({ keyName });
      if (Array.some(previous, (key) => matchesName(keyName, key.name))) {
        return yield* issuanceError;
      }
      const create = CloudManagement.request(
        "createDeployKey",
        client.createDeployKey(current.deploymentName, {
          name: keyName,
          allowedActions: ["deployment:deploy"],
          expiresAt,
        }),
      ).pipe(
        Effect.tapError(() =>
          keys.pipe(
            Effect.match({
              onFailure: () => "unknown",
              onSuccess: (listed) =>
                Array.filter(listed, (key) => matchesName(keyName, key.name))
                  .length,
            }),
            Effect.flatMap((count) =>
              session.note(
                `Check ${keyName}: issuance not acknowledged (${count} matching keys). No credential received; no push attempted.`,
              ),
            ),
          ),
        ),
        Effect.mapError(() => issuanceError),
      );
      const verify = Effect.fnUntraced(function* (
        deployKey: Redacted.Redacted<ManagementApi.DeployKey>,
      ) {
        const listed = yield* keys;
        const added = Array.filter(listed, (key) =>
          matchesName(keyName, key.name),
        );
        const [issued] = added;
        if (
          added.length !== 1 ||
          issued === undefined ||
          issued.id === tokenId ||
          (issued.managedBy !== null && issued.managedBy !== undefined) ||
          (issued.lastUsedTime !== null && issued.lastUsedTime !== undefined) ||
          Array.filter(listed, (key) => key.id === issued.id).length !== 1 ||
          Array.some(previous, (key) => key.id === issued.id) ||
          issued.expiresAt !== expiresAt ||
          !issuedFor(current, deployKey, accessToken, [...previous, ...listed])
        ) {
          return yield* issuanceError;
        }
        return { deployKey, allowedActions: issued.allowedActions };
      });
      const acquire = Effect.flatMap(create, ({ deployKey }) =>
        verify(deployKey).pipe(
          Effect.tapError(() =>
            session.note(
              `Check ${keyName}: could not verify a fresh deployment key. No automatic revocation or push attempted.`,
            ),
          ),
          Effect.mapError(() => issuanceError),
        ),
      );
      return yield* Effect.acquireUseRelease(
        acquire,
        Effect.fnUntraced(function* ({ deployKey, allowedActions }) {
          if (
            allowedActions.length !== 1 ||
            allowedActions[0] !== "deployment:deploy"
          ) {
            return yield* issuanceError;
          }
          return yield* push.pipe(
            Effect.provideService(Deployment.Target, {
              url: current.url,
              adminKey: deployKey,
            }),
          );
        }),
        ({ deployKey }, outcome) =>
          CloudManagement.request(
            "deleteDeployKey",
            client
              .deleteDeployKey(current.deploymentName, { id: deployKey })
              .pipe(Effect.catchTag("DeployKeyNotFound", () => Effect.void)),
          ).pipe(
            Effect.catch(() =>
              session.note(
                `Temporary key cleanup failed for ${keyName}. Check and revoke it manually. ${Exit.isSuccess(outcome) ? "Push committed." : "Push not acknowledged; inspect before retrying."}`,
              ),
            ),
          ),
      );
    },
  );
