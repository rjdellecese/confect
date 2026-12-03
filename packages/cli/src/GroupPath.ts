import { Spec } from "@confect/core";
import type { GroupSpec } from "@confect/core";
import * as Path from "effect/Path";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";

/**
 * The path to a group in the Confect API.
 */
export class GroupPath extends Schema.Class<GroupPath, unknown>("GroupPath")({
  pathSegments: Schema.NonEmptyArray(Schema.NonEmptyString),
}) {}

/**
 * Create a GroupPath from path segments.
 */
export const make = (
  pathSegments: readonly [string, ...Array<string>],
): GroupPath => GroupPath.make({ pathSegments });

/**
 * Append a group name to a GroupPath to create a new GroupPath.
 */
export const append = (groupPath: GroupPath, groupName: string): GroupPath =>
  make([...groupPath.pathSegments, groupName]);

/**
 * Expects a path string of the form `./group1/group2.ts`, relative to the
 * Convex functions directory.
 *
 * @internal
 */
export const fromGroupModulePath = Effect.fnUntraced(function* (
  groupModulePath: string,
) {
  const path = yield* Path.Path;

  const { dir, name, ext } = path.parse(groupModulePath);

  if (ext === ".ts") {
    const dirSegments = Array.filter(
      String.split(dir, path.sep),
      String.isNonEmpty,
    );
    yield* Effect.logDebug(Array.append(dirSegments, name));
    return make(Array.append(dirSegments, name));
  } else {
    return yield* GroupModulePathIsNotATypeScriptFileError.make({
      path: groupModulePath,
    });
  }
});

/**
 * Get the module path for a group, relative to the Convex functions directory.
 *
 * @internal
 */
export const modulePath = Effect.fnUntraced(function* (groupPath: GroupPath) {
  const path = yield* Path.Path;

  return path.join(...groupPath.pathSegments) + ".ts";
});

export const getGroupSpec = (
  spec: Spec.AnyWithProps,
  groupPath: GroupPath,
): Option.Option<GroupSpec.AnyWithProps> =>
  pipe(
    groupPath.pathSegments,
    Array.matchLeft({
      onEmpty: () => Option.none(),
      onNonEmpty: (head, tail) =>
        pipe(
          Record.get(Spec.groups(spec), head),
          Option.flatMap((group) =>
            Array.isArrayNonEmpty(tail)
              ? getGroupSpecHelper(group, tail)
              : Option.some(group),
          ),
        ),
    }),
  );

const getGroupSpecHelper = (
  group: GroupSpec.AnyWithProps,
  remainingPath: ReadonlyArray<string>,
): Option.Option<GroupSpec.AnyWithProps> =>
  pipe(
    remainingPath,
    Array.matchLeft({
      onEmpty: () => Option.some(group),
      onNonEmpty: (head, tail) =>
        pipe(
          Record.get(group.groups, head),
          Option.flatMap((subGroup) =>
            Array.isArrayNonEmpty(tail)
              ? getGroupSpecHelper(subGroup, tail)
              : Option.some(subGroup),
          ),
        ),
    }),
  );

export const toString = (groupPath: GroupPath) =>
  Array.join(groupPath.pathSegments, ".");

const GroupModulePathIsNotATypeScriptFileErrorTypeId =
  "~@confect/cli/GroupPath/GroupModulePathIsNotATypeScriptFileError";

export class GroupModulePathIsNotATypeScriptFileError extends Schema.TaggedError<GroupModulePathIsNotATypeScriptFileError>()(
  "GroupModulePathIsNotATypeScriptFileError",
  {
    path: Schema.NonEmptyString,
  },
) {
  /**
   * Marks this value as a non-TypeScript group module path error for runtime
   * guards.
   */
  readonly [GroupModulePathIsNotATypeScriptFileErrorTypeId] =
    GroupModulePathIsNotATypeScriptFileErrorTypeId;

  /**
   * Returns `true` when the value is a
   * `GroupModulePathIsNotATypeScriptFileError`.
   */
  static is(u: unknown): u is GroupModulePathIsNotATypeScriptFileError {
    return Predicate.hasProperty(
      u,
      GroupModulePathIsNotATypeScriptFileErrorTypeId,
    );
  }

  override get message(): string {
    return `Expected group module path to end with .ts, got ${this.path}`;
  }
}
