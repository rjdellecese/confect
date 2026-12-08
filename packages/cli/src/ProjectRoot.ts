import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

export class ProjectRoot extends Context.Service<
  ProjectRoot,
  { readonly get: Effect.Effect<string> }
>()("@confect/cli/ProjectRoot") {
  static readonly get = Effect.flatMap(ProjectRoot, (service) => service.get);
}

/**
 * @internal
 */
export const findPackageRoot = Effect.fnUntraced(function* (startDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const root = path.parse(startDir).root;

  const directories = Array.unfold(startDir, (dir) =>
    dir === root
      ? Option.none()
      : Option.some([dir, path.dirname(dir)] as const),
  );

  const projectRoot = yield* Effect.findFirst(directories, (dir) =>
    fs.exists(path.join(dir, "package.json")),
  );

  return yield* Effect.fromOption(projectRoot, () =>
    ProjectRootNotFoundError.make(),
  );
});

/**
 * @internal
 */
export const findProjectRoot = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  Effect.flatMap(fs.realPath("."), findPackageRoot),
);

/**
 * @internal
 */
export const layer = Layer.effect(
  ProjectRoot,
  Effect.gen(function* () {
    const projectRoot = yield* findProjectRoot;

    const ref = yield* Ref.make<string>(projectRoot);

    return { get: Ref.get(ref) } as const;
  }),
).pipe(Layer.provide(NodeFileSystem.layer));

const ProjectRootNotFoundErrorTypeId =
  "~@confect/cli/ProjectRoot/ProjectRootNotFoundError";

export class ProjectRootNotFoundError extends Schema.TaggedError<ProjectRootNotFoundError>()(
  "ProjectRootNotFoundError",
  {},
) {
  /**
   * Marks this value as a missing project root error for runtime guards.
   */
  readonly [ProjectRootNotFoundErrorTypeId] = ProjectRootNotFoundErrorTypeId;

  /**
   * Returns `true` when the value is a `ProjectRootNotFoundError`.
   */
  static is(u: unknown): u is ProjectRootNotFoundError {
    return Predicate.hasProperty(u, ProjectRootNotFoundErrorTypeId);
  }

  override get message(): string {
    return "Could not find project root (no 'package.json' found)";
  }
}
