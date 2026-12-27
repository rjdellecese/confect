import * as NodeAssert from "node:assert/strict";
import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ProjectFixture from "../ProjectFixture";

const runtimeExpectations = Match.value<string | undefined>(
  process.versions.bun,
).pipe(
  Match.when(undefined, () => ({
    bridgeTarget: "bridge.js",
    syncWrapper: /as sync \}/u,
  })),
  Match.when(Match.defined, () => ({
    bridgeTarget: "bun.js",
    syncWrapper: /as fallback \}/u,
  })),
  Match.exhaustive,
);

const groupSpec = `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { actionName } from "../shared/action.js?name#action";
export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({
  name: actionName, returns: () => Schema.Null
}));`;

const groupImpl = (
  groupName: string,
) => `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import spec from "./${groupName}.spec";
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, Object.keys(spec.functions)[0], () => Effect.succeed(null))),
  GroupImpl.finalize,
);`;

const marker = (name: string) => `import * as NodeFileSystem from "node:fs";
NodeFileSystem.appendFileSync(new URL("../${name}", import.meta.url), "evaluated\\n");`;

const start = Effect.fn("WatchTest.start")(function* (
  workingDirectory: string,
) {
  const events = yield* Queue.unbounded<ConvexModules.WatchEvent>();
  const watcher = yield* ConvexModules.watch(workingDirectory).pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  const next = Queue.take(events).pipe(Effect.timeout("20 seconds"));
  const ready = Effect.map(next, (event) =>
    Match.valueTags(event, {
      Ready: ({ writeResult }) => writeResult,
      Failed: ({ error }) => NodeAssert.fail(error.message),
    }),
  );
  const failed = Effect.fnUntraced(function* (
    expected: ConvexModules.WatchError["_tag"],
  ) {
    const event = yield* next;
    NodeAssert.equal(event._tag, "Failed");
    NodeAssert.equal(event.error._tag, expected, event.error.message);
  });
  return { ready, failed, stop: Fiber.interrupt(watcher) };
});

const checkFreshOutputs = Effect.fn("WatchTest.checkFreshOutputs")(function* (
  packageRoot: string,
) {
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const fileSystem = yield* FileSystem.FileSystem;
  for (const outputModule of [
    ...renderedConvexModules.modules,
    ...renderedConvexModules.helperModules,
  ]) {
    const contents = yield* fileSystem.readFileString(
      outputModule.absoluteFilePath,
    );
    NodeAssert.equal(contents, outputModule.sourceText);
  }
  return renderedConvexModules;
});

const checkFunctionsDirectory = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* fileSystem.remove(absolutePath("convex"));
  yield* writeFile("shared/action.ts", `export const actionName = "send";`);
  yield* writeFile(
    "confect/jobs.spec.ts",
    `${marker("evaluations")}\n${groupSpec}`,
  );
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("ReadError");
  const evaluated = fileSystem.exists(absolutePath("evaluations"));
  const evaluatedBeforeRepair = yield* evaluated;
  NodeAssert.equal(evaluatedBeforeRepair, false);
  yield* fileSystem.makeDirectory(absolutePath("convex"));
  yield* ready;
  const evaluatedAfterRepair = yield* evaluated;
  NodeAssert.equal(evaluatedAfterRepair, true);
  yield* stop;
});

const checkLinkedAuth = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  const policy = `export default { providers: [] };`;
  yield* writeFile("confect/auth.ts", policy);
  yield* writeFile("policy.ts", policy);
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* ready;
  const readAuth = fileSystem.readFileString(
    absolutePath("convex/auth.config.ts"),
  );
  const generatedAuth = yield* readAuth;
  const authPath = absolutePath("confect/auth.ts");
  const linkPath = absolutePath("linked.ts");
  yield* fileSystem.symlink(absolutePath("policy.ts"), linkPath);
  yield* fileSystem.rename(linkPath, authPath);
  yield* failed("UnsupportedSourceEntryError");
  const retainedAuth = yield* readAuth;
  NodeAssert.equal(retainedAuth, generatedAuth);
  yield* fileSystem.rename(absolutePath("policy.ts"), authPath);
  yield* ready;
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkNewAuthAfterReadFailure = Effect.gen(function* () {
  for (const mode of ["generation", "direct"] as const) {
    const { packageRoot, absolutePath, fileSystem, writeFile } =
      yield* ProjectFixture.make;
    const confectDirectory = absolutePath("confect");
    const movedDirectory = absolutePath("moved");
    const interrupted = yield* Deferred.make<void>();
    const realPath = Effect.fnUntraced(function* (path: string) {
      if (
        path === confectDirectory &&
        (yield* Deferred.succeed(interrupted, undefined))
      ) {
        yield* fileSystem.rename(confectDirectory, movedDirectory);
        return yield* fileSystem
          .realPath(path)
          .pipe(
            Effect.ensuring(
              fileSystem
                .rename(movedDirectory, confectDirectory)
                .pipe(Effect.orDie),
            ),
          );
      }
      return yield* fileSystem.realPath(path);
    });
    const watcher =
      mode === "generation"
        ? ConvexModules.watch(packageRoot).pipe(
            Stream.map((event) =>
              event._tag === "Failed" ? event.error._tag : "Ready",
            ),
          )
        : Project.discover(packageRoot).pipe(
            Project.watchBuilds,
            Stream.map((result) =>
              Result.isFailure(result) ? result.failure._tag : "Ready",
            ),
          );
    const events = yield* watcher.pipe(
      Stream.take(2),
      Stream.tap((event) =>
        event === "ReadError"
          ? writeFile("confect/auth.ts", `export default { providers: [] };`)
          : Effect.void,
      ),
      Stream.runCollect,
      Effect.updateService(FileSystem.FileSystem, (service) => ({
        ...service,
        realPath,
      })),
      Effect.timeout("20 seconds"),
    );
    NodeAssert.deepEqual(events, ["ReadError", "Ready"], mode);
  }
});

const checkRepairedAuthDuringDiscovery = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  const authPath = absolutePath("confect/auth.ts");
  yield* writeFile("confect/auth.ts", `export default { providers: [] };`);
  const generation = ConvexModules.watch(packageRoot).pipe(
    Stream.map((event) => event._tag === "Ready"),
  );
  const direct = Project.discover(packageRoot).pipe(
    Project.watchBuilds,
    Stream.map(Result.isSuccess),
  );
  for (const watcher of [generation, direct]) {
    const scannedFunctions = yield* Deferred.make<void>();
    const replacedAuth = yield* Deferred.make<void>();
    yield* writeFile("replacement.ts", `export default { providers: [] };`);
    yield* fileSystem.symlink(
      absolutePath("replacement.ts"),
      absolutePath("link.ts"),
    );
    const readDirectoryEntries = Effect.fnUntraced(function* (
      directory: string,
    ) {
      if (directory === absolutePath("convex")) {
        yield* Deferred.succeed(scannedFunctions, undefined);
      }
      if (
        directory === absolutePath("confect") &&
        (yield* Deferred.isDone(scannedFunctions)) &&
        (yield* Deferred.succeed(replacedAuth, undefined))
      ) {
        yield* fileSystem.rename(absolutePath("link.ts"), authPath);
        const linkedEntries = yield* fileSystem.readDirectoryEntries(directory);
        yield* fileSystem.rename(absolutePath("replacement.ts"), authPath);
        return linkedEntries;
      }
      return yield* fileSystem.readDirectoryEntries(directory);
    });
    const first = yield* watcher.pipe(
      Stream.runHead,
      Effect.updateService(FileSystem.FileSystem, (service) => ({
        ...service,
        readDirectoryEntries,
      })),
      Effect.timeout("20 seconds"),
    );
    const repaired = yield* Deferred.isDone(replacedAuth);
    NodeAssert.equal(repaired, true);
    NodeAssert.deepEqual(first, Option.some(true));
  }
});

const checkMissingWorkingDirectory = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* fileSystem.remove(absolutePath("confect"));
  const { ready, failed, stop } = yield* start(absolutePath("confect"));
  yield* failed("ReadError");
  yield* writeFile("shared/action.ts", `export const actionName = "send";`);
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* failed("MissingSiblingError");
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  yield* ready;
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkSelfReference = Effect.gen(function* () {
  const { packageRoot, writeFile } = yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","name":"app","exports":{"./bridge":{"bun":"./bun.js","import":"./bridge.js"}}}`,
  );
  yield* writeFile(
    "confect/jobs.spec.ts",
    String.replace(groupSpec, "../shared/action.js?name#action", "app/bridge"),
  );
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("UnresolvedImportError");
  yield* writeFile(
    runtimeExpectations.bridgeTarget,
    `export const actionName = "send";`,
  );
  yield* ready;
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkConditionalExports = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"type":"module","name":"app","exports":{
      "./addons":{"node-addons":"./addons.js","default":"./fallback.js"},
      "./sync":{"module-sync":"./sync.js","default":"./fallback.js"}
    }}`,
  );
  yield* writeFile("fallback.js", `export const actionName = "fallback";`);
  yield* writeFile("sync.js", `export const actionName = "sync";`);
  yield* writeFile(
    "confect/jobs.spec.ts",
    String.replace(groupSpec, "../shared/action.js?name#action", "app/addons"),
  );
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("UnresolvedImportError");
  yield* writeFile("addons.js", `export const actionName = "addons";`);
  yield* ready;
  const wrapper = fileSystem.readFileString(absolutePath("convex/jobs.ts"));
  const addonsWrapper = yield* wrapper;
  NodeAssert.match(addonsWrapper, /as addons \}/u);
  yield* checkFreshOutputs(packageRoot);
  yield* writeFile(
    "confect/jobs.spec.ts",
    String.replace(groupSpec, "../shared/action.js?name#action", "app/sync"),
  );
  yield* ready;
  const syncWrapper = yield* wrapper;
  NodeAssert.match(syncWrapper, runtimeExpectations.syncWrapper);
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const cycleSpec = (binding: "x" | "y") =>
  String.replace(
    groupSpec,
    `import { actionName } from "../shared/action.js?name#action"`,
    `import { ${binding} as actionName } from "../shared/${binding}.js"`,
  );

const checkImportCycle = Effect.gen(function* () {
  const { packageRoot, writeFile } = yield* ProjectFixture.make;
  yield* writeFile(
    "shared/x.js",
    `import { y } from "./y.js"; export var x = y ?? "alpha";`,
  );
  yield* writeFile(
    "shared/y.js",
    `import { x } from "./x.js"; export var y = x ?? "beta";`,
  );
  yield* writeFile("confect/a.spec.ts", cycleSpec("x"));
  yield* writeFile("confect/a.impl.ts", groupImpl("a"));
  yield* writeFile("confect/b.spec.ts", cycleSpec("y"));
  yield* writeFile("confect/b.impl.ts", groupImpl("b"));
  const { ready, stop } = yield* start(packageRoot);
  yield* ready;
  yield* writeFile(
    "confect/b.spec.ts",
    `${cycleSpec("y")}\nexport const revision = 1;`,
  );
  const edit = yield* ready;
  yield* checkFreshOutputs(packageRoot);
  NodeAssert.deepEqual(edit.writtenFilePaths, []);
  yield* stop;
});

const checkRestoredTimestamp = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  const actionPath = absolutePath("shared/action.ts");
  const past = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
  const restoreTimestamp = fileSystem.utimes(actionPath, past, past);
  const stat = fileSystem.stat(actionPath);
  yield* writeFile("shared/action.ts", `export const actionName = "send";`);
  yield* restoreTimestamp;
  const initial = yield* stat;
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const { ready, stop } = yield* start(packageRoot);
  yield* ready;
  yield* writeFile("shared/action.ts", `export const actionName = "ship";`);
  yield* restoreTimestamp;
  const replacement = yield* stat;
  NodeAssert.deepEqual(initial.mtime, replacement.mtime);
  NodeAssert.equal(initial.size, replacement.size);
  NodeAssert.deepEqual(initial.ino, replacement.ino);
  const edit = yield* ready;
  NodeAssert.ok(
    Array.contains(edit.writtenFilePaths, absolutePath("convex/jobs.ts")),
  );
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkExportedComponentTypes = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "package.json",
    `{"name":"app","type":"module","exports":{
    "./child/convex.config":"./child/convex.config.js",
    "./child/_generated/component.js":{"types":"./types/child.d.ts"}
  }}`,
  );
  yield* writeFile(
    "child/convex.config.js",
    `import { defineComponent } from "convex/server";
export default defineComponent("child");`,
  );
  yield* writeFile(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
import child from "app/child/convex.config";
const app = defineApp();
app.use(child);
export default app;`,
  );
  const typeSource = `export type ComponentApi<Name> = Name;`;
  yield* writeFile("types/child.d.ts", typeSource);
  const { ready, stop } = yield* start(packageRoot);
  yield* ready;
  const componentsPath = absolutePath("confect/_generated/components.ts");
  const components = fileSystem.readFileString(componentsPath);
  const initial = yield* components;
  NodeAssert.match(initial, /ComponentApi<"child">/u);
  yield* fileSystem.remove(absolutePath("types/child.d.ts"));
  const removed = yield* ready;
  NodeAssert.deepEqual(removed.writtenFilePaths, [componentsPath]);
  yield* checkFreshOutputs(packageRoot);
  yield* writeFile("types/child.d.ts", typeSource);
  const restored = yield* ready;
  NodeAssert.deepEqual(restored.writtenFilePaths, [componentsPath]);
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkOutputRecovery = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile("shared/action.ts", `export const actionName = "send";`);
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* writeFile(
    "confect/jobs.impl.ts",
    `${groupImpl("jobs")}\n${marker("attempts")}`,
  );
  yield* writeFile("convex/jobs.ts", `export const conflict = true;`);
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("ModuleConflictError");
  const wrapperPath = absolutePath("convex/jobs.ts");
  yield* fileSystem.remove(wrapperPath);
  const recovered = yield* ready;
  NodeAssert.ok(Array.contains(recovered.writtenFilePaths, wrapperPath));
  const attempts = yield* fileSystem.readFileString(absolutePath("attempts"));
  NodeAssert.equal(attempts, "evaluated\nevaluated\n");
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkSupersededHelperConflict = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile("shared/action.ts", `export const actionName = "send";`);
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const initial = yield* start(packageRoot);
  yield* initial.ready;
  yield* initial.stop;
  const helperPath = absolutePath("confect/_generated/server.ts");
  const original = yield* fileSystem.readFile(helperPath);
  yield* fileSystem.writeFileString(helperPath, "edited helper");
  yield* writeFile("confect/jobs.impl.ts", "export default {};");
  const conflictRead = yield* Deferred.make<void>();
  const resumePreflight = yield* Deferred.make<void>();
  const { ready, stop } = yield* start(packageRoot).pipe(
    Effect.updateService(FileSystem.FileSystem, (service) => ({
      ...service,
      readFile: (filePath) =>
        service
          .readFile(filePath)
          .pipe(
            Effect.tap(() =>
              filePath === helperPath
                ? Deferred.succeed(conflictRead, undefined).pipe(
                    Effect.andThen(Deferred.await(resumePreflight)),
                  )
                : Effect.void,
            ),
          ),
    })),
  );
  yield* Deferred.await(conflictRead).pipe(Effect.timeout("20 seconds"));
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  yield* fileSystem.writeFile(helperPath, original);
  yield* Deferred.succeed(resumePreflight, undefined);
  const recovered = yield* ready;
  NodeAssert.deepEqual(recovered.writtenFilePaths, []);
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkNestedSiblingRecovery = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile("confect/billing.ts", `export const actionName = "send";`);
  yield* writeFile(
    "confect/jobs.spec.ts",
    String.replace(groupSpec, "../shared/action.js?name#action", "./billing"),
  );
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* ready;
  yield* writeFile(
    "staged/invoice.spec.ts",
    String.replace(
      groupSpec,
      "../shared/action.js?name#action",
      "../billing.ts",
    ),
  );
  yield* fileSystem.rename(
    absolutePath("staged"),
    absolutePath("confect/billing"),
  );
  yield* failed("MissingSiblingError");
  yield* writeFile(
    "confect/billing/invoice.impl.ts",
    String.replace(groupImpl("invoice"), "./_generated/", "../_generated/"),
  );
  const recovered = yield* ready;
  NodeAssert.ok(
    Array.contains(
      recovered.writtenFilePaths,
      absolutePath("convex/billing/invoice.ts"),
    ),
  );
  yield* checkFreshOutputs(packageRoot);
  yield* stop;
});

const checkMounts = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile("shared/action.js", `export const actionName = "send";`);
  yield* writeFile("shared/action.ts", `export const actionName = "retry";`);
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  yield* writeFile(
    "child/convex.config.ts",
    `import { defineComponent } from "convex/server";
export default defineComponent("child");`,
  );
  const definitionSource = `import { defineApp } from "convex/server";
import child from "../child/convex.config";
import { actionName } from "../shared/action.js";
const app = defineApp();
app.use(child, { name: actionName });
export default app;`;
  yield* writeFile("convex/convex.config.ts", definitionSource);
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* ready;
  const componentsPath = absolutePath("confect/_generated/components.ts");
  const components = fileSystem.readFileString(componentsPath);
  const initialComponents = yield* components;
  NodeAssert.match(initialComponents, /"send":/u);
  yield* writeFile("confect/app.ts");
  yield* failed("ApplicationDefinitionConflictError");
  yield* fileSystem.remove(absolutePath("convex/convex.config.ts"));
  yield* failed("ApplicationDefinitionError");
  const unchanged = yield* components;
  NodeAssert.equal(unchanged, initialComponents);
  const configPath = absolutePath("convex/convex.config.ts");
  const manifestPath = absolutePath("confect/_generated/.confect-outputs.json");
  const configExists = fileSystem.exists(configPath);
  const beforeRepair = yield* configExists;
  NodeAssert.equal(beforeRepair, false);
  yield* writeFile(
    "confect/app.ts",
    `${marker("app-evaluations")}\n${definitionSource}`,
  );
  const generated = yield* ready;
  NodeAssert.deepEqual(generated.writtenFilePaths, [configPath]);
  const evaluations = yield* fileSystem.readFileString(
    absolutePath("app-evaluations"),
  );
  NodeAssert.equal(evaluations, "evaluated\n");
  const generatedConfig = yield* fileSystem.readFileString(configPath);
  NodeAssert.match(generatedConfig, /from "\.\.\/child\/convex\.config"/u);
  for (const shadow of [
    "confect/app.tsx",
    "confect/app",
    "child/convex.config.tsx",
  ]) {
    yield* writeFile(shadow);
    yield* failed("ModuleConflictError");
    yield* fileSystem.remove(absolutePath(shadow));
    const recovered = yield* ready;
    NodeAssert.deepEqual(recovered.writtenFilePaths, []);
  }
  yield* fileSystem.rename(manifestPath, absolutePath("saved.json"));
  yield* failed("ApplicationDefinitionConflictError");
  yield* fileSystem.rename(absolutePath("saved.json"), manifestPath);
  const restored = yield* ready;
  NodeAssert.deepEqual(restored.writtenFilePaths, []);
  yield* fileSystem.writeFileString(configPath, "export default {};");
  yield* failed("ModifiedOutputError");
  yield* fileSystem.writeFileString(configPath, generatedConfig);
  yield* ready;
  yield* writeFile(
    "confect/app.ts",
    `import { defineApp } from "convex/server"; export default defineApp();`,
  );
  const updated = yield* ready;
  NodeAssert.ok(Array.contains(updated.writtenFilePaths, configPath));
  const updatedConfig = yield* fileSystem.readFileString(configPath);
  NodeAssert.doesNotMatch(updatedConfig, /child/u);
  yield* fileSystem.remove(absolutePath("confect/app.ts"));
  const removedConfig = yield* ready;
  NodeAssert.deepEqual(removedConfig.removedFilePaths, [configPath]);
  const afterRemoval = yield* configExists;
  NodeAssert.equal(afterRemoval, false);
  const noMounts = yield* components;
  NodeAssert.doesNotMatch(noMounts, /"send":/u);
  yield* writeFile("convex/convex.config.ts", definitionSource);
  yield* ready;
  const recovered = yield* components;
  NodeAssert.equal(recovered, initialComponents);
  yield* fileSystem.remove(absolutePath("shared/action.js"));
  yield* ready;
  const fallbackComponents = yield* components;
  NodeAssert.match(fallbackComponents, /"retry":/u);
  yield* checkFreshOutputs(packageRoot);
  for (const extension of ["d.ts", "ts"]) {
    const componentFile = `child/_generated/component.${extension}`;
    yield* writeFile(componentFile, `export type ComponentApi<Name> = Name;`);
    const added = yield* ready;
    NodeAssert.deepEqual(added.writtenFilePaths, [componentsPath]);
    const typedComponents = yield* components;
    NodeAssert.match(typedComponents, /ComponentApi<"retry">/u);
    yield* checkFreshOutputs(packageRoot);
    yield* fileSystem.remove(absolutePath(componentFile));
    const removed = yield* ready;
    NodeAssert.deepEqual(removed.writtenFilePaths, [componentsPath]);
    const genericComponents = yield* components;
    NodeAssert.doesNotMatch(genericComponents, /ComponentApi/u);
    yield* checkFreshOutputs(packageRoot);
  }
  yield* stop;
});

const checkMissingSources = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* fileSystem.remove(absolutePath("confect"));
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("ReadError");
  yield* writeFile("shared/action.ts", `export const actionName = "dispatch";`);
  yield* writeFile("shared/declaration.ts", `export default {};`);
  yield* writeFile(
    "confect/jobs.spec.ts",
    `export {default} from "../shared/declaration";`,
  );
  yield* failed("InvalidExportError");
  yield* writeFile("shared/declaration.ts", groupSpec);
  yield* failed("MissingSiblingError");
  const hasRefs = yield* fileSystem.exists(
    absolutePath("confect/_generated/refs.ts"),
  );
  const hasDeploymentSchema = yield* fileSystem.exists(
    absolutePath("confect/_generated/convexSchema.ts"),
  );
  NodeAssert.ok(hasRefs);
  NodeAssert.equal(hasDeploymentSchema, false);
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  yield* ready;
  const wrapper = yield* fileSystem.readFileString(
    absolutePath("convex/jobs.ts"),
  );
  NodeAssert.match(wrapper, /as dispatch \}/u);
  yield* writeFile(
    "confect/jobs/retry.spec.ts",
    String.replace(groupSpec, "../shared/", "../../shared/"),
  );
  const retryImpl = String.replace(
    groupImpl("retry"),
    "./_generated/",
    "../_generated/",
  );
  yield* writeFile("confect/jobs/retry.impl.ts", retryImpl);
  yield* ready;
  yield* writeFile("shared/revision.ts", `export const revision = 1;`);
  for (const [filePath, sourceText] of [
    ["confect/jobs/retry.impl.ts", `${retryImpl}\nexport const revision = 1;`],
    [
      "confect/jobs/retry.impl.ts",
      `${retryImpl}\nimport "../../shared/revision";`,
    ],
    ["shared/revision.ts", `export const revision = 2;`],
  ] as const) {
    yield* writeFile(filePath, sourceText);
    const nestedEdit = yield* ready;
    NodeAssert.deepEqual(nestedEdit.writtenFilePaths, []);
    NodeAssert.deepEqual(nestedEdit.removedFilePaths, []);
    yield* checkFreshOutputs(packageRoot);
  }
  yield* writeFile(
    "confect/jobs.spec.ts",
    String.replace(groupSpec, "name: actionName", `name: "retry"`),
  );
  yield* failed("RefsLoadError");
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* ready;
  yield* stop;
});

const checkRecovery = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  const schemaPath = absolutePath("functions/schema.ts");
  const wrapperPath = absolutePath("functions/jobs.ts");
  const schemaTime = fileSystem
    .stat(schemaPath)
    .pipe(Effect.map(({ mtime }) => Option.getOrThrow(mtime).getTime()));
  const past = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
  const resetSchemaTime = fileSystem.utimes(schemaPath, past, past);
  yield* writeFile("convex.json", '{"functions":"functions"}');
  yield* writeFile("functions/manual.ts", "export const manual = true;");
  yield* writeFile("functions/_generated/api.js", "export const api = {};");
  yield* writeFile("shared/action.ts", `export { actionName } from "./value";`);
  yield* writeFile("shared/value.ts", `export const actionName = "send";`);
  yield* writeFile("confect/jobs.spec.ts", groupSpec);
  yield* writeFile(
    "confect/jobs.impl.ts",
    `import spec from "./jobs.spec"; export default spec;`,
  );
  const { ready, failed, stop } = yield* start(packageRoot);
  yield* failed("InvalidImplError");
  const hasServer = yield* fileSystem.exists(
    absolutePath("confect/_generated/server.ts"),
  );
  const hasSchema = yield* fileSystem.exists(schemaPath);
  const hasWrapper = yield* fileSystem.exists(wrapperPath);
  NodeAssert.ok(hasServer);
  NodeAssert.equal(hasSchema, false);
  NodeAssert.equal(hasWrapper, false);
  yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
  const initial = yield* ready;
  NodeAssert.ok(Array.contains(initial.writtenFilePaths, schemaPath));
  NodeAssert.ok(
    !Array.contains(
      initial.writtenFilePaths,
      absolutePath("confect/_generated/server.ts"),
    ),
  );
  yield* resetSchemaTime;
  yield* writeFile(
    "confect/jobs.impl.ts",
    `${groupImpl("jobs")}\nexport const revision = 1;`,
  );
  const ordinary = yield* ready;
  NodeAssert.deepEqual(ordinary.writtenFilePaths, []);
  NodeAssert.deepEqual(ordinary.removedFilePaths, []);
  const ordinaryTime = yield* schemaTime;
  NodeAssert.equal(ordinaryTime, 1000);
  yield* writeFile("shared/value.ts", "export const actionName = ;");
  yield* failed("ModuleReadError");
  const failedTime = yield* schemaTime;
  NodeAssert.equal(failedTime, 1000);
  yield* writeFile(
    "shared/value.ts",
    `export { actionName } from "./missing";`,
  );
  yield* failed("UnresolvedImportError");
  yield* writeFile("shared/missing.ts", `export const actionName = "send";`);
  const repaired = yield* ready;
  NodeAssert.deepEqual(repaired.writtenFilePaths, []);
  const recoveryTime = yield* schemaTime;
  NodeAssert.ok(recoveryTime > 1000);
  yield* resetSchemaTime;
  yield* writeFile(
    "shared/missing.ts",
    `throw new Error("failed import"); export const actionName = "bad";`,
  );
  yield* failed("ImportError");
  yield* writeFile("shared/missing.ts", `export const actionName = "deliver";`);
  yield* ready;
  const repairedWrapper = yield* fileSystem.readFileString(wrapperPath);
  NodeAssert.match(repairedWrapper, /as deliver \}/u);
  yield* resetSchemaTime;
  for (const name of ["first", "second"]) {
    yield* writeFile(
      "shared/replacement.tmp",
      `export const actionName = "${name}";`,
    );
    yield* fileSystem.rename(
      absolutePath("shared/replacement.tmp"),
      absolutePath("shared/missing.ts"),
    );
    const changes = yield* ready;
    NodeAssert.ok(Array.contains(changes.writtenFilePaths, wrapperPath));
    const wrapper = yield* fileSystem.readFileString(wrapperPath);
    const replacementTime = yield* schemaTime;
    NodeAssert.ok(String.includes(wrapper, `as ${name} }`));
    NodeAssert.equal(replacementTime, 1000);
  }
  yield* writeFile("confect/crons.ts", "export default {};");
  yield* ready;
  yield* fileSystem.remove(absolutePath("confect/jobs.impl.ts"));
  yield* failed("MissingSiblingError");
  yield* fileSystem.remove(absolutePath("confect/crons.ts"));
  yield* writeFile(
    "confect/tables/messages.ts",
    `import { Table } from "@confect/core"; export default Table.make(() => ({}));`,
  );
  yield* failed("MissingSiblingError");
  const hasTable = yield* fileSystem.exists(
    absolutePath("confect/_generated/tables/messages.ts"),
  );
  const hasCrons = yield* fileSystem.exists(absolutePath("functions/crons.ts"));
  NodeAssert.ok(hasTable);
  NodeAssert.ok(hasCrons);
  yield* fileSystem.remove(absolutePath("confect/tables/messages.ts"));
  yield* failed("MissingSiblingError");
  const hasStaleTable = yield* fileSystem.exists(
    absolutePath("confect/_generated/tables/messages.ts"),
  );
  NodeAssert.equal(hasStaleTable, false);
  yield* fileSystem.rename(
    absolutePath("confect/jobs.spec.ts"),
    absolutePath("confect/tasks.spec.ts"),
  );
  yield* writeFile("confect/tasks.impl.ts", groupImpl("tasks"));
  const renamed = yield* ready;
  NodeAssert.ok(Array.contains(renamed.removedFilePaths, wrapperPath));
  NodeAssert.ok(
    Array.contains(
      renamed.removedFilePaths,
      absolutePath("functions/crons.ts"),
    ),
  );
  const hasTasks = yield* fileSystem.exists(absolutePath("functions/tasks.ts"));
  NodeAssert.ok(hasTasks);
  yield* stop;
  yield* resetSchemaTime;
  const restarted = yield* start(packageRoot);
  const unchanged = yield* restarted.ready;
  NodeAssert.deepEqual(unchanged.writtenFilePaths, []);
  const restartTime = yield* schemaTime;
  NodeAssert.ok(restartTime > 1000);
  yield* restarted.stop;
  const renderedConvexModules = yield* checkFreshOutputs(packageRoot);
  const fresh = yield* ConvexModules.write(renderedConvexModules);
  NodeAssert.deepEqual(fresh.writtenFilePaths, []);
  NodeAssert.deepEqual(fresh.removedFilePaths, []);
  const manual = yield* fileSystem.readFileString(
    absolutePath("functions/manual.ts"),
  );
  const sdk = yield* fileSystem.readFileString(
    absolutePath("functions/_generated/api.js"),
  );
  NodeAssert.equal(manual, "export const manual = true;");
  NodeAssert.equal(sdk, "export const api = {};");
});

const checkEvaluationLifetime = Effect.fn("WatchTest.checkEvaluationLifetime")(
  function* (unrelatedGroups: number) {
    const { packageRoot, absolutePath, fileSystem, writeFile } =
      yield* ProjectFixture.make;
    yield* writeFile(
      "convex/convex.config.ts",
      `import {defineApp} from "convex/server";
${marker("configurations")}
export default defineApp();`,
    );
    yield* writeFile("shared/action.ts", `export const actionName = "send";`);
    yield* writeFile("confect/jobs.spec.ts", groupSpec);
    const blocked = (name: string) => `${groupImpl("jobs")}\n${marker(name)}
while (true) {}`;
    const awaitMarker = (name: string) =>
      fileSystem.exists(absolutePath(name)).pipe(
        Effect.repeat({
          schedule: Schedule.spaced("20 millis"),
          until: Boolean,
        }),
        Effect.timeout("20 seconds"),
      );
    yield* writeFile("confect/jobs.impl.ts", blocked("blocked"));
    for (const index of Array.range(1, unrelatedGroups)) {
      const name = `other${index}`;
      yield* writeFile(
        `confect/${name}.spec.ts`,
        `${groupSpec}\n${marker("unrelatedSpecs")}`,
      );
      yield* writeFile(
        `confect/${name}.impl.ts`,
        `${groupImpl(name)}\n${marker("unrelated")}`,
      );
    }
    const { ready, stop } = yield* start(packageRoot);
    yield* awaitMarker("blocked");
    yield* writeFile("shared/action.ts", `export const actionName = "latest";`);
    yield* writeFile("confect/jobs.impl.ts", groupImpl("jobs"));
    yield* ready;
    const wrapper = yield* fileSystem.readFileString(
      absolutePath("convex/jobs.ts"),
    );
    NodeAssert.match(wrapper, /as latest \}/u);
    const startupDeclarations = yield* fileSystem.readFileString(
      absolutePath("unrelatedSpecs"),
    );
    const startupConfigurations = yield* fileSystem.readFileString(
      absolutePath("configurations"),
    );
    for (const revision of [1, 2, 3]) {
      yield* writeFile(
        "confect/jobs.impl.ts",
        `${groupImpl("jobs")}\n${marker(`revision${revision}`)}`,
      );
      const changes = yield* ready;
      NodeAssert.deepEqual(changes.writtenFilePaths, []);
      const evaluations = yield* fileSystem.readFileString(
        absolutePath(`revision${revision}`),
      );
      NodeAssert.equal(evaluations, "evaluated\n");
    }
    for (const revision of [1, 2]) {
      const actionName = `changed${revision}`;
      yield* writeFile(
        "confect/jobs.spec.ts.tmp",
        String.replace(groupSpec, "name: actionName", `name: "${actionName}"`),
      );
      yield* fileSystem.rename(
        absolutePath("confect/jobs.spec.ts.tmp"),
        absolutePath("confect/jobs.spec.ts"),
      );
      const changes = yield* ready;
      NodeAssert.deepEqual(changes.writtenFilePaths, [
        absolutePath("convex/jobs.ts"),
      ]);
      const changedWrapper = yield* fileSystem.readFileString(
        absolutePath("convex/jobs.ts"),
      );
      NodeAssert.ok(String.includes(changedWrapper, `as ${actionName} }`));
    }
    const unrelated = yield* fileSystem.readFileString(
      absolutePath("unrelated"),
    );
    NodeAssert.equal(unrelated, String.repeat("evaluated\n", unrelatedGroups));
    const declarations = yield* fileSystem.readFileString(
      absolutePath("unrelatedSpecs"),
    );
    const configurations = yield* fileSystem.readFileString(
      absolutePath("configurations"),
    );
    NodeAssert.equal(declarations, startupDeclarations);
    NodeAssert.equal(configurations, startupConfigurations);
    yield* writeFile("confect/jobs.impl.ts", blocked("shutdown"));
    yield* awaitMarker("shutdown");
    yield* stop;
  },
);

await Effect.runPromise(
  Effect.gen(function* () {
    yield* Effect.scoped(checkNewAuthAfterReadFailure);
    yield* Effect.scoped(checkFunctionsDirectory);
    yield* Effect.scoped(checkRepairedAuthDuringDiscovery);
    yield* Effect.scoped(checkLinkedAuth);
    yield* Effect.scoped(checkMissingWorkingDirectory);
    yield* Effect.scoped(checkConditionalExports);
    yield* Effect.scoped(checkImportCycle);
    yield* Effect.scoped(checkExportedComponentTypes);
    yield* Effect.scoped(checkRestoredTimestamp);
    yield* Effect.scoped(checkSelfReference);
    yield* Effect.scoped(checkOutputRecovery);
    yield* Effect.scoped(checkSupersededHelperConflict);
    yield* Effect.scoped(checkNestedSiblingRecovery);
    yield* Effect.scoped(checkMounts);
    yield* Effect.scoped(checkMissingSources);
    yield* Effect.scoped(checkRecovery);
    for (const count of [1, 8]) {
      yield* Effect.scoped(checkEvaluationLifetime(count));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
