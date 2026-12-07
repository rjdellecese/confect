import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly installedModules: string;
  }
}

/**
 * Installs the built `@confect/core` and `@confect/server`, with `effect` and
 * `convex`, into a temporary `node_modules` once per run for `Project.link`,
 * and removes it after the last suite. Projects live outside the repository, so
 * this is everything their imports resolve against.
 */
export const setup = (project: TestProject) => {
  const scope = Scope.makeUnsafe();
  const close = Scope.close(scope, Exit.void);
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const installation = yield* fs
      .makeTempDirectoryScoped({ prefix: "confect-installation-" })
      .pipe(Effect.flatMap(fs.realPath));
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
    project.provide("installedModules", modules);
  }).pipe(
    Scope.provide(scope),
    Effect.onError(() => close),
    Effect.as(() => Effect.runPromise(close)),
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );
};
