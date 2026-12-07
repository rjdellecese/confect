import * as RootDependencies from "@confect/cli/RootDependencies";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";

const absent: RootDependencies.Paths = {
  shared: Option.none(),
  query: Option.none(),
  mutation: Option.none(),
  action: Option.none(),
  nodeAction: Option.none(),
};

const provide =
  (existing: ReadonlyArray<string>) =>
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
              Array.some(
                existing,
                (filename) => file === path.join(confectDirectory, filename),
              ),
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
        const present = yield* RootDependencies.discover.pipe(
          provide(["dependencies.ts"]),
        );
        expect(present).toEqual({
          ...absent,
          shared: Option.some(
            path.resolve("/project/confect", "dependencies.ts"),
          ),
        });
        const none = yield* RootDependencies.discover.pipe(provide([]));
        expect(none).toEqual(absent);
      }),
    );

    it.effect(
      "finds each file for one kind of function independently of the others",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const all = yield* RootDependencies.discover.pipe(
            provide(Record.values(RootDependencies.FILENAMES)),
          );
          expect(all).toEqual(
            Record.map(RootDependencies.FILENAMES, (filename) =>
              Option.some(path.resolve("/project/confect", filename)),
            ),
          );
          const some = yield* RootDependencies.discover.pipe(
            provide([
              "dependencies.query.ts",
              "dependencies.nodeAction.ts",
              "dependencies.unknown.ts",
              "dependencies.nodeaction.ts",
            ]),
          );
          expect(some).toEqual({
            ...absent,
            query: Option.some(
              path.resolve("/project/confect", "dependencies.query.ts"),
            ),
            nodeAction: Option.some(
              path.resolve("/project/confect", "dependencies.nodeAction.ts"),
            ),
          });
        }),
    );

    it.effect(
      "addresses the module relative to each generated module with a POSIX specifier",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const generated = path.resolve("/project/confect/_generated");
          const importPathsFrom = (...segments: ReadonlyArray<string>) =>
            RootDependencies.importPathsFrom(path.join(generated, ...segments));
          const server = yield* importPathsFrom("server.ts").pipe(
            provide(["dependencies.ts"]),
          );
          expect(server).toEqual({
            ...absent,
            shared: Option.some("../dependencies"),
          });
          const registry = yield* importPathsFrom(
            "registeredFunctions",
            "notes.ts",
          ).pipe(provide(["dependencies.ts"]));
          expect(registry).toEqual({
            ...absent,
            shared: Option.some("../../dependencies"),
          });
          const nestedRegistry = yield* importPathsFrom(
            "registeredFunctions",
            "groups",
            "notes.ts",
          ).pipe(provide(Record.values(RootDependencies.FILENAMES)));
          expect(nestedRegistry).toEqual({
            shared: Option.some("../../../dependencies"),
            query: Option.some("../../../dependencies.query"),
            mutation: Option.some("../../../dependencies.mutation"),
            action: Option.some("../../../dependencies.action"),
            nodeAction: Option.some("../../../dependencies.nodeAction"),
          });
          const none = yield* importPathsFrom("server.ts").pipe(provide([]));
          expect(none).toEqual(absent);
        }),
    );
  });
}
