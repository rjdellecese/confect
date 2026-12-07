import * as RootDependencies from "@confect/cli/RootDependencies";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

const provide =
  (exists: boolean) =>
  <A, E>(
    effect: Effect.Effect<
      A,
      E,
      ConfectDirectory | FileSystem.FileSystem | Path.Path
    >,
  ) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const confectDirectory = path.resolve("/project/confect");
      const services = yield* Layer.build(
        FileSystem.layerNoop({
          exists: (file) =>
            Effect.succeed(
              exists && file === path.join(confectDirectory, "dependencies.ts"),
            ),
        }),
      );
      return yield* effect.pipe(
        Effect.provideService(ConfectDirectory, {
          get: Effect.succeed(confectDirectory),
        }),
        Effect.provideContext(services),
      );
    }).pipe(Effect.scoped);

for (const { name, pathLayer } of [
  { name: "posix", pathLayer: NodePath.layerPosix },
  { name: "win32", pathLayer: NodePath.layerWin32 },
]) {
  layer(pathLayer)(`root dependencies, with ${name} paths`, (it) => {
    it.effect("finds confect/dependencies.ts only when it exists", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const present = yield* RootDependencies.discover.pipe(provide(true));
        expect(present).toEqual(
          Option.some(path.resolve("/project/confect", "dependencies.ts")),
        );
        const absent = yield* RootDependencies.discover.pipe(provide(false));
        expect(absent).toEqual(Option.none());
      }),
    );

    it.effect(
      "addresses the module relative to each generated module with a POSIX specifier",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const generated = path.resolve("/project/confect/_generated");
          const importPathFrom = (...segments: ReadonlyArray<string>) =>
            RootDependencies.importPathFrom(path.join(generated, ...segments));
          const server = yield* importPathFrom("server.ts").pipe(provide(true));
          expect(server).toEqual(Option.some("../dependencies"));
          const registry = yield* importPathFrom(
            "registeredFunctions",
            "notes.ts",
          ).pipe(provide(true));
          expect(registry).toEqual(Option.some("../../dependencies"));
          const nestedRegistry = yield* importPathFrom(
            "registeredFunctions",
            "groups",
            "notes.ts",
          ).pipe(provide(true));
          expect(nestedRegistry).toEqual(Option.some("../../../dependencies"));
          const absent = yield* importPathFrom("server.ts").pipe(
            provide(false),
          );
          expect(absent).toEqual(Option.none());
        }),
    );
  });
}
