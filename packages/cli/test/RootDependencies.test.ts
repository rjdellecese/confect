import { Assert, Test } from "effect/testing";
import * as RootDependencies from "@confect/cli/RootDependencies";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";

const absent: RootDependencies.Paths = {
  all: Option.none(),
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

export default Test.root("RootDependencies")(function* () {
  for (const { name, pathLayer } of [
    { name: "posix", pathLayer: NodePath.layerPosix },
    { name: "win32", pathLayer: NodePath.layerWin32 },
  ]) {
    yield* Test.suite({
      label: `root dependencies, with ${name} paths`,
      shared: pathLayer,
    })(function* () {
      yield* Test.test("finds confect/dependencies.ts only when it exists")(
        function* () {
          const path = yield* Path.Path;
          const present = yield* RootDependencies.discover.pipe(
            provide(["dependencies.ts"]),
          );
          Assert.equals(present, {
            ...absent,
            all: Option.some(
              path.resolve("/project/confect", "dependencies.ts"),
            ),
          });
          const none = yield* RootDependencies.discover.pipe(provide([]));
          Assert.equals(none, absent);
        },
      );

      yield* Test.test(
        "finds each file for one function type independently of the others",
      )(function* () {
        const path = yield* Path.Path;
        const all = yield* RootDependencies.discover.pipe(
          provide(Record.values(RootDependencies.FILENAMES)),
        );
        Assert.equals(
          all,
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
        Assert.equals(some, {
          ...absent,
          query: Option.some(
            path.resolve("/project/confect", "dependencies.query.ts"),
          ),
          nodeAction: Option.some(
            path.resolve("/project/confect", "dependencies.nodeAction.ts"),
          ),
        });
      });

      yield* Test.test(
        "addresses the module relative to each generated module with a POSIX specifier",
      )(function* () {
        const path = yield* Path.Path;
        const generated = path.resolve("/project/confect/_generated");
        const importPathsFrom = (...segments: ReadonlyArray<string>) =>
          RootDependencies.importPathsFrom(path.join(generated, ...segments));
        const server = yield* importPathsFrom("server.ts").pipe(
          provide(["dependencies.ts"]),
        );
        Assert.equals(server, {
          ...absent,
          all: Option.some("../dependencies"),
        });
        const registry = yield* importPathsFrom(
          "registeredFunctions",
          "notes.ts",
        ).pipe(provide(["dependencies.ts"]));
        Assert.equals(registry, {
          ...absent,
          all: Option.some("../../dependencies"),
        });
        const nestedRegistry = yield* importPathsFrom(
          "registeredFunctions",
          "groups",
          "notes.ts",
        ).pipe(provide(Record.values(RootDependencies.FILENAMES)));
        Assert.equals(nestedRegistry, {
          all: Option.some("../../../dependencies"),
          query: Option.some("../../../dependencies.query"),
          mutation: Option.some("../../../dependencies.mutation"),
          action: Option.some("../../../dependencies.action"),
          nodeAction: Option.some("../../../dependencies.nodeAction"),
        });
        const none = yield* importPathsFrom("server.ts").pipe(provide([]));
        Assert.equals(none, absent);
      });
    });
  }
});
