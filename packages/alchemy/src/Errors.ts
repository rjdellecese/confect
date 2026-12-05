import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const AdoptionRequiredTypeId = "~@confect/alchemy/Errors/AdoptionRequired";

/**
 * A `Convex.Project` was about to create a project, `existingName`, after
 * finding that the team already has a project with that name.
 *
 * **Details**
 *
 * Alchemy checks ownership when it plans and refuses an existing project with
 * its own `OwnedBySomeoneElse` unless the deploy allows adoption, such as with
 * `adopt(true)` or `--adopt`. Convex allows several projects with one name, so
 * the resource refuses to create a duplicate when it finds one after that
 * check: a project that appeared after planning, or a same-named project found
 * after Convex confirms that the tracked one was deleted.
 *
 * **Gotchas**
 *
 * For a project that appeared after planning, deploy again so that Alchemy's
 * ownership check sees it. For a tracked project that Convex deleted, rename
 * the declared project or remove the other one.
 *
 * @category Errors
 */
export class AdoptionRequired extends Schema.TaggedError<AdoptionRequired>()(
  "AdoptionRequired",
  {
    /**
     * The resource type that refused, such as `"Convex.Project"`.
     *
     * @category Errors
     */
    resource: Schema.String,
    /**
     * The name of the existing project or the existing deployment's reference.
     *
     * @category Errors
     */
    existingName: Schema.String,
  },
) {
  /**
   * Marks this value as an `AdoptionRequired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AdoptionRequiredTypeId] = AdoptionRequiredTypeId;

  /**
   * Returns `true` when the value is an `AdoptionRequired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is AdoptionRequired {
    return Predicate.hasProperty(value, AdoptionRequiredTypeId);
  }

  override get message() {
    return `${this.resource} found an existing ${this.existingName} and manages it only with adoption.`;
  }
}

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
