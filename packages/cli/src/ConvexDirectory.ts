import * as IdScope from "@confect/core/IdScope";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as ProjectRoot from "./ProjectRoot";
import type * as DatabaseSchema from "@confect/server/DatabaseSchema";

export class ConvexDirectory extends Context.Service<
  ConvexDirectory,
  {
    readonly get: Effect.Effect<string>;
    readonly target?:
      | DatabaseSchema.AppTarget
      | DatabaseSchema.ComponentTarget<IdScope.Component<string>>;
  }
>()("@confect/cli/ConvexDirectory") {
  static readonly get = Effect.flatMap(
    ConvexDirectory,
    (service) => service.get,
  );
  static readonly target = Effect.map(
    ConvexDirectory,
    (service) => service.target ?? { kind: "app" as const, scope: IdScope.app },
  );
}

const ConvexDirectoryNotFoundErrorTypeId =
  "~@confect/cli/ConvexDirectory/ConvexDirectoryNotFoundError";

export class ConvexDirectoryNotFoundError extends Schema.TaggedError<ConvexDirectoryNotFoundError>()(
  "ConvexDirectoryNotFoundError",
  {},
) {
  /**
   * Marks this value as a missing Convex directory error for runtime guards.
   */
  readonly [ConvexDirectoryNotFoundErrorTypeId] =
    ConvexDirectoryNotFoundErrorTypeId;

  /**
   * Returns `true` when the value is a `ConvexDirectoryNotFoundError`.
   */
  static is(u: unknown): u is ConvexDirectoryNotFoundError {
    return Predicate.hasProperty(u, ConvexDirectoryNotFoundErrorTypeId);
  }

  override get message(): string {
    return "Could not find Convex directory";
  }
}

/**
 * Schema for `convex.json` configuration file.
 *
 * @see https://docs.convex.dev/production/project-configuration
 */
const ConvexJsonConfig = Schema.fromJsonString(
  Schema.Struct({
    functions: Schema.optional(Schema.String),
  }),
);

const InvalidConvexJsonErrorTypeId =
  "~@confect/cli/ConvexDirectory/InvalidConvexJsonError";

export class InvalidConvexJsonError extends Schema.TaggedError<InvalidConvexJsonError>()(
  "InvalidConvexJsonError",
  {
    cause: Schema.Unknown,
  },
) {
  /**
   * Marks this value as an invalid Convex JSON error for runtime guards.
   */
  readonly [InvalidConvexJsonErrorTypeId] = InvalidConvexJsonErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidConvexJsonError`.
   */
  static is(u: unknown): u is InvalidConvexJsonError {
    return Predicate.hasProperty(u, InvalidConvexJsonErrorTypeId);
  }

  override get message(): string {
    const detail = Predicate.isError(this.cause)
      ? `: ${this.cause.message}`
      : "";
    return `Failed to parse convex.json${detail}`;
  }
}

const findConvexDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const projectRoot = yield* ProjectRoot.ProjectRoot.get;

  const defaultPath = path.join(projectRoot, "convex");

  const convexJsonPath = path.join(projectRoot, "convex.json");

  const convexDirectory = (yield* fs.exists(convexJsonPath))
    ? yield* fs.readFileString(convexJsonPath).pipe(
        Effect.flatMap((json) =>
          Schema.decodeEffect(ConvexJsonConfig)(json).pipe(
            Effect.mapError((cause) => InvalidConvexJsonError.make({ cause })),
          ),
        ),
        Effect.map((config) =>
          Option.fromNullishOr(config.functions).pipe(
            Option.map((functionsDir) => path.join(projectRoot, functionsDir)),
            Option.getOrElse(() => defaultPath),
          ),
        ),
      )
    : defaultPath;

  if (yield* fs.exists(convexDirectory)) {
    return convexDirectory;
  } else {
    return yield* ConvexDirectoryNotFoundError.make();
  }
});

/**
 * @internal
 */
export const layer = Layer.effect(
  ConvexDirectory,
  Effect.gen(function* () {
    const convexDirectory = yield* findConvexDirectory;

    const ref = yield* Ref.make<string>(convexDirectory);

    return { get: Ref.get(ref) } as const;
  }),
).pipe(Layer.provide(ProjectRoot.layer));
