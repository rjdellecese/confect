import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const InvalidTargetTypeId = "~@confect/alchemy/Errors/InvalidTarget";

/**
 * A deployment-scoped resource whose target is malformed: a deployment name
 * that is not a hostname label, a URL that is not a Convex cloud origin, a URL
 * for a different deployment than `name`, a deploy key that is empty,
 * unreadable, or issued for another deployment, a self-hosted URL that is not
 * an `http` or `https` URL without credentials, query, or fragment, or an admin
 * key that is empty, unreadable, or contains whitespace.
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
    return this.field === "selfHostedUrl" || this.field === "adminKey"
      ? `Invalid Convex ${this.field}: use the self-hosted backend's http or https URL, without credentials, query, or fragment, and its admin key.`
      : `Invalid Convex ${this.field}: use a deployment-specific key and its matching Convex cloud origin.`;
  }
}
