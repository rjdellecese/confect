import { ProjectBundle } from "@confect/bundle";
import { ConfectApp, ConvexApp, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ModuleBundle from "../../src/internal/ModuleBundle";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

layer(NodeServices.layer)("ProjectBundle", (it) => {
  it.effect("groups the root separately from project-wide build inputs", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, absolutePath } =
        yield* ProjectFixture.make;
      yield* writeFile("convex/read.ts", `export const read = () => "root";`);
      const project = yield* Project.discover(packageRoot);
      const projectBundle = yield* ProjectBundle.fromProject(project);
      expect(projectBundle.root.definition.mounts).toEqual([]);
      expect(
        Array.map(projectBundle.root.modules, ({ path }) => path),
      ).toContain("read.js");
      expect(projectBundle.components).toEqual([]);
      expect(projectBundle.dependencyPaths).toContain(
        absolutePath("convex/read.ts"),
      );
      expect(projectBundle.warnings).toEqual([]);
      expect(projectBundle.options.functionsDirectory).toBe("convex");
      expect(projectBundle).not.toHaveProperty("modules");
      expect(projectBundle).not.toHaveProperty("definition");
    }),
  );
  it.effect(
    "uses checked app imports and the isolate async hooks globals",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@settings":["./settings.ts"]}}}`,
        );
        yield* writeFile(
          "confect/tsconfig.json",
          `{"compilerOptions":{"paths":{"@settings":["./wrong.ts"]}}}`,
        );
        yield* writeFile("confect/wrong.ts");
        yield* writeFile("settings.ts", `export const issuer = "checked";`);
        yield* writeFile(
          "confect/auth.ts",
          `import { issuer } from "@settings";
import { AsyncLocalStorage } from "node:async_hooks";
import { AsyncResource } from "async_hooks";
export default { issuer, AsyncLocalStorage, AsyncResource };`,
        );
        const project = yield* Project.discover(packageRoot);
        const confectApp = yield* ConfectApp.fromProject(project);
        const convexApp = yield* Effect.fromResult(
          ConvexApp.fromConfectApp(confectApp),
        );
        yield* writeFile("settings.ts", `export const issuer = "edited";`);
        const moduleBundle = yield* ModuleBundle.fromConvexApp(convexApp);
        expect(moduleBundle.modules).toHaveLength(2);
        for (const module of moduleBundle.modules) {
          yield* writeFile(`output/${module.path}`, module.source);
        }
        yield* writeFile(
          "output/check.mjs",
          `import * as NodeAssert from "node:assert/strict";
import configuration from "./auth.config.js";
NodeAssert.deepEqual(configuration, { issuer: "checked", AsyncLocalStorage: globalThis.AsyncLocalStorage, AsyncResource: globalThis.AsyncResource });`,
        );
        yield* ProjectFixture.checkCommand("node", [
          absolutePath("output/check.mjs"),
        ]);
      }),
    30_000,
  );
  it.effect.each(ProjectFixture.Runtime.literals)(
    "cancels superseded bundles and preserves watch diagnostics on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "watch.ts"),
          runtime,
        ]);
      }),
    30_000,
  );
  it.effect.each(ProjectFixture.Runtime.literals)(
    "packages handwritten functions and component graphs on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "components.ts"),
          runtime,
        ]);
      }),
    120_000,
  );
  it.effect.each(ProjectFixture.Runtime.literals)(
    "resolves generated refs used only by a handwritten query on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "handwrittenRefs.ts"),
          runtime,
        ]);
      }),
    30_000,
  );
  it.effect.each(ProjectFixture.Runtime.literals)(
    "matches filesystem entries, chunks and handler behavior when built by %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "build.ts"),
          runtime,
        ]);
      }),
    120_000,
  );
});
