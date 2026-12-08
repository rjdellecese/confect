import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import * as MiddlewareRegistryItem from "./MiddlewareRegistryItem";

/**
 * Runtime tree that mirrors a `Spec`'s group structure. Values remain unknown
 * at this boundary so producers and consumers can narrow branches and registry
 * items as needed.
 *
 * @internal
 */
export interface RegistryItems {
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- The registry deliberately exposes unclassified entries to readers. Function and middleware guards establish each entry's contract at lookup.
  readonly [key: string]: unknown;
}

/**
 * The keys of the middleware implementations registered into a group's registry
 * (stored under `middleware:<key>` entries by `MiddlewareImpl`).
 *
 * @internal
 */
export const middlewareKeys = (items: RegistryItems): ReadonlyArray<string> =>
  pipe(
    Record.values(items),
    Array.filter(MiddlewareRegistryItem.isMiddlewareRegistryItem),
    Array.map((item) => item.middlewareSpec.key),
  );
