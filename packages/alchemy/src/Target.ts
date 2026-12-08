import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

const InvalidTargetTypeId = "~@confect/alchemy/Target/InvalidTarget";

const invalidTargetExplanations = {
  "not a deployment name":
    "a deployment name is a hostname label, such as happy-otter-123",
  "names another deployment":
    "the deployment's URL belongs to a different deployment than its name",
  "not a Convex cloud origin":
    "use the deployment's Convex cloud URL, such as https://happy-otter-123.convex.cloud",
  "not a URL": "the value cannot be parsed as a URL",
  "not a plain http or https URL":
    "use an http or https URL without credentials, query, or fragment",
  unreadable: "the value can no longer be read",
  empty: "the value is empty",
  "contains whitespace": "the value contains whitespace",
  "not issued for this deployment":
    "the deploy key does not name the deployment it is used with",
  "has no secret": "the deploy key has nothing after its `|` separator",
  "unsafe in an env file":
    "`convex deploy` reads the value from an env file, which cannot hold a second `|`, whitespace, `#`, a quote, a backtick, or a backslash",
} as const;

/**
 * A deployment-scoped resource whose target is malformed. `field` is the part
 * of the target that was rejected and `reason` is the check it failed, both
 * decided before anything is sent to Convex.
 *
 * @category Errors
 */
export class InvalidTarget extends Schema.TaggedError<InvalidTarget>()(
  "InvalidTarget",
  {
    /**
     * The part of the target that was rejected.
     *
     * @category Errors
     */
    field: Schema.Literals([
      "deploymentName",
      "url",
      "deployKey",
      "selfHostedUrl",
      "adminKey",
    ]),
    /**
     * The check that `field` failed.
     *
     * - `"not a deployment name"`: the deployment name is not a hostname label.
     * - `"names another deployment"`: the URL belongs to a different deployment
     *   than `name`.
     * - `"not a Convex cloud origin"`: the URL is not a `convex.cloud` origin. A
     *   custom domain fails this way.
     * - `"not a URL"`: the self-hosted URL cannot be parsed.
     * - `"not a plain http or https URL"`: the self-hosted URL has another
     *   scheme, credentials, a query, or a fragment.
     * - `"unreadable"`: the deploy key or admin key was wiped.
     * - `"empty"`: the deploy key or admin key is the empty string.
     * - `"contains whitespace"`: the deploy key or admin key contains whitespace.
     * - `"not issued for this deployment"`: the deploy key names another
     *   deployment, or none.
     * - `"has no secret"`: the deploy key has nothing after its `|` separator.
     * - `"unsafe in an env file"`: `Convex.Code` passes the key to `convex
     *   deploy` in an env file, which cannot hold this key.
     *
     * @category Errors
     */
    reason: Schema.Literals(Struct.keys(invalidTargetExplanations)),
  },
) {
  /**
   * Marks this value as an `InvalidTarget` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidTargetTypeId] = InvalidTargetTypeId;

  /**
   * Returns `true` when the value is an `InvalidTarget`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is InvalidTarget {
    return Predicate.hasProperty(value, InvalidTargetTypeId);
  }

  override get message(): string {
    return `Invalid Convex ${this.field}: ${invalidTargetExplanations[this.reason]}.`;
  }
}
