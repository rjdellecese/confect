import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { InvalidTarget } from "../Target.js";

/**
 * A Convex cloud deployment, by its name and Convex cloud URL, with a deploy
 * key for it. Without a name, the URL alone selects the deployment.
 */
interface CloudTarget {
  readonly deployment: {
    readonly name?: string | undefined;
    readonly url: string;
  };
  readonly deployKey: Redacted.Redacted<string>;
  readonly selfHostedUrl?: undefined;
  readonly adminKey?: undefined;
}

/**
 * A self-hosted Convex backend, by its URL, with its admin key.
 */
interface SelfHostedTarget {
  readonly selfHostedUrl: string;
  readonly adminKey: Redacted.Redacted<string>;
  readonly deployment?: undefined;
  readonly deployKey?: undefined;
}

/**
 * The backend a deployment-scoped resource acts on, as its props give it.
 *
 * @internal
 */
export type DeploymentTarget = CloudTarget | SelfHostedTarget;

/**
 * A target whose URL and credential passed the checks for its resource. A cloud
 * target's URL is the deployment's normalized Convex cloud origin, and a
 * self-hosted target has no deployment name.
 *
 * @internal
 */
export type AuthorizedTarget = Data.TaggedEnum<{
  Cloud: {
    readonly name: string;
    readonly url: string;
    readonly credential: Redacted.Redacted<string>;
  };
  SelfHosted: {
    readonly url: string;
    readonly credential: Redacted.Redacted<string>;
  };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link AuthorizedTarget}.
 *
 * @internal
 */
export const AuthorizedTarget = Data.taggedEnum<AuthorizedTarget>();

/**
 * How a resource uses its credential.
 *
 * - `"scoped"`: `convex deploy` reads it from an env file. A deploy key must name
 *   the target deployment, because the CLI selects its target from the key, and
 *   any credential must survive the env file unchanged.
 * - `"opaque"`: it only authorizes deployment API requests, so a deploy key may
 *   also lack a recognizable deployment prefix. The deployment API then decides
 *   whether it grants access.
 */
type DeployKeyScope = "scoped" | "opaque";

const hostnameLabelPattern = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostnameLabelRegExp = new RegExp(`^${hostnameLabelPattern}$`, "u");
const convexCloudUrlRegExp = new RegExp(
  `^https://(${hostnameLabelPattern})(?:\\.[a-z]{2}(?:-[a-z]+)+-[0-9]+)?\\.convex\\.cloud/?$`,
  "u",
);

const envFileUnsafeCharacterRegExp = /[\s#'"`\\\0]/u;

/**
 * Returns whether `name` can be a deployment name.
 *
 * @internal
 */
export const isDeploymentName = (deploymentName: string) =>
  hostnameLabelRegExp.test(deploymentName);

/**
 * Returns whether `deploymentTarget` names a self-hosted backend.
 *
 * @internal
 */
export const isSelfHostedTarget = (
  deploymentTarget: DeploymentTarget,
): deploymentTarget is SelfHostedTarget =>
  deploymentTarget.selfHostedUrl !== undefined;

/**
 * Normalizes a Convex cloud URL to its origin, checking that it names
 * `expectedDeploymentName` when one is given.
 *
 * @internal
 */
export const normalizeConvexCloudUrl = (
  convexCloudUrl: string,
  expectedDeploymentName?: string,
) => {
  const urlMatch = convexCloudUrlRegExp.exec(convexCloudUrl);
  if (urlMatch === null || urlMatch[0] !== convexCloudUrl) {
    return Result.fail(
      InvalidTarget.make({ field: "url", reason: "not a Convex cloud origin" }),
    );
  }
  if (
    expectedDeploymentName !== undefined &&
    expectedDeploymentName !== urlMatch[1]
  ) {
    return Result.fail(
      InvalidTarget.make({
        field: "deploymentName",
        reason: "names another deployment",
      }),
    );
  }
  return Result.succeed(String.replace(/\/$/u, "")(convexCloudUrl));
};

/**
 * Normalizes a self-hosted backend's URL by the rules of `@confect/platform`'s
 * `DeploymentClient.make`: an `http` or `https` URL without credentials, query,
 * or fragment, without trailing slashes.
 *
 * @internal
 */
export const normalizeSelfHostedUrl = (selfHostedUrl: string) =>
  Result.try({
    try: () => new URL(selfHostedUrl),
    catch: () =>
      InvalidTarget.make({ field: "selfHostedUrl", reason: "not a URL" }),
  }).pipe(
    Result.filterOrFail(
      (parsedUrl) =>
        /^https?:\/\//iu.test(selfHostedUrl) &&
        parsedUrl.username === "" &&
        parsedUrl.password === "" &&
        parsedUrl.search === "" &&
        parsedUrl.hash === "",
      () =>
        InvalidTarget.make({
          field: "selfHostedUrl",
          reason: "not a plain http or https URL",
        }),
    ),
    Result.map(
      (parsedUrl) =>
        parsedUrl.origin + String.replace(/\/+$/u, "")(parsedUrl.pathname),
    ),
  );

const readUsableCredential = (
  credential: Redacted.Redacted<string>,
  field: "deployKey" | "adminKey",
) =>
  Result.try({
    try: () => Redacted.value(credential),
    catch: () => InvalidTarget.make({ field, reason: "unreadable" }),
  }).pipe(
    Result.filterOrFail(
      (credentialValue) =>
        typeof credentialValue === "string" && credentialValue.length > 0,
      () => InvalidTarget.make({ field, reason: "empty" }),
    ),
    Result.filterOrFail(
      (credentialValue) => !/[\s\0]/u.test(credentialValue),
      () => InvalidTarget.make({ field, reason: "contains whitespace" }),
    ),
  );

/**
 * Reads a deploy key, failing when it is empty, unreadable, or contains
 * whitespace.
 *
 * @internal
 */
export const readUsableDeployKey = (deployKey: Redacted.Redacted<string>) =>
  readUsableCredential(deployKey, "deployKey");

/**
 * Reads a target's credential, failing as its own field when it is empty,
 * unreadable, or contains whitespace.
 *
 * @internal
 */
export const readTargetCredential = (authorizedTarget: AuthorizedTarget) =>
  readUsableCredential(
    authorizedTarget.credential,
    Match.valueTags(authorizedTarget, {
      Cloud: () => "deployKey" as const,
      SelfHosted: () => "adminKey" as const,
    }),
  );

const verifyDeployKeyTarget = (
  deployKey: Redacted.Redacted<string>,
  deploymentName: string,
  deployKeyScope: DeployKeyScope,
) =>
  readUsableDeployKey(deployKey).pipe(
    Result.flatMap((deployKeyValue) => {
      const [routingPrefix, secretMaterial, ...extraSegments] = String.split(
        deployKeyValue,
        "|",
      );
      if (
        deployKeyScope === "opaque" &&
        (secretMaterial === undefined || !isDeploymentName(routingPrefix)) &&
        !/^(?:project|preview|dev|prod|custom):/u.test(routingPrefix)
      ) {
        return Result.succeed(deployKey);
      }
      if (
        !isDeploymentName(deploymentName) ||
        !Array.contains(
          [
            deploymentName,
            `prod:${deploymentName}`,
            `dev:${deploymentName}`,
            `custom:${deploymentName}`,
            `preview:${deploymentName}`,
          ],
          routingPrefix,
        )
      ) {
        return Result.fail(
          InvalidTarget.make({
            field: "deployKey",
            reason: "not issued for this deployment",
          }),
        );
      }
      if (secretMaterial === undefined || secretMaterial.length === 0) {
        return Result.fail(
          InvalidTarget.make({ field: "deployKey", reason: "has no secret" }),
        );
      }
      return deployKeyScope === "opaque" ||
        (extraSegments.length === 0 &&
          !envFileUnsafeCharacterRegExp.test(secretMaterial))
        ? Result.succeed(deployKey)
        : Result.fail(
            InvalidTarget.make({
              field: "deployKey",
              reason: "unsafe in an env file",
            }),
          );
    }),
  );

const verifyAdminKey = (
  adminKey: Redacted.Redacted<string>,
  deployKeyScope: DeployKeyScope,
) =>
  readUsableCredential(adminKey, "adminKey").pipe(
    Result.filterOrFail(
      (adminKeyValue) =>
        deployKeyScope === "opaque" ||
        !envFileUnsafeCharacterRegExp.test(adminKeyValue),
      () =>
        InvalidTarget.make({
          field: "adminKey",
          reason: "unsafe in an env file",
        }),
    ),
  );

/**
 * Checks that `deploymentTarget` names one Convex cloud deployment and that its
 * deploy key may act on it, or that it names a self-hosted backend by a usable
 * URL with a usable admin key. Returns the target with its normalized URL and,
 * for a cloud deployment, its name.
 *
 * @internal
 */
export const authorizeDeploymentTarget = (
  deploymentTarget: DeploymentTarget,
  deployKeyScope: DeployKeyScope,
): Result.Result<AuthorizedTarget, InvalidTarget> =>
  isSelfHostedTarget(deploymentTarget)
    ? Result.gen(function* () {
        const selfHostedUrl = yield* normalizeSelfHostedUrl(
          deploymentTarget.selfHostedUrl,
        );
        yield* verifyAdminKey(deploymentTarget.adminKey, deployKeyScope);
        return AuthorizedTarget.SelfHosted({
          url: selfHostedUrl,
          credential: deploymentTarget.adminKey,
        });
      })
    : Result.gen(function* () {
        const convexCloudUrl = yield* normalizeConvexCloudUrl(
          deploymentTarget.deployment.url,
          deploymentTarget.deployment.name,
        );
        const deploymentName = String.split(
          new URL(convexCloudUrl).hostname,
          ".",
        )[0];
        yield* verifyDeployKeyTarget(
          deploymentTarget.deployKey,
          deploymentName,
          deployKeyScope,
        );
        return AuthorizedTarget.Cloud({
          name: deploymentName,
          url: convexCloudUrl,
          credential: deploymentTarget.deployKey,
        });
      });
