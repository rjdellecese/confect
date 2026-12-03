import * as Array from "effect/Array";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { InvalidTarget } from "../Errors.js";

/**
 * The deployment a deployment-scoped resource acts on: its name and its Convex
 * cloud URL, which must name the same deployment.
 *
 * @internal
 */
export interface Deployment {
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
 *
 * @internal
 */
export type KeyScope = "scoped" | "opaque";

const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostnameLabel = new RegExp(`^${label}$`, "u");
const cloud = new RegExp(
  `^https://(${label})(?:\\.[a-z]{2}(?:-[a-z]+)+-[0-9]+)?\\.convex\\.cloud/?$`,
  "u",
);

/**
 * Returns whether `name` can be a deployment name.
 *
 * @internal
 */
export const isDeploymentName = (name: string) => hostnameLabel.test(name);

/**
 * Normalizes a Convex cloud URL to its origin, checking that it names
 * `expectedName` when one is given.
 *
 * @internal
 */
export const cloudOrigin = (url: string, expectedName?: string) => {
  const matches = cloud.exec(url);
  if (matches === null || matches[0] !== url) {
    return Result.fail(InvalidTarget.make({ field: "url" }));
  }
  if (expectedName !== undefined && expectedName !== matches[1]) {
    return Result.fail(InvalidTarget.make({ field: "deploymentName" }));
  }
  return Result.succeed(String.replace(/\/$/u, "")(url));
};

/**
 * Reads a deploy key, failing when it is empty, unreadable, or contains
 * whitespace.
 *
 * @internal
 */
export const usableKey = (deployKey: Redacted.Redacted<string>) =>
  Result.try({
    try: () => Redacted.value(deployKey),
    catch: () => InvalidTarget.make({ field: "deployKey" }),
  }).pipe(
    Result.filterOrFail(
      (value) =>
        typeof value === "string" && value.length > 0 && !/[\s\0]/u.test(value),
      () => InvalidTarget.make({ field: "deployKey" }),
    ),
  );

const keyFor = (
  deployKey: Redacted.Redacted<string>,
  name: string,
  scope: KeyScope,
) =>
  usableKey(deployKey).pipe(
    Result.flatMap((value) => {
      const [prefix, material, ...extra] = String.split(value, "|");
      if (
        scope === "opaque" &&
        (material === undefined || !isDeploymentName(prefix)) &&
        !/^(?:project|preview|dev|prod|custom):/u.test(prefix)
      ) {
        return Result.succeed(deployKey);
      }
      return isDeploymentName(name) &&
        Array.contains(
          [
            name,
            `prod:${name}`,
            `dev:${name}`,
            `custom:${name}`,
            `preview:${name}`,
          ],
          prefix,
        ) &&
        material !== undefined &&
        material.length > 0 &&
        (scope === "opaque" ||
          (extra.length === 0 && !/[\s#'"`\\\0]/u.test(material)))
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
export const authorize = (
  deployment: { readonly name?: string | undefined; readonly url: string },
  deployKey: Redacted.Redacted<string>,
  scope: KeyScope,
) =>
  Result.gen(function* () {
    const url = yield* cloudOrigin(deployment.url, deployment.name);
    const name = String.split(new URL(url).hostname, ".")[0];
    yield* keyFor(deployKey, name, scope);
    return { name, url } satisfies Deployment;
  });
