import type { UpdateDiff } from "alchemy/Diff";
import type { PropsInput } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

/**
 * Returns the fields of the props a provider's `diff` receives, each of which
 * may still be unresolved, or `undefined` when the props as a whole are
 * unresolved.
 *
 * @internal
 */
export const propsFields = <Props extends object>(
  props: unknown,
): PropsInput<Props> | undefined =>
  Predicate.isObject(props) &&
  !Output.isExpr(props) &&
  !Effect.isEffect(props) &&
  !Config.isConfig(props)
    ? (props as PropsInput<Props>)
    : undefined;

/**
 * The plan for a saved resource that Convex no longer has: an update, which
 * recreates it. No output is stable across the recreation, so Alchemy plans
 * every resource that reads one after it, in the same deploy.
 *
 * @internal
 */
export const recreateAction = {
  action: "update",
  stables: [],
} satisfies UpdateDiff;
