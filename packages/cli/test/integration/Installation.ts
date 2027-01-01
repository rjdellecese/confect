import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

export class Installation extends Context.Service<
  Installation,
  { readonly modules: string }
>()("@confect/cli/test/integration/Installation") {}

/**
 * Installs the built `@confect/core` and `@confect/server`, with `effect` and
 * `convex`, into a temporary `node_modules` once per suite for `Project.link`,
 * and removes it after the last test. Projects live outside the repository, so
 * this is everything their imports resolve against.
 */
export const layer = Layer.effect(
  Installation,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const installation = yield* fs.makeTempDirectoryScoped({
      prefix: "confect-installation-",
    });
    const modules = path.join(installation, "node_modules");
    const installed = path.join(modules, "@confect");
    yield* Effect.forEach(
      ["core", "server"],
      (name) =>
        Effect.gen(function* () {
          const source = path.resolve(import.meta.dirname, "../../../", name);
          const target = path.join(installed, name);
          yield* fs.makeDirectory(target, { recursive: true });
          yield* fs.copyFile(
            path.join(source, "package.json"),
            path.join(target, "package.json"),
          );
          yield* fs.copy(path.join(source, "dist"), path.join(target, "dist"));
          yield* fs.symlink(
            path.join(source, "node_modules"),
            path.join(target, "node_modules"),
          );
        }),
      { concurrency: "unbounded" },
    );
    yield* Effect.forEach(
      ["effect", "convex"],
      (name) =>
        fs.symlink(
          path.resolve(import.meta.dirname, "../../node_modules", name),
          path.join(modules, name),
        ),
      { concurrency: "unbounded", discard: true },
    );
    return { modules };
  }),
);
