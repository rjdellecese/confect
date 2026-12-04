import { pipe } from "effect/Function";
import * as String from "effect/String";

/**
 * Generates the stable Convex name of a resource that declares none.
 *
 * @internal
 */
export const physicalName = (
  resourceKind: "project" | "deployment" | "key",
  fullyQualifiedName: string,
  instanceId: string,
) =>
  `alchemy-${resourceKind}-${pipe(
    fullyQualifiedName,
    String.toLowerCase,
    String.replaceAll(/[^a-z0-9-]+/gu, "-"),
    String.slice(0, 16),
  )}-${instanceId}`;
