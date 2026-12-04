import * as Array from "effect/Array";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { InvalidTarget } from "../Errors.js";

/**
 * The deployment a deployment-scoped resource acts on: its name and its Convex
 * cloud URL, which must name the same deployment.
 */
interface AuthorizedDeployment {
  readonly name: string;
  readonly url: string;
}

/**
 * Which deploy keys a resource accepts.
 *
 * - `"scoped"`: only a key that names the target deployment, because `convex
 *   deploy` selects its target from the key.
 * - `"opaque"`: also a credential without a recognizable deployment prefix. The
 *   deployment API then decides whether it grants access.
 */
type DeployKeyScope = "scoped" | "opaque";

const hostnameLabelPattern = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostnameLabelRegExp = new RegExp(`^${hostnameLabelPattern}$`, "u");
const convexCloudUrlRegExp = new RegExp(
  `^https://(${hostnameLabelPattern})(?:\\.[a-z]{2}(?:-[a-z]+)+-[0-9]+)?\\.convex\\.cloud/?$`,
  "u",
);

/**
 * Returns whether `name` can be a deployment name.
 *
 * @internal
 */
export const isDeploymentName = (deploymentName: string) =>
  hostnameLabelRegExp.test(deploymentName);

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
    return Result.fail(InvalidTarget.make({ field: "url" }));
  }
  if (
    expectedDeploymentName !== undefined &&
    expectedDeploymentName !== urlMatch[1]
  ) {
    return Result.fail(InvalidTarget.make({ field: "deploymentName" }));
  }
  return Result.succeed(String.replace(/\/$/u, "")(convexCloudUrl));
};

/**
 * Reads a deploy key, failing when it is empty, unreadable, or contains
 * whitespace.
 *
 * @internal
 */
export const readUsableDeployKey = (deployKey: Redacted.Redacted<string>) =>
  Result.try({
    try: () => Redacted.value(deployKey),
    catch: () => InvalidTarget.make({ field: "deployKey" }),
  }).pipe(
    Result.filterOrFail(
      (deployKeyValue) =>
        typeof deployKeyValue === "string" &&
        deployKeyValue.length > 0 &&
        !/[\s\0]/u.test(deployKeyValue),
      () => InvalidTarget.make({ field: "deployKey" }),
    ),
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
      return isDeploymentName(deploymentName) &&
        Array.contains(
          [
            deploymentName,
            `prod:${deploymentName}`,
            `dev:${deploymentName}`,
            `custom:${deploymentName}`,
            `preview:${deploymentName}`,
          ],
          routingPrefix,
        ) &&
        secretMaterial !== undefined &&
        secretMaterial.length > 0 &&
        (deployKeyScope === "opaque" ||
          (extraSegments.length === 0 && !/[\s#'"`\\\0]/u.test(secretMaterial)))
        ? Result.succeed(deployKey)
        : Result.fail(InvalidTarget.make({ field: "deployKey" }));
    }),
  );

/**
 * Checks that `deployment` names one Convex cloud deployment and that
 * `deployKey` may act on it, returning the deployment's name and normalized
 * URL. Without a name, the URL alone selects the deployment.
 *
 * @internal
 */
export const authorizeDeploymentTarget = (
  deploymentTarget: {
    readonly name?: string | undefined;
    readonly url: string;
  },
  deployKey: Redacted.Redacted<string>,
  deployKeyScope: DeployKeyScope,
) =>
  Result.gen(function* () {
    const convexCloudUrl = yield* normalizeConvexCloudUrl(
      deploymentTarget.url,
      deploymentTarget.name,
    );
    const deploymentName = String.split(
      new URL(convexCloudUrl).hostname,
      ".",
    )[0];
    yield* verifyDeployKeyTarget(deployKey, deploymentName, deployKeyScope);
    return {
      name: deploymentName,
      url: convexCloudUrl,
    } satisfies AuthorizedDeployment;
  });
