import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const AdoptionRequiredTypeId = "~@confect/alchemy/Errors/AdoptionRequired";

/**
 * A resource found an existing Convex resource or variable, `existingName`,
 * that it has never managed. It takes over an existing one only with Alchemy
 * adoption, such as `adopt(true)` or `--adopt`.
 *
 * **Gotchas**
 *
 * Alchemy checks ownership itself and usually refuses an existing project,
 * deployment, or variable with its own `OwnedBySomeoneElse`. A resource fails
 * with `AdoptionRequired` when it finds the existing one after that check: a
 * variable map with a prop that resolves only during the apply, such as its
 * deployment, its key, or a variable's value, a resource that appeared after
 * planning, or a same-named project found after Convex confirms that the
 * tracked one was deleted.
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
     * The name of the existing project, the existing deployment's reference, or
     * the first existing variable.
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
  static is(u: unknown): u is AdoptionRequired {
    return Predicate.hasProperty(u, AdoptionRequiredTypeId);
  }

  override get message() {
    return `${this.resource} found an existing ${this.existingName} and manages it only with adoption.`;
  }
}

const InvalidTargetTypeId = "~@confect/alchemy/Errors/InvalidTarget";

/**
 * A deployment-scoped resource whose target is malformed: a deployment name
 * that is not a hostname label, a URL that is not a Convex cloud origin, a URL
 * for a different deployment than `name`, or a deploy key that is empty,
 * unreadable, or issued for another deployment.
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
    field: Schema.Literals(["deploymentName", "url", "deployKey"]),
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
  static is(u: unknown): u is InvalidTarget {
    return Predicate.hasProperty(u, InvalidTargetTypeId);
  }

  override get message(): string {
    return `Invalid Convex ${this.field}: use a deployment-specific key and its matching Convex cloud origin.`;
  }
}

const RecoveryUnavailableTypeId =
  "~@confect/alchemy/Errors/RecoveryUnavailable";

/**
 * A resource refused to change Convex because it could not first record the
 * change in the stack's state. Without that record, a deploy interrupted after
 * the change could not tell what Convex holds.
 *
 * **Details**
 *
 * `reason` is `"missing services"` outside an Alchemy stack, `"not current"`
 * when the state does not hold this resource's current entry, and `"read
 * failed"` or `"checkpoint failed"` when the state store fails.
 *
 * @category Errors
 */
export class RecoveryUnavailable extends Schema.TaggedError<RecoveryUnavailable>()(
  "RecoveryUnavailable",
  {
    /**
     * Why the state could not record the change.
     *
     * @category Errors
     */
    reason: Schema.Literals([
      "missing services",
      "not current",
      "read failed",
      "checkpoint failed",
    ]),
  },
) {
  /**
   * Marks this value as a `RecoveryUnavailable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [RecoveryUnavailableTypeId] = RecoveryUnavailableTypeId;

  /**
   * Returns `true` when the value is a `RecoveryUnavailable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is RecoveryUnavailable {
    return Predicate.hasProperty(u, RecoveryUnavailableTypeId);
  }

  override get message() {
    return `Convex mutation refused: durable recovery state ${this.reason}.`;
  }
}
