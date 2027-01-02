import * as NodeAssert from "node:assert/strict";
import { ProjectBundle } from "@confect/bundle";
import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type * as Esbuild from "esbuild";
import * as EntryBatch from "../../src/internal/EntryBatch";
import * as ModuleBundle from "../../src/internal/ModuleBundle";
import * as VirtualModules from "../../src/internal/VirtualModules";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

NodeAssert.equal(
  process.argv[2],
  process.versions.bun === undefined ? "node" : "bun",
);

await Effect.gen(function* () {
  const { packageRoot, writeFile } = yield* ProjectFixture.make;
  yield* writeFile("confect/auth.ts", `export default { issuer: "stale" };`);
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProjectForBundle(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const virtualModules = VirtualModules.fromConvexApp(
    convexApp,
    renderedConvexModules,
    () => undefined,
  );
  const authBatch = Option.getOrThrow(
    Array.findFirst(
      EntryBatch.group(EntryBatch.renderedEntries(renderedConvexModules)),
      (batch) => batch.entries[0].role === "auth",
    ),
  );
  const buildWithPlugin = (plugin: Esbuild.Plugin) =>
    ModuleBundle.fromEntryBatch(
      {
        ...virtualModules,
        plugins: (runtime) => [plugin, ...virtualModules.plugins(runtime)],
      },
      authBatch,
    );

  const interrupted = yield* Deferred.make<void>();
  const ended = yield* Deferred.make<Esbuild.BuildResult>();
  const disposed = yield* Deferred.make<void>();
  const context = yield* Effect.context<never>();
  const runPluginEffect = Effect.runPromiseWith(context);
  const staleBuild = buildWithPlugin({
    name: "edit-during-load",
    setup(build) {
      build.onLoad({ filter: /[/\\]auth\.ts$/ }, () =>
        writeFile(
          "confect/auth.ts",
          `export default { issuer: "edited" };`,
        ).pipe(
          Effect.andThen(Deferred.await(interrupted)),
          Effect.as(undefined),
          runPluginEffect,
        ),
      );
      build.onEnd((result) => {
        Deferred.doneUnsafe(ended, Effect.succeed(result));
      });
      build.onDispose(() => {
        Deferred.doneUnsafe(disposed, Effect.void);
      });
    },
  });
  const releaseLoadOnInterrupt = Effect.never.pipe(
    Effect.onInterrupt(() =>
      Deferred.succeed(interrupted, undefined).pipe(Effect.asVoid),
    ),
  );
  const prepare = Effect.gen(function* () {
    if (yield* Deferred.isDone(interrupted)) {
      const staleBuildEnded = yield* Deferred.isDone(ended);
      NodeAssert.ok(staleBuildEnded);
      const editedProject = yield* Project.discover(packageRoot);
      const projectBundle = yield* ProjectBundle.fromProject(editedProject);
      return projectBundle.root.modules;
    }
    const bundle = yield* Effect.raceFirst(staleBuild, releaseLoadOnInterrupt);
    return bundle.modules;
  });
  const firstPublication =
    yield* Deferred.make<Effect.Success<typeof prepare>>();
  const first = yield* Project.watchBuilds(prepare, (modules) =>
    Deferred.succeed(firstPublication, modules),
  ).pipe(Stream.runHead);
  const modules = first.pipe(Option.getOrThrow, Result.getOrThrow);
  const publishedModules = yield* Deferred.await(firstPublication);
  NodeAssert.equal(publishedModules, modules);
  NodeAssert.ok(
    Array.some(modules, (module) => String.includes(module.source, "edited")),
  );
  const canceled = yield* Deferred.await(ended);
  NodeAssert.deepEqual(
    Array.map(canceled.errors, ({ text }) => text),
    ["The build was canceled"],
  );
  yield* Deferred.await(disposed);

  const failedBuild = (plugin: Esbuild.Plugin) =>
    Project.watchBuilds(buildWithPlugin(plugin)).pipe(
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.flatMap(Effect.fromResult),
      Effect.flip,
    );
  const setupFailure = yield* failedBuild({
    name: "invalid-filter",
    setup(build) {
      build.onLoad({ filter: /(?=unsupported)/ }, () => undefined);
    },
  });
  NodeAssert.ok(ModuleBundle.BundlerError.is(setupFailure));
  NodeAssert.match(setupFailure.message, /unsupported/);
  const pluginFailure = yield* failedBuild({
    name: "failed-setup",
    setup() {
      NodeAssert.fail("plugin setup failed");
    },
  });
  NodeAssert.ok(ModuleBundle.ModuleBuildError.is(pluginFailure));
  NodeAssert.match(pluginFailure.message, /plugin setup failed/);
  const failedBuildDisposed = yield* Deferred.make<void>();
  const rebuildFailure = yield* failedBuild({
    name: "invalid-source",
    setup(build) {
      build.onLoad({ filter: /[/\\]auth\.ts$/ }, () => ({
        contents: "const =",
      }));
      build.onDispose(() => {
        Deferred.doneUnsafe(failedBuildDisposed, Effect.void);
      });
    },
  });
  NodeAssert.ok(ModuleBundle.ModuleBuildError.is(rebuildFailure));
  NodeAssert.equal(
    rebuildFailure.diagnostics[0].location?.file,
    "confect/auth.ts",
  );
  yield* Deferred.await(failedBuildDisposed);
}).pipe(
  Effect.timeout("20 seconds"),
  Effect.scoped,
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);
