import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as ConvexDirectory from "./ConvexDirectory";

export class ConfectDirectory extends Context.Service<
  ConfectDirectory,
  { readonly get: Effect.Effect<string> }
>()("@confect/cli/ConfectDirectory") {
  static readonly get = Effect.flatMap(
    ConfectDirectory,
    (service) => service.get,
  );
}

const ConfectDirectoryNotFoundErrorTypeId =
  "~@confect/cli/ConfectDirectory/ConfectDirectoryNotFoundError";

export class ConfectDirectoryNotFoundError extends Schema.TaggedError<ConfectDirectoryNotFoundError>()(
  "ConfectDirectoryNotFoundError",
  {},
) {
  /**
   * Marks this value as a missing Confect directory error for runtime guards.
   */
  readonly [ConfectDirectoryNotFoundErrorTypeId] =
    ConfectDirectoryNotFoundErrorTypeId;

  /**
   * Returns `true` when the value is a `ConfectDirectoryNotFoundError`.
   */
  static is(u: unknown): u is ConfectDirectoryNotFoundError {
    return Predicate.hasProperty(u, ConfectDirectoryNotFoundErrorTypeId);
  }

  override get message(): string {
    return "Could not find Confect directory";
  }
}

/**
 * @internal
 */
export const findConfectDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const convexDirectory = yield* ConvexDirectory.ConvexDirectory.get;

  const confectDirectory = path.join(path.dirname(convexDirectory), "confect");

  if (yield* fs.exists(confectDirectory)) {
    return confectDirectory;
  } else {
    return yield* ConfectDirectoryNotFoundError.make();
  }
});

/**
 * @internal
 */
export const layerFromConvexDirectory = Layer.effect(
  ConfectDirectory,
  Effect.gen(function* () {
    const confectDirectory = yield* findConfectDirectory;

    const ref = yield* Ref.make<string>(confectDirectory);

    return { get: Ref.get(ref) } as const;
  }),
);

/**
 * @internal
 */
export const layer = layerFromConvexDirectory.pipe(
  Layer.provide(ConvexDirectory.layer),
);
