import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as WatchBatch from "../../src/internal/WatchBatch";
import * as WatchInputs from "../../src/internal/WatchInputs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, layer, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import * as ProjectFixture from "../ProjectFixture";

const load = (packageRoot: string, fromProject = ConfectApp.fromProject) =>
  Project.discover(packageRoot).pipe(Effect.flatMap(fromProject));

const plan = (packageRoot: string, fromProject = ConfectApp.fromProject) =>
  load(packageRoot, fromProject).pipe(
    Effect.flatMap((confectApp) =>
      Effect.fromResult(ConvexApp.fromConfectApp(confectApp)),
    ),
  );

const renderConvexModules = (packageRoot: string) =>
  Effect.map(plan(packageRoot), ConvexModules.fromConvexApp);

const relativeManifestPath = "confect/_generated/.confect-outputs.json";
const jobsTableSource = `import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`;
const InstallationOperation = Schema.Literals(["link", "rename"]);

const makeCleanupFixture = Effect.fn("ConvexModulesTest.makeCleanupFixture")(
  function* (operation: typeof InstallationOperation.Type) {
    const { fileSystem, packageRoot, absolutePath, writeFile } =
      yield* ProjectFixture.make;
    yield* Match.value(operation).pipe(
      Match.when("link", () => Effect.void),
      Match.when("rename", () =>
        renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        ),
      ),
      Match.exhaustive,
    );
    yield* writeFile("confect/tables/jobs.ts", jobsTableSource);
    const renderedConvexModules = yield* renderConvexModules(packageRoot);
    const firstHelperModule = renderedConvexModules.helperModules[0];
    const installFile = vi.fn<(typeof fileSystem)[typeof operation]>(
      fileSystem[operation],
    );
    const checkRecovery = Effect.gen(function* () {
      expect(
        Array.filter(
          installFile.mock.calls,
          ([, destination]) =>
            destination === firstHelperModule.absoluteFilePath,
        ),
      ).toHaveLength(1);
      const installedSourceText = yield* fileSystem.readFileString(
        firstHelperModule.absoluteFilePath,
      );
      expect(installedSourceText).toBe(firstHelperModule.sourceText);
      const tableFilePath = absolutePath("confect/_generated/tables/jobs.ts");
      const tableFileExists = yield* fileSystem.exists(tableFilePath);
      expect(tableFileExists).toBe(false);
      const reloadedConvexModules = yield* renderConvexModules(packageRoot);
      const recoveryWrite = yield* ConvexModules.write(reloadedConvexModules);
      expect(recoveryWrite.writtenFilePaths).not.toContain(
        firstHelperModule.absoluteFilePath,
      );
      expect(recoveryWrite.writtenFilePaths).toContain(tableFilePath);
      const repeatedWrite = yield* ConvexModules.write(reloadedConvexModules);
      expect(repeatedWrite.writtenFilePaths).toEqual([]);
    });
    const writeWithCleanup = (
      cleanup: (directory: string) => Effect.Effect<void>,
    ) =>
      ConvexModules.write(renderedConvexModules).pipe(
        Effect.updateService(FileSystem.FileSystem, (service) => ({
          ...service,
          [operation]: installFile,
          makeTempDirectoryScoped: (options) =>
            service
              .makeTempDirectoryScoped(options)
              .pipe(
                Effect.tap((directory) =>
                  Effect.addFinalizer(() => cleanup(directory)),
                ),
              ),
        })),
      );
    return { writeWithCleanup, checkRecovery };
  },
);

const failInstallation = (destinationPath: string) =>
  Effect.updateService(FileSystem.FileSystem, (service) => ({
    ...service,
    link: (source, destination) =>
      destination === destinationPath
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "link",
              pathOrDescriptor: destination,
            }),
          )
        : service.link(source, destination),
  }));

const makeGroupFixture = Effect.fn("ConvexModulesTest.makeGroupFixture")(
  function* (groupName: string, functionName = "run") {
    const fixture = yield* ProjectFixture.make;
    const segments = String.split(groupName, "/");
    const groupStem = Array.lastNonEmpty(segments);
    const prefix =
      segments.length === 1 ? "./" : String.repeat("../", segments.length - 1);
    yield* fixture.writeFile(
      `confect/${groupName}.spec.ts`,
      `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make({ experimental_reuseContext: true })
  .addFunction(FunctionSpec.publicAction({ name: "${functionName}", returns: () => Schema.Null }));`,
    );
    yield* fixture.writeFile(
      `confect/${groupName}.impl.ts`,
      `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "${prefix}_generated/server";
import groupSpec from "./${groupStem}.spec";
export default GroupImpl.make(groupSpec).pipe(
  Layer.provide(FunctionImpl.make(groupSpec, "${functionName}", () => Effect.succeed(null))),
  GroupImpl.finalize,
);`,
    );
    return fixture;
  },
);

layer(NodeServices.layer)("ConvexModules", (it) => {
  it.effect(
    "keeps live direct definitions in the CLI graph but only mounted instances in the registry",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        for (const name of ["selected", "alternate", "elided"]) {
          yield* writeFile(
            `confect/${name}/convex.config.ts`,
            `import { defineComponent } from "convex/server";
export default defineComponent("${name}");`,
          );
        }
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server";
import selected from "./selected/convex.config";
import alternate from "./alternate/convex.config";
import elided from "./elided/convex.config";
const choices = new Map([["a", selected], ["b", alternate]]);
const convexApp = defineApp();
convexApp.use(choices.get("a")!);
export default convexApp;`,
        );
        yield* renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        const config = yield* fileSystem.readFileString(
          absolutePath("convex/convex.config.ts"),
        );
        expect(config).toContain(`from "../confect/selected/convex.config"`);
        expect(config).toContain(`from "../confect/alternate/convex.config"`);
        expect(config).not.toContain("elided");
        const registry = yield* fileSystem.readFileString(
          absolutePath("confect/_generated/components.ts"),
        );
        expect(registry).toContain(`"selected"`);
        expect(registry).not.toMatch(/alternate|elided/u);
      }),
  );

  it.effect(
    "checks ordered app aliases before relocating a sibling helper's hoisted package import",
    () =>
      Effect.gen(function* () {
        const { absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile("app/package.json", `{"name":"app","type":"module"}`);
        yield* fileSystem.makeDirectory(absolutePath("app/convex"));
        yield* writeFile(
          "app/confect/app.ts",
          `import { defineApp } from "convex/server";
import { install } from "helper";
const convexApp = defineApp();
install(convexApp);
export default convexApp;`,
        );
        yield* writeFile(
          "helper/package.json",
          `{"name":"helper","type":"module","exports":"./dist/install.js"}`,
        );
        yield* writeFile(
          "helper/dist/install.js",
          `import cache from "cache/convex.config";
export const install = (convexApp) => convexApp.use(cache);`,
        );
        yield* writeFile(
          "node_modules/cache/package.json",
          `{"name":"cache","type":"module","exports":{"./convex.config":"./convex.config.js"}}`,
        );
        yield* writeFile(
          "node_modules/cache/convex.config.js",
          `import { defineComponent } from "convex/server";
export default defineComponent("cache");`,
        );
        yield* fileSystem.symlink(
          absolutePath("helper"),
          absolutePath("node_modules/helper"),
        );
        yield* writeFile("app/confect/alternate/convex.config.ts");
        const configure = (...targets: ReadonlyArray<string>) =>
          writeFile(
            "app/tsconfig.json",
            `{"compilerOptions":{"paths":{"cache/convex.config":["./missing","${Array.join(targets, `","`)}"]}}}`,
          );
        const alternate = "./confect/alternate/convex.config";
        const installed = "../node_modules/cache/convex.config.js";
        const write = renderConvexModules(absolutePath("app")).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* configure(alternate, installed);
        const error = yield* Effect.flip(write);
        expect(error).toMatchObject({
          _tag: "InaccessibleComponentError",
          importerFilePath: absolutePath("helper/dist/install.js"),
          moduleSpecifier: "cache/convex.config",
          componentDefinitionPath: absolutePath(
            "node_modules/cache/convex.config.js",
          ),
        });
        const configPath = absolutePath("app/convex/convex.config.ts");
        const exists = yield* fileSystem.exists(configPath);
        expect(exists).toBe(false);
        yield* configure(installed, alternate);
        yield* write;
        const config = yield* fileSystem.readFileString(configPath);
        expect(config).toContain(`from "cache/convex.config"`);
        yield* configure("./also-missing");
        const unchanged = yield* write;
        expect(unchanged.writtenFilePaths).toEqual([]);
      }),
  );

  it.effect(
    "uses the resolved local component API when an exact alias shadows a package",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"cache/convex.config":["./confect/alternate/convex.config.ts"]}}}`,
        );
        yield* writeFile(
          "node_modules/cache/package.json",
          `{"name":"cache","type":"module","exports":{"./convex.config":"./convex.config.js","./_generated/component.js":"./component.d.ts"}}`,
        );
        yield* writeFile("node_modules/cache/convex.config.js");
        yield* writeFile(
          "node_modules/cache/component.d.ts",
          "export type ComponentApi<Name> = { unrelated: Name };",
        );
        yield* writeFile(
          "confect/alternate/convex.config.ts",
          `import { defineComponent } from "convex/server";
export default defineComponent("alternate");`,
        );
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server";
import cache from "cache/convex.config";
const convexApp = defineApp();
convexApp.use(cache);
export default convexApp;`,
        );
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        const registry = fileSystem.readFileString(
          absolutePath("confect/_generated/components.ts"),
        );
        yield* write;
        const generic = yield* registry;
        expect(generic).toContain(`"alternate"`);
        expect(generic).not.toContain("cache/_generated");
        yield* writeFile(
          "confect/alternate/_generated/component.d.ts",
          "export type ComponentApi<Name> = { local: Name };",
        );
        yield* write;
        const typed = yield* registry;
        expect(typed).toContain(
          `alternate/_generated/component.js").ComponentApi<"alternate">`,
        );
      }),
  );

  it.effect(
    "checks the authored component alias even with a second visible import",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@cache":["./confect/child/convex.config.ts"],"@app/*":["./confect/*"]}}}`,
        );
        yield* writeFile(
          "confect/child/convex.config.ts",
          `import { defineComponent } from "convex/server";
export default defineComponent("cache");`,
        );
        const writeApp = (specifier: string) =>
          writeFile(
            "confect/app.ts",
            `import { defineApp } from "convex/server";
import cache from "${specifier}";
import exposed from "./child/convex.config";
void exposed;
const convexApp = defineApp();
convexApp.use(cache);
export default convexApp;`,
          );
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* writeApp("@cache");
        const error = yield* Effect.flip(write);
        expect(error).toMatchObject({
          _tag: "UnrecognizedComponentImportError",
          importerFilePath: absolutePath("confect/app.ts"),
          moduleSpecifier: "@cache",
        });
        expect(error.message).toContain("/convex.config");
        const helpersExist = yield* fileSystem.exists(
          absolutePath("confect/_generated"),
        );
        expect(helpersExist).toBe(false);
        yield* writeApp("@app/child/convex.config");
        yield* write;
        const config = yield* fileSystem.readFileString(
          absolutePath("convex/convex.config.ts"),
        );
        expect(config).toContain(`from "../confect/child/convex.config"`);
      }),
  );

  it.effect(
    "uses the browser remap for both the CLI child and the generated registry",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "package.json",
          `{"type":"module","browser":{"cache/convex.config":"./confect/alternate/convex.config.js"}}`,
        );
        yield* writeFile(
          "node_modules/cache/package.json",
          `{"name":"cache","type":"module","exports":{"./convex.config":"./convex.config.js","./_generated/component.js":"./component.d.ts"}}`,
        );
        yield* writeFile(
          "node_modules/cache/component.d.ts",
          "export type ComponentApi<Name> = Name;",
        );
        for (const [fileName, name] of [
          ["confect/alternate/convex.config.js", "alternate"],
          ["node_modules/cache/convex.config.js", "packageCache"],
        ]) {
          yield* writeFile(
            fileName,
            `import { defineComponent } from "convex/server";
export default defineComponent("${name}");`,
          );
        }
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server";
import cache from "cache/convex.config";
const convexApp = defineApp();
convexApp.use(cache);
export default convexApp;`,
        );
        yield* renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        const config = yield* fileSystem.readFileString(
          absolutePath("convex/convex.config.ts"),
        );
        expect(config).toContain(
          `from "../confect/alternate/convex.config.js"`,
        );
        const registry = yield* fileSystem.readFileString(
          absolutePath("confect/_generated/components.ts"),
        );
        expect(registry).toContain(`"alternate"`);
        expect(registry).not.toMatch(/packageCache|cache\/_generated/u);
      }),
  );

  it.effect(
    "reports a stale manifest as a repair path when the generated root is current",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server"; export default defineApp();`,
        );
        yield* write;
        const manifestPath = absolutePath(relativeManifestPath);
        const initial = yield* fileSystem.readFileString(manifestPath);
        yield* writeFile(
          "child/convex.config.ts",
          `import { defineComponent } from "convex/server"; export default defineComponent("child");`,
        );
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server";
import child from "../child/convex.config";
const convexApp = defineApp();
convexApp.use(child);
export default convexApp;`,
        );
        yield* write;
        const current = yield* fileSystem.readFileString(manifestPath);
        yield* fileSystem.writeFileString(manifestPath, initial);
        const mismatch = yield* Effect.flip(Project.discover(packageRoot));
        expect(mismatch._tag).toBe("ModifiedOutputError");
        expect(mismatch.dependencyPaths).toEqual([
          absolutePath("convex/convex.config.ts"),
          manifestPath,
        ]);
        yield* fileSystem.writeFileString(manifestPath, current);
        const restored = yield* Project.discover(packageRoot);
        expect(restored.applicationDefinitionSource?.absoluteFilePath).toBe(
          absolutePath("confect/app.ts"),
        );
      }),
  );

  it.effect(
    "ignores editor swap files but observes output conflicts after the first direct write",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, fileSystem, writeFile } =
          yield* ProjectFixture.make;
        yield* fileSystem.remove(absolutePath("convex"));
        const publish = Effect.gen(function* () {
          const batch = yield* WatchBatch.make("Bundle");
          yield* plan(packageRoot, ConfectApp.fromProjectForBundle).pipe(
            Effect.flatMap(ConvexModules.writeHelpers),
            Effect.provideService(WatchBatch.current, batch),
          );
          return batch.inputs;
        });
        const fresh = yield* publish;
        const swaps = [
          "confect/.jobs.impl.ts.swp",
          "confect/_generated/.docs.ts.swp",
        ];
        for (const swap of swaps) {
          yield* writeFile(swap);
          const opened = yield* WatchInputs.hasChanged(fresh.snapshot);
          expect(opened).toBe(false);
        }
        const existing = yield* publish;
        for (const swap of swaps) {
          yield* fileSystem.remove(absolutePath(swap));
          const closed = yield* WatchInputs.hasChanged(existing.snapshot);
          expect(closed).toBe(false);
        }
        yield* writeFile("confect/_generated/docs.js");
        const freshConflict = yield* WatchInputs.hasChanged(fresh.snapshot);
        const existingConflict = yield* WatchInputs.hasChanged(
          existing.snapshot,
        );
        expect(freshConflict).toBe(true);
        expect(existingConflict).toBe(true);
      }),
  );

  it.effect(
    "withholds the first direct build when a helper changes before manifest publication",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, fileSystem } =
          yield* ProjectFixture.make;
        yield* fileSystem.remove(absolutePath("convex"));
        const docs = absolutePath("confect/_generated/docs.ts");
        const first = yield* Project.watchBuilds(
          plan(packageRoot, ConfectApp.fromProjectForBundle),
          ConvexModules.writeHelpers,
        ).pipe(
          Stream.runHead,
          Effect.updateService(FileSystem.FileSystem, (service) => ({
            ...service,
            link: (source, destination) =>
              destination === absolutePath(relativeManifestPath)
                ? service
                    .writeFileString(docs, "edited before publication")
                    .pipe(Effect.andThen(service.link(source, destination)))
                : service.link(source, destination),
          })),
          TestClock.withLive,
        );
        expect(Option.getOrThrow(first)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "ModifiedOutputError", absoluteFilePath: docs },
        });
      }),
  );

  it.effect(
    "only relocates a workspace helper's component through a checked public import of the same child",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "helper/package.json",
          `{
          "name":"helper","type":"module",
          "imports":{"#cache/convex.config":"./dist/cache/convex.config.js"},
          "exports":{".":"./dist/install.js","./cache/convex.config":"./dist/cache/convex.config.js"}
        }`,
        );
        const writeInstaller = (moduleSpecifier: string) =>
          writeFile(
            "helper/dist/install.js",
            `import cache from "${moduleSpecifier}";
export const install = (convexApp) => convexApp.use(cache);`,
          );
        yield* writeInstaller("#cache/convex.config");
        yield* writeFile(
          "helper/dist/cache/convex.config.js",
          `import { defineComponent } from "convex/server";
export default defineComponent("cache");`,
        );
        yield* fileSystem.makeDirectory(absolutePath("node_modules"));
        yield* fileSystem.symlink(
          absolutePath("helper"),
          absolutePath("node_modules/helper"),
        );
        const appSource = `import { defineApp } from "convex/server";
import { install } from "helper";
const convexApp = defineApp();
install(convexApp);
export default convexApp;`;
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* writeFile("confect/app.ts", appSource);
        const privateImport = yield* Effect.flip(write);
        expect(privateImport).toMatchObject({
          _tag: "InaccessibleComponentError",
          importerFilePath: absolutePath("helper/dist/install.js"),
          moduleSpecifier: "#cache/convex.config",
          componentDefinitionPath: absolutePath(
            "helper/dist/cache/convex.config.js",
          ),
        });
        yield* writeFile(
          "package.json",
          `{"name":"inventory-test","type":"module","imports":{"#cache/convex.config":"./wrong/convex.config.js"}}`,
        );
        yield* writeFile("wrong/convex.config.js");
        const wrongTarget = yield* Effect.flip(write);
        expect(wrongTarget._tag).toBe("InaccessibleComponentError");
        const publicImport = `${appSource}
import cache from "helper/cache/convex.config";`;
        yield* writeFile("confect/app.ts", publicImport);
        const unusedImport = yield* Effect.flip(write);
        expect(unusedImport._tag).toBe("InaccessibleComponentError");
        for (const [directory, operation] of [
          ["helper/node_modules/cache", "v2"],
          ["node_modules/cache", "v1"],
        ] as const) {
          yield* writeFile(
            `${directory}/package.json`,
            `{"name":"cache","type":"module","exports":{"./convex.config":"./convex.config.js","./_generated/component.js":"./component.d.ts"}}`,
          );
          yield* writeFile(
            `${directory}/component.d.ts`,
            `export type ComponentApi<Name> = { ${operation}: Name };`,
          );
          yield* writeFile(
            `${directory}/convex.config.js`,
            `import { defineComponent } from "convex/server";
export default defineComponent("cache");`,
          );
        }
        yield* writeInstaller("cache/convex.config");
        yield* writeFile("confect/app.ts", appSource);
        const confectApp = yield* load(
          packageRoot,
          ConfectApp.fromProjectForBundle,
        );
        const registry = Array.findFirst(
          confectApp.helperModules,
          (helper) =>
            helper.absoluteFilePath ===
            absolutePath("confect/_generated/components.ts"),
        );
        expect(Option.getOrThrow(registry).sourceText).toContain(
          `"cache": ReturnType<typeof componentsGeneric>[string]`,
        );
        yield* writeFile("confect/app.ts", publicImport);
        const privateDependency = yield* Effect.flip(write);
        expect(privateDependency).toMatchObject({
          _tag: "InaccessibleComponentError",
          moduleSpecifier: "cache/convex.config",
          componentDefinitionPath: absolutePath(
            "helper/node_modules/cache/convex.config.js",
          ),
        });
        yield* writeInstaller("#cache/convex.config");
        const helpersExist = yield* fileSystem.exists(
          absolutePath("confect/_generated"),
        );
        expect(helpersExist).toBe(false);
        const configPath = absolutePath("convex/convex.config.ts");
        const configExists = yield* fileSystem.exists(configPath);
        expect(configExists).toBe(false);
        yield* writeFile("confect/app.ts", `${publicImport}\nvoid cache;`);
        yield* write;
        const config = yield* fileSystem.readFileString(configPath);
        expect(config).toContain(`from "helper/cache/convex.config"`);
        expect(config).not.toContain("#cache");
        expect(config).not.toContain("dist");
      }),
    30_000,
  );

  it.effect(
    "exposes only direct children at the configured CLI root and keeps the user's mount logic in app.ts",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
        yield* fileSystem.makeDirectory(absolutePath("backend/functions"), {
          recursive: true,
        });
        yield* writeFile(
          "backend/confect/app.ts",
          `import { defineApp } from "convex/server";
import { install } from "./helpers/mount";
import second from "../functions/second/convex.config.js";
const convexApp = defineApp();
install(convexApp);
convexApp.use(second);
export default convexApp;`,
        );
        yield* writeFile(
          "backend/confect/helpers/mount.ts",
          `import child from "../child/convex.config";
export const install = (convexApp) => {
  convexApp.use(child);
  convexApp.use(child, { name: "otherChild" });
};`,
        );
        yield* writeFile(
          "backend/confect/child/convex.config.ts",
          `import { defineComponent } from "convex/server";
import nested from "./nested/convex.config";
const child = defineComponent("child");
child.use(nested);
export default child;`,
        );
        for (const [fileName, name] of [
          ["confect/child/nested/convex.config.ts", "nested"],
          ["functions/second/convex.config.js", "second"],
        ]) {
          yield* writeFile(
            `backend/${fileName}`,
            `import { defineComponent } from "convex/server";
export default defineComponent("${name}");`,
          );
        }
        const configPath = absolutePath("backend/functions/convex.config.ts");
        const convexApp = yield* plan(packageRoot);
        expect(
          Array.map(convexApp.componentMounts, ({ name }) => name),
        ).toEqual(["child", "otherChild", "second"]);
        const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
        const beforeWrite = yield* fileSystem.exists(configPath);
        expect(beforeWrite).toBe(false);
        for (const shadow of [
          "backend/confect/app.tsx",
          "backend/confect/child/convex.config.tsx",
          "backend/functions/convex.config.js",
        ]) {
          yield* writeFile(shadow);
          const conflict = yield* Effect.flip(
            ConvexModules.write(renderedConvexModules),
          );
          expect(conflict).toMatchObject({
            _tag: "ModuleConflictError",
            existingFilePath: absolutePath(shadow),
            outputFilePath: configPath,
          });
          yield* fileSystem.remove(absolutePath(shadow));
        }
        const initial = yield* ConvexModules.write(renderedConvexModules);
        expect(initial.writtenFilePaths).toContain(configPath);
        const config = yield* fileSystem.readFileString(configPath);
        expect(config)
          .toBe(`import child0 from "../confect/child/convex.config";
import child1 from "./second/convex.config.js";
import application from "../confect/app";

void child0;
void child1;
export default application;
`);
        const repeat = yield* renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        expect(repeat.writtenFilePaths).toEqual([]);
        expect(repeat.unmanagedModules).toEqual([]);
        const manifestPath = absolutePath(`backend/${relativeManifestPath}`);
        const project = yield* Project.discover(packageRoot);
        expect(project.dependencyPaths).toContain(manifestPath);
        yield* fileSystem.rename(manifestPath, absolutePath("saved.json"));
        const missingManifest = yield* Effect.flip(
          Project.discover(packageRoot),
        );
        expect(missingManifest._tag).toBe("ApplicationDefinitionConflictError");
        expect(missingManifest.dependencyPaths).toContain(manifestPath);
        yield* fileSystem.rename(absolutePath("saved.json"), manifestPath);
        const restored = yield* Project.discover(packageRoot);
        expect(restored.applicationDefinitionSource).toEqual(
          project.applicationDefinitionSource,
        );
        yield* fileSystem.remove(absolutePath("backend/confect/app.ts"));
        const stale = yield* renderConvexModules(packageRoot);
        const edited = `${config}\n`;
        yield* fileSystem.writeFileString(configPath, edited);
        const blocked = yield* Effect.flip(ConvexModules.write(stale));
        expect(ConvexModules.ModifiedOutputError.is(blocked)).toBe(true);
        const rediscovered = yield* Effect.flip(Project.discover(packageRoot));
        expect(ConvexModules.ModifiedOutputError.is(rediscovered)).toBe(true);
        const preserved = yield* fileSystem.readFileString(configPath);
        expect(preserved).toBe(edited);
        yield* fileSystem.writeFileString(configPath, config);
        const removed = yield* ConvexModules.write(stale);
        expect(removed.removedFilePaths).toEqual([configPath]);
      }),
    30_000,
  );

  it.effect(
    "never adopts a byte-identical root that appeared after discovery",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/app.ts",
          `import { defineApp } from "convex/server"; export default defineApp();`,
        );
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const config = Array.findFirst(
          renderedConvexModules.modules,
          ({ role }) => role === "config",
        ).pipe(Option.getOrThrow);
        yield* writeFile("convex/convex.config.ts", config.sourceText);
        const conflict = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(ConvexModules.ModuleConflictError.is(conflict)).toBe(true);
        const helpersExist = yield* fileSystem.exists(
          absolutePath("confect/_generated"),
        );
        expect(helpersExist).toBe(false);
        const competing = yield* Effect.flip(Project.discover(packageRoot));
        expect(Project.ApplicationDefinitionConflictError.is(competing)).toBe(
          true,
        );
        const preserved = yield* fileSystem.readFileString(
          config.absoluteFilePath,
        );
        expect(preserved).toBe(config.sourceText);
      }),
  );

  it.effect(
    "requires an existing functions root before writing any files",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, fileSystem } =
          yield* ProjectFixture.make;
        yield* fileSystem.remove(absolutePath("convex"));
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const failure = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(PlatformError.isPlatformError(failure)).toBe(true);
        const functionsCreated = yield* fileSystem.exists(
          absolutePath("convex"),
        );
        const helpersCreated = yield* fileSystem.exists(
          absolutePath("confect/_generated"),
        );
        expect(functionsCreated).toBe(false);
        expect(helpersCreated).toBe(false);
      }),
  );

  it.effect.each(ProjectFixture.Runtime.literals)(
    "watches generation through edits, failures and cancellation on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "watch.ts"),
        ]);
      }),
    120_000,
  );
  it.effect.each(ProjectFixture.Runtime.literals)(
    "reconciles renamed groups and stale crons across fresh %s processes",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { fileSystem, absolutePath, writeFile } =
          yield* makeGroupFixture("groups/jobs");
        yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
        yield* writeFile(
          "backend/functions/native.ts",
          "export const native = true;",
        );
        yield* writeFile(
          "confect/crons.ts",
          `import * as CronJobs from "@confect/server/CronJobs"; export default CronJobs.make();`,
        );
        yield* fileSystem.rename(
          absolutePath("confect"),
          absolutePath("backend/confect"),
        );
        const runWriter = ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "write.ts"),
          absolutePath("backend/confect"),
        ]);
        yield* runWriter;
        const wrapperFilePath = absolutePath(
          "backend/functions/groups/jobs.ts",
        );
        const registryFilePath = absolutePath(
          "backend/confect/_generated/registeredFunctions/groups/jobs.ts",
        );
        const cronsFilePath = absolutePath("backend/functions/crons.ts");
        for (const file of [wrapperFilePath, registryFilePath, cronsFilePath]) {
          const exists = yield* fileSystem.exists(file);
          expect(exists).toBe(true);
        }
        const schemaFilePath = absolutePath("backend/functions/schema.ts");
        const manifestFilePath = absolutePath(
          `backend/${relativeManifestPath}`,
        );
        const unchangedFilePaths = [
          schemaFilePath,
          manifestFilePath,
          wrapperFilePath,
          registryFilePath,
          cronsFilePath,
        ];
        const timestamp = 1_577_836_800;
        for (const file of unchangedFilePaths) {
          yield* fileSystem.utimes(file, timestamp, timestamp);
        }
        const modificationTimes = Effect.forEach(
          unchangedFilePaths,
          (file) =>
            Effect.map(
              fileSystem.stat(file),
              (information) => information.mtime,
            ),
          { concurrency: 1 },
        );
        const initialModificationTimes = yield* modificationTimes;
        yield* runWriter;
        const repeatedModificationTimes = yield* modificationTimes;
        expect(repeatedModificationTimes).toEqual(initialModificationTimes);
        yield* fileSystem.remove(absolutePath("backend/confect/crons.ts"));
        yield* fileSystem.rename(
          absolutePath("backend/confect/groups"),
          absolutePath("backend/confect/renamed"),
        );
        yield* runWriter;
        for (const file of [
          wrapperFilePath,
          registryFilePath,
          cronsFilePath,
          absolutePath("backend/functions/_generated"),
          absolutePath("convex/schema.ts"),
        ]) {
          const exists = yield* fileSystem.exists(file);
          expect(exists).toBe(false);
        }
        const renamedWrapperFilePath = absolutePath(
          "backend/functions/renamed/jobs.ts",
        );
        const contents = yield* fileSystem.readFileString(
          renamedWrapperFilePath,
        );
        expect(contents).toContain("registeredFunctions/renamed/jobs");
        yield* fileSystem.remove(absolutePath("backend/confect/renamed"), {
          recursive: true,
        });
        yield* runWriter;
        const renamedWrapperExists = yield* fileSystem.exists(
          renamedWrapperFilePath,
        );
        expect(renamedWrapperExists).toBe(false);
        const nativeModuleText = yield* fileSystem.readFileString(
          absolutePath("backend/functions/native.ts"),
        );
        expect(nativeModuleText).toBe("export const native = true;");
        const schemaInformation = yield* fileSystem.stat(schemaFilePath);
        expect(schemaInformation.mtime).toEqual(initialModificationTimes[0]);
      }),
    60_000,
  );

  it.effect(
    "inventories hand-written modules without claiming the SDK, config or component trees",
    () =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, writeFile, packageRoot } =
          yield* ProjectFixture.make;
        const files = {
          "convex.json": `{"functions":"convex","codegen":{"staticApi":true}}`,
          "convex/convex.config.ts": `import { defineApp } from "convex/server"; export default defineApp();`,
          "convex/child/convex.config.ts": "export default {};",
          "convex/child/nested.ts": "child",
          "convex/_generated/server.js": "sdk",
          "convex/auth.config.ts": "auth",
          "convex/auth.config.test.ts": "test",
          "convex/auth.config.d.ts": "declaration",
          "convex/http.ts": "http",
          "convex/crons.ts": "crons",
          "convex/sub/native.mjs": "native",
          "convex/native.test.ts": "test",
          "confect/_generated/extra.ts": "extra",
        };
        for (const [file, contents] of Record.toEntries(files)) {
          yield* writeFile(file, contents);
        }
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const initialWrite = yield* ConvexModules.write(renderedConvexModules);
        expect(initialWrite.writtenFilePaths).toEqual(
          Array.map(
            [
              ...renderedConvexModules.helperModules,
              ...renderedConvexModules.modules,
            ],
            (file) => file.absoluteFilePath,
          ),
        );
        expect(
          Array.map(
            initialWrite.unmanagedModules,
            (file) => file.logicalModulePath,
          ),
        ).toEqual([
          "convex/auth.config.ts",
          "convex/crons.ts",
          "convex/http.ts",
          "convex/sub/native.mjs",
        ]);
        const repeatedWrite = yield* ConvexModules.write(renderedConvexModules);
        expect(repeatedWrite).toEqual({
          ...initialWrite,
          writtenFilePaths: [],
        });
        for (const [file, contents] of Record.toEntries(files)) {
          const actual = yield* fileSystem.readFileString(absolutePath(file));
          expect(actual).toBe(contents);
        }
      }),
  );

  it.effect.each([
    "convex/groups/jobs.ts",
    "convex/groups/Jobs.ts",
    "convex/groups/Jobs.js",
    "convex/groups/jobs.mts",
    "confect/_generated/server.ts",
    "convex/schema.js",
    "confect/_generated/convexSchema",
  ])("preflights an unmanaged file at %s before writing any output", (file) =>
    Effect.gen(function* () {
      const { fileSystem, packageRoot, absolutePath, writeFile } =
        yield* makeGroupFixture("groups/jobs");
      const renderedConvexModules = yield* renderConvexModules(packageRoot);
      const functionsWrapper = Option.getOrThrow(
        Array.findFirst(
          renderedConvexModules.modules,
          (module) => module.role === "functions",
        ),
      );
      const contents = functionsWrapper.sourceText;
      yield* writeFile(file, contents);
      const error = yield* Effect.flip(
        ConvexModules.write(renderedConvexModules),
      );
      expect(error).toMatchObject({
        _tag: "ModuleConflictError",
        existingFilePath: absolutePath(file),
      });
      const untouched = yield* fileSystem.readFileString(absolutePath(file));
      expect(untouched).toBe(contents);
      for (const other of [
        relativeManifestPath,
        "convex/schema.ts",
        "confect/_generated/id.ts",
      ]) {
        const exists = yield* fileSystem.exists(absolutePath(other));
        expect(exists).toBe(false);
      }
    }),
  );

  it.effect(
    "skips only a node_modules directory beside a generated table handle",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile("confect/tables/node_modules.ts", jobsTableSource);
        const shadow = "confect/_generated/tables/node_modules";
        yield* writeFile(shadow, "export default null;");
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const moduleConflictError = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(moduleConflictError).toMatchObject({
          _tag: "ModuleConflictError",
          existingFilePath: absolutePath(shadow),
          outputFilePath: absolutePath(`${shadow}.ts`),
        });
        const contents = yield* fileSystem.readFileString(absolutePath(shadow));
        expect(contents).toBe("export default null;");
        yield* fileSystem.remove(absolutePath(shadow));
        const symlinkTarget = yield* ProjectFixture.make;
        yield* fileSystem.symlink(
          symlinkTarget.packageRoot,
          absolutePath(shadow),
        );
        const unsafeOutputPathError = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(unsafeOutputPathError).toMatchObject({
          _tag: "UnsafeOutputPathError",
          fileSystemPath: absolutePath(shadow),
        });
        const tableNamesFileExists = yield* fileSystem.exists(
          absolutePath("confect/_generated/tableNames.ts"),
        );
        expect(tableNamesFileExists).toBe(false);
        yield* fileSystem.remove(absolutePath(shadow));
        yield* fileSystem.makeDirectory(absolutePath(shadow));
        yield* ConvexModules.write(renderedConvexModules);
        const repeatedWrite = yield* ConvexModules.write(renderedConvexModules);
        expect(repeatedWrite.writtenFilePaths).toEqual([]);
      }),
  );

  it.effect.each(["auth", "auth.tsx"])(
    "rejects confect/%s shadowing the checked authentication policy",
    (shadow) =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/auth.ts",
          "export default { providers: [] };",
        );
        yield* writeFile(
          `confect/${shadow}`,
          `export default { providers: [{ domain: "https://example.com", applicationID: "shadow" }] };`,
        );
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const error = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(error).toMatchObject({
          _tag: "ModuleConflictError",
          existingFilePath: absolutePath(`confect/${shadow}`),
          outputFilePath: absolutePath("convex/auth.config.ts"),
        });
        const helperDirectoryExists = yield* fileSystem.exists(
          absolutePath("confect/_generated"),
        );
        expect(helperDirectoryExists).toBe(false);
        yield* fileSystem.remove(absolutePath(`confect/${shadow}`));
        yield* fileSystem.makeDirectory(absolutePath("confect/auth"));
        yield* writeFile("confect/auth.js");
        yield* ConvexModules.write(renderedConvexModules);
      }),
  );

  it.effect.each([
    { shadow: "tables/jobs", output: "tables/jobs.ts" },
    { shadow: "groups/jobs.spec", output: "spec.ts" },
    {
      shadow: "groups/jobs.impl",
      output: "registeredFunctions/groups/jobs.ts",
    },
  ])(
    "checks application imports of generated modules for a shadow at $shadow",
    ({ shadow, output }) =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* makeGroupFixture("groups/jobs");
        yield* writeFile("confect/tables/jobs.ts", jobsTableSource);
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        yield* writeFile(`confect/${shadow}`);
        const error = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(error).toMatchObject({
          _tag: "ModuleConflictError",
          existingFilePath: absolutePath(`confect/${shadow}`),
          outputFilePath: absolutePath(`confect/_generated/${output}`),
        });
      }),
  );

  it.effect.each(InstallationOperation.literals)(
    "records a successful %s before honoring cancellation during cleanup",
    (operation) =>
      Effect.gen(function* () {
        const { writeWithCleanup, checkRecovery } =
          yield* makeCleanupFixture(operation);
        const cleanupStarted = yield* Deferred.make<void>();
        const resumeCleanup = yield* Deferred.make<void>();
        const writerFiber = yield* writeWithCleanup(() =>
          Deferred.succeed(cleanupStarted, undefined).pipe(
            Effect.andThen(Deferred.await(resumeCleanup)),
          ),
        ).pipe(Effect.forkChild);
        yield* Deferred.await(cleanupStarted);
        const cancellationFiber = yield* Effect.forkChild(
          Fiber.interrupt(writerFiber),
          {
            startImmediately: true,
          },
        );
        yield* Deferred.succeed(resumeCleanup, undefined);
        yield* Fiber.join(cancellationFiber);
        const writerExit = yield* Fiber.await(writerFiber);
        expect(Exit.hasInterrupts(writerExit)).toBe(true);
        yield* checkRecovery;
      }),
  );

  it.effect.each(InstallationOperation.literals)(
    "records a successful %s even when temporary directory cleanup fails",
    (operation) =>
      Effect.gen(function* () {
        const { writeWithCleanup, checkRecovery } =
          yield* makeCleanupFixture(operation);
        const cleanupAttempted = yield* Deferred.make<void>();
        const writerExit = yield* writeWithCleanup((directory) =>
          Effect.gen(function* () {
            if (yield* Deferred.succeed(cleanupAttempted, undefined)) {
              return yield* Effect.die(
                PlatformError.systemError({
                  _tag: "Busy",
                  module: "FileSystem",
                  method: "makeTempDirectoryScoped",
                  pathOrDescriptor: directory,
                }),
              );
            }
          }),
        ).pipe(Effect.exit);
        expect(Exit.findDefect(writerExit)).toMatchObject({
          success: { _tag: "PlatformError", reason: { _tag: "Busy" } },
        });
        yield* checkRecovery;
      }),
  );

  it.effect(
    "does not claim matching wrappers that an interrupted write never installed",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/crons.ts",
          `import * as CronJobs from "@confect/server/CronJobs"; export default CronJobs.make();`,
        );
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const cronsWrapper = Option.getOrThrow(
          Array.findFirst(
            renderedConvexModules.modules,
            (module) => module.role === "crons",
          ),
        );
        const installationError = yield* ConvexModules.write(
          renderedConvexModules,
        ).pipe(
          failInstallation(
            renderedConvexModules.helperModules[0].absoluteFilePath,
          ),
          Effect.flip,
        );
        expect(installationError).toMatchObject({
          _tag: "PlatformError",
          reason: { _tag: "PermissionDenied" },
        });
        yield* writeFile(
          cronsWrapper.logicalModulePath,
          cronsWrapper.sourceText,
        );
        const moduleConflictError = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(ConvexModules.ModuleConflictError.is(moduleConflictError)).toBe(
          true,
        );
        yield* fileSystem.remove(absolutePath("confect/crons.ts"));
        const reloadedConvexModules = yield* renderConvexModules(packageRoot);
        const recoveryWrite = yield* ConvexModules.write(reloadedConvexModules);
        expect(recoveryWrite.removedFilePaths).toEqual([]);
        expect(recoveryWrite.unmanagedModules).toContainEqual({
          absoluteFilePath: cronsWrapper.absoluteFilePath,
          logicalModulePath: cronsWrapper.logicalModulePath,
        });
        const contents = yield* fileSystem.readFileString(
          cronsWrapper.absoluteFilePath,
        );
        expect(contents).toBe(cronsWrapper.sourceText);
      }),
  );

  it.effect(
    "refuses to adopt installed files after the manifest could not be saved",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath } =
          yield* ProjectFixture.make;
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const installationError = yield* ConvexModules.write(
          renderedConvexModules,
        ).pipe(
          failInstallation(absolutePath(relativeManifestPath)),
          Effect.flip,
        );
        expect(installationError).toMatchObject({
          _tag: "PlatformError",
          reason: { _tag: "PermissionDenied" },
        });
        const reloadedConvexModules = yield* renderConvexModules(packageRoot);
        const moduleConflictError = yield* Effect.flip(
          ConvexModules.write(reloadedConvexModules),
        );
        expect(ConvexModules.ModuleConflictError.is(moduleConflictError)).toBe(
          true,
        );
        for (const output of [
          ...renderedConvexModules.helperModules,
          ...renderedConvexModules.modules,
        ]) {
          const contents = yield* fileSystem.readFileString(
            output.absoluteFilePath,
          );
          expect(contents).toBe(output.sourceText);
        }
        const manifestExists = yield* fileSystem.exists(
          absolutePath(relativeManifestPath),
        );
        expect(manifestExists).toBe(false);
      }),
  );

  it.effect("rejects competing ancestor spellings before the first write", () =>
    Effect.gen(function* () {
      const { fileSystem, packageRoot, absolutePath, writeFile } =
        yield* makeGroupFixture("Team/a");
      const lowercaseGroupFixture = yield* makeGroupFixture("team/b");
      for (const role of ["spec", "impl"]) {
        const file = `confect/team/b.${role}.ts`;
        const contents = yield* fileSystem.readFileString(
          lowercaseGroupFixture.absolutePath(file),
        );
        yield* writeFile(file, contents);
      }
      const renderedConvexModules = yield* renderConvexModules(packageRoot);
      const confectEntries = yield* fileSystem.readDirectory(
        absolutePath("confect"),
      );
      const firstWriteResult = yield* Effect.result(
        ConvexModules.write(renderedConvexModules),
      );
      const repeatedWriteResult = yield* Effect.result(
        ConvexModules.write(renderedConvexModules),
      );
      if (!Array.contains(confectEntries, "team")) {
        expect(Result.isSuccess(firstWriteResult)).toBe(true);
        expect(repeatedWriteResult).toMatchObject({
          success: { writtenFilePaths: [] },
        });
        return;
      }
      expect([firstWriteResult, repeatedWriteResult]).toMatchObject([
        { failure: { _tag: "UnsafeOutputPathError" } },
        { failure: { _tag: "UnsafeOutputPathError" } },
      ]);
      const helperDirectoryExists = yield* fileSystem.exists(
        absolutePath("confect/_generated"),
      );
      expect(helperDirectoryExists).toBe(false);
    }),
  );

  it.effect(
    "retains ownership across sibling functions roots without touching inactive files",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* fileSystem.makeDirectory(absolutePath("functions"));
        yield* writeFile("confect/crons.ts", "export default {};");
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* write;
        yield* fileSystem.remove(absolutePath("confect/crons.ts"));
        yield* writeFile("convex.json", `{"functions":"functions"}`);
        yield* write;
        const inactiveCronsFilePath = absolutePath("convex/crons.ts");
        const inactiveCronsFileExists = yield* fileSystem.exists(
          inactiveCronsFilePath,
        );
        expect(inactiveCronsFileExists).toBe(true);
        yield* fileSystem.remove(absolutePath("convex.json"));
        const restoredRootWrite = yield* write;
        expect(restoredRootWrite.writtenFilePaths).toEqual([]);
        expect(restoredRootWrite.removedFilePaths).toEqual([
          inactiveCronsFilePath,
        ]);
        yield* writeFile("convex.json", `{"functions":"functions"}`);
        const repeatedWrite = yield* write;
        expect(repeatedWrite.writtenFilePaths).toEqual([]);
        expect(repeatedWrite.removedFilePaths).toEqual([]);
      }),
  );

  it.effect(
    "retains hidden ownership across a temporary component boundary",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* makeGroupFixture("child/jobs");
        const write = renderConvexModules(packageRoot).pipe(
          Effect.flatMap(ConvexModules.write),
        );
        yield* write;
        yield* fileSystem.remove(absolutePath("confect/child"), {
          recursive: true,
        });
        const wrapperFilePath = absolutePath("convex/child/jobs.ts");
        const contents = yield* fileSystem.readFileString(wrapperFilePath);
        const componentConfigPath = "convex/child/convex.config.ts";
        yield* writeFile(componentConfigPath);
        const writeWithComponentBoundary = yield* write;
        expect(writeWithComponentBoundary.removedFilePaths).not.toContain(
          wrapperFilePath,
        );
        const retainedWrapperText =
          yield* fileSystem.readFileString(wrapperFilePath);
        expect(retainedWrapperText).toBe(contents);
        yield* fileSystem.writeFileString(wrapperFilePath, "component edit");
        yield* write;
        yield* fileSystem.remove(absolutePath(componentConfigPath));
        const modifiedOutputError = yield* Effect.flip(write);
        expect(modifiedOutputError).toMatchObject({
          _tag: "ModifiedOutputError",
          absoluteFilePath: wrapperFilePath,
        });
        const preservedWrapperText =
          yield* fileSystem.readFileString(wrapperFilePath);
        expect(preservedWrapperText).toBe("component edit");
        yield* fileSystem.writeFileString(wrapperFilePath, contents);
        const writeWithoutComponentBoundary = yield* write;
        expect(writeWithoutComponentBoundary.removedFilePaths).toEqual([
          wrapperFilePath,
        ]);
        const repeatedWrite = yield* write;
        expect(repeatedWrite.removedFilePaths).toEqual([]);
        expect(repeatedWrite.unmanagedModules).toEqual([]);
      }),
  );

  it.effect("returns a typed error for an unrepresentable manifest path", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      if (path.sep !== "/") {
        return;
      }
      const { fileSystem, packageRoot, absolutePath, writeFile } =
        yield* ProjectFixture.make;
      yield* fileSystem.makeDirectory(absolutePath("a:api"));
      yield* writeFile("convex.json", `{"functions":"a:api"}`);
      const renderedConvexModules = yield* renderConvexModules(packageRoot);
      const error = yield* Effect.flip(
        ConvexModules.write(renderedConvexModules),
      );
      expect(ConvexModules.UnsafeOutputPathError.is(error)).toBe(true);
      const helperDirectoryExists = yield* fileSystem.exists(
        absolutePath("confect/_generated"),
      );
      expect(helperDirectoryExists).toBe(false);
    }),
  );

  it.effect(
    "refuses edited current and stale files before replacing their siblings",
    () =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, writeFile, packageRoot } =
          yield* makeGroupFixture("jobs");
        const convexModulesWithJobs = yield* renderConvexModules(packageRoot);
        yield* ConvexModules.write(convexModulesWithJobs);
        const previousManifest = yield* fileSystem.readFileString(
          absolutePath(relativeManifestPath),
        );
        const wrapperFilePath = absolutePath("convex/jobs.ts");
        yield* writeFile("convex/jobs.ts", "hand edit");
        yield* fileSystem.remove(absolutePath("confect/_generated/id.ts"));
        yield* fileSystem.remove(absolutePath("confect/jobs.spec.ts"));
        yield* fileSystem.remove(absolutePath("confect/jobs.impl.ts"));
        const convexModulesWithoutJobs =
          yield* renderConvexModules(packageRoot);
        for (const renderedConvexModules of [
          convexModulesWithJobs,
          convexModulesWithoutJobs,
        ]) {
          const error = yield* Effect.flip(
            ConvexModules.write(renderedConvexModules),
          );
          expect(ConvexModules.ModifiedOutputError.is(error)).toBe(true);
          expect(error).toMatchObject({ absoluteFilePath: wrapperFilePath });
          const currentManifest = yield* fileSystem.readFileString(
            absolutePath(relativeManifestPath),
          );
          expect(currentManifest).toBe(previousManifest);
          const contents = yield* fileSystem.readFileString(wrapperFilePath);
          expect(contents).toBe("hand edit");
          const idFileExists = yield* fileSystem.exists(
            absolutePath("confect/_generated/id.ts"),
          );
          expect(idFileExists).toBe(false);
        }
        yield* fileSystem.remove(wrapperFilePath);
        const recoveryWrite = yield* ConvexModules.write(
          convexModulesWithoutJobs,
        );
        expect(recoveryWrite.removedFilePaths).toEqual([
          absolutePath("confect/_generated/registeredFunctions/jobs.ts"),
        ]);
        expect(recoveryWrite.writtenFilePaths).toContain(
          absolutePath("confect/_generated/id.ts"),
        );
      }),
  );

  it.effect("does not follow a malformed ownership manifest", () =>
    Effect.gen(function* () {
      const { fileSystem, absolutePath, packageRoot, writeFile } =
        yield* ProjectFixture.make;
      yield* writeFile(relativeManifestPath, `{"files":["../package.json"]}`);
      const renderedConvexModules = yield* renderConvexModules(packageRoot);
      const error = yield* Effect.flip(
        ConvexModules.write(renderedConvexModules),
      );
      expect(ConvexModules.InvalidManifestError.is(error)).toBe(true);
      const schemaFileExists = yield* fileSystem.exists(
        absolutePath("convex/schema.ts"),
      );
      expect(schemaFileExists).toBe(false);
    }),
  );

  it.effect.each([
    "convex/groups",
    "confect/_generated",
    "convex/schema.ts",
    relativeManifestPath,
  ])("preflights a link at %s without writing through it", (file) =>
    Effect.gen(function* () {
      const { fileSystem, absolutePath, packageRoot } =
        yield* makeGroupFixture("groups/jobs");
      const renderedConvexModules = yield* renderConvexModules(packageRoot);
      const symlinkTarget = yield* ProjectFixture.make;
      if (file === relativeManifestPath) {
        yield* fileSystem.makeDirectory(absolutePath("confect/_generated"));
      }
      yield* fileSystem.symlink(symlinkTarget.packageRoot, absolutePath(file));
      const error = yield* Effect.flip(
        ConvexModules.write(renderedConvexModules),
      );
      expect(error).toMatchObject({
        _tag: "UnsafeOutputPathError",
        fileSystemPath: absolutePath(file),
      });
      const externalJobsFileExists = yield* fileSystem.exists(
        symlinkTarget.absolutePath("jobs.ts"),
      );
      expect(externalJobsFileExists).toBe(false);
      const idFileExists = yield* fileSystem.exists(
        absolutePath("confect/_generated/id.ts"),
      );
      expect(idFileExists).toBe(false);
    }),
  );

  it.effect.each(["linked", "relative"] as const)(
    "rejects a %s functions tree outside the package",
    (location) =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, packageRoot, writeFile } =
          yield* ProjectFixture.make;
        const externalProject = yield* ProjectFixture.make;
        const path = yield* Path.Path;
        const projectPath = yield* Match.value(location).pipe(
          Match.when("relative", () =>
            Effect.succeed(
              Array.join(
                String.split(
                  path.relative(packageRoot, externalProject.packageRoot),
                  path.sep,
                ),
                "/",
              ),
            ),
          ),
          Match.when("linked", () =>
            fileSystem
              .symlink(externalProject.packageRoot, absolutePath("backend"))
              .pipe(Effect.as("backend")),
          ),
          Match.exhaustive,
        );
        yield* writeFile(
          "convex.json",
          `{"functions":"${projectPath}/convex"}`,
        );
        const renderedConvexModules = yield* renderConvexModules(packageRoot);
        const error = yield* Effect.flip(
          ConvexModules.write(renderedConvexModules),
        );
        expect(ConvexModules.UnsafeOutputPathError.is(error)).toBe(true);
        const externalSchemaFileExists = yield* fileSystem.exists(
          externalProject.absolutePath("convex/schema.ts"),
        );
        expect(externalSchemaFileExists).toBe(false);
      }),
  );

  it.effect(
    "recovers a partially applied rename without leaving temporary files",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath } =
          yield* makeGroupFixture("groups/jobs");
        const originalConvexModules = yield* renderConvexModules(packageRoot);
        yield* ConvexModules.write(originalConvexModules);
        yield* fileSystem.rename(
          absolutePath("confect/groups"),
          absolutePath("confect/moved"),
        );
        const renamedGroupConvexModules =
          yield* renderConvexModules(packageRoot);
        const renamedWrapperFilePath = absolutePath("convex/moved/jobs.ts");
        const installationError = yield* ConvexModules.write(
          renamedGroupConvexModules,
        ).pipe(failInstallation(renamedWrapperFilePath), Effect.flip);
        expect(installationError).toMatchObject({
          _tag: "PlatformError",
          reason: { _tag: "PermissionDenied" },
        });
        const directoryEntries = yield* fileSystem.readDirectory(
          absolutePath("convex/moved"),
        );
        expect(directoryEntries).toEqual([]);
        const reloadedConvexModules = yield* renderConvexModules(packageRoot);
        const specFilePath = absolutePath("confect/_generated/spec.ts");
        const previousContents = yield* fileSystem.readFileString(specFilePath);
        yield* fileSystem.writeFileString(
          specFilePath,
          "\uFEFF" + previousContents,
        );
        const modifiedOutputError = yield* Effect.flip(
          ConvexModules.write(reloadedConvexModules),
        );
        expect(modifiedOutputError).toMatchObject({
          _tag: "ModifiedOutputError",
          absoluteFilePath: specFilePath,
        });
        yield* fileSystem.writeFileString(specFilePath, previousContents);
        const recoveryWrite = yield* ConvexModules.write(reloadedConvexModules);
        expect(recoveryWrite.writtenFilePaths).toEqual([
          renamedWrapperFilePath,
        ]);
        expect(recoveryWrite.removedFilePaths).toContain(
          absolutePath("convex/groups/jobs.ts"),
        );
        const repeatedWrite = yield* ConvexModules.write(reloadedConvexModules);
        expect(repeatedWrite.writtenFilePaths).toEqual([]);
        expect(repeatedWrite.removedFilePaths).toEqual([]);
      }),
  );

  it.effect.each(["node:async_hooks", "async_hooks"])(
    "allows the Convex subset of %s without allowing Node-only exports",
    (moduleSpecifier) =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/http.ts",
          `import { AsyncLocalStorage as Storage, AsyncResource } from "${moduleSpecifier}";
export default { Storage, AsyncResource };`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "confect/http.ts",
          `import "${moduleSpecifier}";
import type * as Hooks from "${moduleSpecifier}";
export type Hook = typeof Hooks.createHook;
export { AsyncLocalStorage as Storage, AsyncResource } from "${moduleSpecifier}";
export default {};`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "confect/http.ts",
          `export { AsyncResource, createHook } from "${moduleSpecifier}";
export default {};`,
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(error).toMatchObject({
          _tag: "NodeDependencyError",
          requirement: { moduleSpecifier },
        });
      }),
  );

  it.effect.each([
    `import * as hooks from "node:async_hooks"; export default () => hooks.createHook({});`,
    `import hooks from "async_hooks"; export default hooks;`,
    `export default async () => (await import("node:async_hooks")).createHook({});`,
    `export * as hooks from "async_hooks"; export default {};`,
    `import { createHook } from "./hooks"; createHook({}); export default {};`,
  ])("requires explicit async_hooks bindings in isolates: %s", (source) =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile("confect/hooks.ts", `export * from "node:async_hooks";`);
      yield* writeFile("confect/dependencies.nodeAction.ts", source);
      yield* plan(packageRoot);
      yield* writeFile("confect/http.ts", source);
      const error = yield* Effect.flip(plan(packageRoot));
      expect(ConvexApp.NodeDependencyError.is(error)).toBe(true);
      expect(error.message).toContain("named imports or re-exports");
    }),
  );

  it.effect.each([true, false])(
    "rejects nested verbatimModuleSyntax=%s only when it changes runtime imports",
    (nestedVerbatim) =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"verbatimModuleSyntax":${!nestedVerbatim}}}`,
        );
        yield* writeFile("confect/tsconfig.json", `{"extends":"./base.json"}`);
        yield* writeFile(
          "confect/base.json",
          `{"compilerOptions":{"verbatimModuleSyntax":${nestedVerbatim}}}`,
        );
        yield* writeFile(
          "confect/setup.ts",
          `import "node:fs"; export class Wire {}`,
        );
        yield* writeFile(
          "confect/http.ts",
          `import "./api/router"; export default {};`,
        );
        for (const source of [
          `import { Wire } from "../setup"; export type Message = Wire;`,
          `export { type Wire } from "../setup";`,
        ]) {
          yield* writeFile("confect/api/router.ts", source);
          const error = yield* Effect.flip(plan(packageRoot));
          expect(error).toMatchObject({
            _tag: "ImportElisionConflictError",
            absoluteFilePath: absolutePath("confect/api/router.ts"),
            configurationFilePath: absolutePath("confect/tsconfig.json"),
            appVerbatimModuleSyntax: !nestedVerbatim,
          });
          expect(error.message).toContain("verbatimModuleSyntax");
        }
        yield* writeFile(
          "confect/api/router.ts",
          `import type { Wire } from "../setup"; export type Message = Wire;`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "confect/api/router.ts",
          `import { Wire } from "../setup"; export default Wire;`,
        );
        const runtimeError = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.NodeDependencyError.is(runtimeError)).toBe(true);
        yield* writeFile(
          "confect/api/router.ts",
          `import { Wire } from "../setup"; export type Message = Wire;`,
        );
        yield* writeFile(
          "confect/api/tsconfig.json",
          `{"extends":"../../tsconfig.json"}`,
        );
        yield* writeFile("confect/setup.ts", `export class Wire {}`);
        const app = yield* plan(packageRoot);
        expect(app.dependencyPaths).toContain(
          absolutePath("confect/api/tsconfig.json"),
        );
      }),
  );

  it.effect.each(["src/functions", "confect/_generated"])(
    "rejects a linked functions root at %s that breaks sibling imports or aliases an output",
    (target) =>
      Effect.gen(function* () {
        const { packageRoot, fileSystem, absolutePath } =
          yield* ProjectFixture.make;
        yield* fileSystem.makeDirectory(absolutePath(target), {
          recursive: true,
        });
        yield* fileSystem.remove(absolutePath("convex"), { recursive: true });
        yield* fileSystem.symlink(absolutePath(target), absolutePath("convex"));
        const app = yield* load(packageRoot);
        const error = yield* ConvexApp.fromConfectApp(app).pipe(
          Effect.fromResult,
          Effect.flip,
        );
        expect(error).toMatchObject({
          _tag: "IncompatibleOutputRootsError",
          physicalFunctionsDirectory: absolutePath(target),
          physicalConfectDirectory: absolutePath("confect"),
        });
      }),
  );

  it.effect("keeps logical outputs under a shared linked parent", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, fileSystem, absolutePath } =
        yield* ProjectFixture.make;
      yield* writeFile("convex.json", `{"functions":"backend/functions"}`);
      yield* fileSystem.makeDirectory(absolutePath("src/functions"), {
        recursive: true,
      });
      yield* fileSystem.makeDirectory(absolutePath("src/confect"));
      yield* fileSystem.symlink(absolutePath("src"), absolutePath("backend"));
      const convexApp = yield* plan(packageRoot);
      const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
      expect(renderedConvexModules.modules[1]).toMatchObject({
        logicalModulePath: "backend/functions/schema.ts",
        imports: [{ moduleSpecifier: "../confect/_generated/convexSchema" }],
      });
      yield* ConvexModules.write(renderedConvexModules);
      const schemaSourceText = yield* fileSystem.readFileString(
        absolutePath("src/functions/schema.ts"),
      );
      expect(schemaSourceText).toBe(
        renderedConvexModules.modules[1].sourceText,
      );
    }),
  );

  it.effect.each(["tsx", "jsx"])(
    "does not silently ignore a local .%s dependency of an optional entry",
    (extension) =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/http.ts",
          `import "./shared.${extension}"; export default {};`,
        );
        yield* writeFile(`confect/shared.${extension}`, `import "node:fs";`);
        const error = yield* Effect.flip(plan(packageRoot));
        expect(error).toMatchObject({
          _tag: "UnsupportedJsxError",
          absoluteFilePath: absolutePath(`confect/shared.${extension}`),
        });
      }),
  );

  it.effect(
    "does not infer isolate requirements from a worker-selected package branch",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "node_modules/conditional/package.json",
          `{"type":"module","exports":{"node":"./native.js","default":"./portable.js"}}`,
        );
        yield* writeFile(
          "node_modules/conditional/native.js",
          `import "node:fs";`,
        );
        yield* writeFile("node_modules/conditional/portable.js", `export {};`);
        yield* writeFile(
          "confect/tables/jobs.ts",
          `import "conditional";
import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "node_modules/conditional/native.js",
          `import "@confect/server";`,
        );
        const error = yield* Effect.flip(load(packageRoot));
        expect(ConfectApp.ServerImportError.is(error)).toBe(true);
      }),
  );

  it.effect(
    "checks emitted TypeScript bindings, not erased types or shadowed names",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"verbatimModuleSyntax":false}}`,
        );
        yield* writeFile(
          "confect/http.ts",
          `import { Stats } from "node:fs";
export type FileStats = Stats;
export default (Stats: string) => Stats;`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"verbatimModuleSyntax":true}}`,
        );
        const verbatimError = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.NodeDependencyError.is(verbatimError)).toBe(true);
        yield* writeFile("tsconfig.json", "{}");
        for (const source of [
          `import "node:fs"; export default {};`,
          `import { Stats } from "node:fs"; export default Stats;`,
        ]) {
          yield* writeFile("confect/http.ts", source);
          const error = yield* Effect.flip(plan(packageRoot));
          expect(ConvexApp.NodeDependencyError.is(error)).toBe(true);
        }
        yield* writeFile(
          "confect/http.ts",
          `import "./shared.js"; export default {};`,
        );
        yield* writeFile(
          "confect/shared.js",
          `import { Stats } from "node:fs";`,
        );
        const javascriptError = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.NodeDependencyError.is(javascriptError)).toBe(true);
      }),
  );

  it.effect.each([
    "Effect.promise(async () => finalized)",
    "Effect.uninterruptible(Effect.never)",
  ])(
    "rejects an asynchronous registration layer before rendering: %s",
    (registration) =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* makeGroupFixture("jobs");
        yield* writeFile(
          "confect/jobs.impl.ts",
          `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import groupSpec from "./jobs.spec";
const finalized = GroupImpl.make(groupSpec).pipe(
  Layer.provide(FunctionImpl.make(groupSpec, "run", () => Effect.succeed(null))),
  GroupImpl.finalize,
);
export default Layer.unwrap(${registration});`,
        );
        const error = yield* Effect.flip(load(packageRoot));
        expect(error).toMatchObject({
          _tag: "AsyncRegistrationError",
          groupImpl: { absoluteFilePath: absolutePath("confect/jobs.impl.ts") },
        });
      }),
  );

  it.effect(
    "plans an action from validated sources without rereading the project",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } =
          yield* makeGroupFixture("queue/jobs");
        yield* writeFile(
          "confect/dependencies.action.ts",
          "export default {};",
        );
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          "export default {};",
        );
        const confectApp = yield* load(packageRoot);
        const [group] = confectApp.groups;
        expect(group).toMatchObject({
          groupName: "queue/jobs",
          groupSpec: {
            logicalModulePath: "confect/queue/jobs.spec.ts",
            exportName: "default",
          },
          groupImpl: {
            logicalModulePath: "confect/queue/jobs.impl.ts",
            exportName: "default",
          },
          runtime: "Convex",
          functionDeclarations: [
            {
              functionName: "run",
              functionVisibility: "public",
              functionType: "action",
              functionProvenance: "Confect",
            },
          ],
        });
        expect(confectApp.dependencyProviders).toHaveLength(2);
        yield* writeFile("convex/queue/convex.config.ts");
        const convexApp = yield* Effect.fromResult(
          ConvexApp.fromConfectApp(confectApp),
        );
        const entry = Array.findFirst(
          convexApp.modules,
          (module) => module.role === "functions",
        );
        expect(entry).toMatchObject({
          value: {
            component: "root",
            logicalModulePath: "convex/queue/jobs.ts",
            registry: {
              logicalModulePath:
                "confect/_generated/registeredFunctions/queue/jobs.ts",
            },
            groupSpec: group.groupSpec,
            groupImpl: group.groupImpl,
            runtime: "Convex",
            dependencyProviders: [{ role: "dependencies.action" }],
            tableNamesModule: undefined,
            exportNames: ["experimental_reuseContext", "run"],
            functionDeclarations: [
              {
                functionName: "run",
                functionType: "action",
                functionVisibility: "public",
                registration: "forward",
              },
            ],
          },
        });
        expect(
          Array.some(convexApp.modules, (module) => "sourceText" in module),
        ).toBe(false);
        expect(ConvexApp.fromConfectApp(confectApp)).toEqual(
          Result.succeed(convexApp),
        );
        const refreshed = yield* load(packageRoot);
        expect(ConvexApp.fromConfectApp(refreshed)).toMatchObject({
          failure: { _tag: "ComponentOwnershipError" },
        });
        const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
        expect(renderedConvexModules.helperModules).toBe(
          confectApp.helperModules,
        );
        expect(ConvexModules.fromConvexApp(convexApp)).toEqual(
          renderedConvexModules,
        );
        expect(group.functionDeclarations[0]).not.toHaveProperty(
          "registration",
        );
        expect(
          Array.some(convexApp.modules, (module) => "sourceText" in module),
        ).toBe(false);
      }),
  );

  it.effect.each(ProjectFixture.Runtime.literals)(
    "loads isolated registrations and deployment roots without tree shaking on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          path.join(import.meta.dirname, "render.ts"),
        ]);
      }),
    60_000,
  );

  it.effect(
    "emits an empty deployment schema but no empty registry or wrapper",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/empty.spec.ts",
          `import { GroupSpec } from "@confect/core"; export default GroupSpec.make();`,
        );
        yield* writeFile(
          "confect/empty.impl.ts",
          `import groupSpec from "./empty.spec";
import { GroupImpl } from "./_generated/server";
export default GroupImpl.finalize(GroupImpl.make(groupSpec));`,
        );
        const convexApp = yield* plan(packageRoot);
        const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
        expect(
          Array.map(renderedConvexModules.modules, ({ role }) => role),
        ).toEqual(["convexSchema", "schema"]);
        expect(renderedConvexModules.modules[0].imports).toHaveLength(1);
        expect(renderedConvexModules.modules[0].imports[0].importClause).toBe(
          "{ defineSchema }",
        );
      }),
  );

  it.effect(
    "reports ineffective reuse and keeps action registries independent of tables",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath } =
          yield* makeGroupFixture("a/b/jobs");
        const convexApp = yield* plan(packageRoot);
        const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
        expect(convexApp.actionOnlySpecsWithContextReuse).toMatchObject([
          { absoluteFilePath: absolutePath("confect/a/b/jobs.spec.ts") },
        ]);
        expect(convexApp.dependencyPaths).toContain(
          absolutePath("convex/a/convex.config.ts"),
        );
        expect(convexApp.dependencyPaths).toContain(
          absolutePath("convex/a/b/convex.config.ts"),
        );
        expect(convexApp.dependencyPaths).toContain(
          absolutePath("convex/a/b/convex.config.js"),
        );
        const registry = Array.findFirst(
          renderedConvexModules.modules,
          ({ role }) => role === "registration",
        );
        expect(registry).toMatchObject({
          value: { functionDeclarations: [{ functionType: "action" }] },
        });
        expect(
          Array.some(renderedConvexModules.modules, ({ sourceText }) =>
            String.includes(sourceText, "tableNames"),
          ),
        ).toBe(false);
      }),
  );

  it.effect(
    "rejects a root module under a nested component without executing its definition",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* makeGroupFixture("nested/queue/jobs");
        yield* writeFile("convex/nested/convex.config.ts");
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.ComponentOwnershipError.is(error)).toBe(true);
        expect(error).toMatchObject({
          groupSpec: {
            absoluteFilePath: absolutePath("confect/nested/queue/jobs.spec.ts"),
          },
          componentDefinitionPath: absolutePath(
            "convex/nested/convex.config.ts",
          ),
        });
      }),
  );

  it.effect("keeps root groups out of a mounted JavaScript component", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, absolutePath } =
        yield* makeGroupFixture("child/jobs");
      yield* writeFile(
        "convex/child/convex.config.js",
        `import { defineComponent } from "convex/server";
export default defineComponent("child");`,
      );
      yield* writeFile(
        "convex/convex.config.ts",
        `import { defineApp } from "convex/server";
import child from "./child/convex.config.js";
const app = defineApp();
app.use(child);
export default app;`,
      );
      const error = yield* Effect.flip(plan(packageRoot));
      expect(error).toMatchObject({
        _tag: "ComponentOwnershipError",
        componentDefinitionPath: absolutePath("convex/child/convex.config.js"),
      });
    }),
  );

  it.effect(
    "rejects case-folded collisions between generated table paths",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        for (const tablePath of ["a/notes", "b/NOTES"]) {
          yield* writeFile(
            `confect/tables/${tablePath}.ts`,
            `import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`,
          );
        }
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.OutputCollisionError.is(error)).toBe(true);
        expect(error).toMatchObject({
          firstFilePath: absolutePath("confect/_generated/tables/notes.ts"),
          secondFilePath: absolutePath("confect/_generated/tables/NOTES.ts"),
        });
      }),
  );

  it.effect.each([
    "_system",
    "_deps",
    "_system/nested",
    "_deps/queryJobs",
    "actions/jobs",
    "jobs$",
    String.repeat("x", 62),
  ])(
    "rejects an unusable Convex path %s rather than changing the identity",
    (groupName) =>
      Effect.gen(function* () {
        const { packageRoot } = yield* makeGroupFixture(groupName);
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.InvalidModulePathError.is(error)).toBe(true);
        expect(error).toMatchObject({ groupName });
      }),
  );

  it.effect("rejects the reserved dependency path even for a Node action", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } =
        yield* makeGroupFixture("actions/_deps");
      yield* writeFile(
        "confect/actions/_deps.spec.ts",
        `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.makeNode().addFunction(FunctionSpec.publicNodeAction({name: "run", returns: () => Schema.Null}));`,
      );
      const error = yield* Effect.flip(plan(packageRoot));
      expect(error).toMatchObject({
        _tag: "InvalidModulePathError",
        groupName: "actions/_deps",
      });
    }),
  );

  it.effect(
    "rejects a callable then export instead of breaking dynamic imports",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { FunctionSpec, GroupSpec } from "@confect/core";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()("then"));`,
        );
        yield* writeFile(
          "confect/jobs.impl.ts",
          `import { queryGeneric } from "convex/server";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import groupSpec from "./jobs.spec";
export default GroupImpl.make(groupSpec).pipe(
  Layer.provide(FunctionImpl.make(groupSpec, "then", queryGeneric(() => 1))),
  GroupImpl.finalize,
);`,
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(error).toMatchObject({
          _tag: "ThenExportError",
          groupSpec: { absoluteFilePath: absolutePath("confect/jobs.spec.ts") },
        });
      }),
  );

  it.effect(
    "rejects a function that would overwrite the context reuse flag",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath } = yield* makeGroupFixture(
          "jobs",
          "experimental_reuseContext",
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.ContextReuseCollisionError.is(error)).toBe(true);
        expect(error).toMatchObject({
          groupSpec: { absoluteFilePath: absolutePath("confect/jobs.spec.ts") },
        });
      }),
  );

  it.effect.each(["$job", "_", String.repeat("x", 65)])(
    "rejects unusable exports named %s",
    (functionName) =>
      Effect.gen(function* () {
        const { packageRoot } = yield* makeGroupFixture("jobs", functionName);
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.InvalidFunctionNameError.is(error)).toBe(true);
        expect(error).toMatchObject({ functionName });
      }),
  );

  it.effect("rejects a mixed-runtime Spec before loading its Impl", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, absolutePath } =
        yield* makeGroupFixture("jobs");
      yield* writeFile(
        "confect/jobs.spec.ts",
        `import { FunctionSpec, GroupSpec } from "@confect/core";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()("read"))
  .addFunction(FunctionSpec.publicNodeAction({ name: "run", returns: () => { throw new Error("forced"); } }));`,
      );
      const error = yield* Effect.flip(plan(packageRoot));
      expect(ConfectApp.InvalidExportError.is(error)).toBe(true);
      expect(error).toMatchObject({
        inspectableSource: {
          absoluteFilePath: absolutePath("confect/jobs.spec.ts"),
        },
      });
    }),
  );

  it.effect(
    "follows inline type re-exports during bundling even without verbatim emit",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          `import "node:fs";
export type Job = string;
export default {};`,
        );
        yield* writeFile("tsconfig.json", `{"extends":"./base.json"}`);
        yield* writeFile(
          "base.json",
          `{"compilerOptions":{"verbatimModuleSyntax":true}}`,
        );
        for (const keyword of ["import", "export"]) {
          yield* writeFile(
            "confect/http.ts",
            `${keyword} { type Job } from "./dependencies.nodeAction"; export default {};`,
          );
          const error = yield* Effect.flip(plan(packageRoot));
          expect(error).toMatchObject({
            _tag: "NodeDependencyError",
            rootFilePath: absolutePath("confect/http.ts"),
            absoluteFilePath: absolutePath(
              "confect/dependencies.nodeAction.ts",
            ),
          });
        }
        yield* writeFile(
          "confect/http.ts",
          `import type { Job } from "./dependencies.nodeAction";
export type { Job as JobId } from "./dependencies.nodeAction"; export default {};`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "base.json",
          `{"compilerOptions":{"verbatimModuleSyntax":false}}`,
        );
        yield* writeFile(
          "confect/http.ts",
          `import { type Job } from "./dependencies.nodeAction";
export type { Job as JobId } from "./dependencies.nodeAction"; export default {};`,
        );
        yield* plan(packageRoot);
        yield* writeFile(
          "confect/http.ts",
          `export { type Job as JobId } from "./dependencies.nodeAction"; export default {};`,
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(error).toMatchObject({
          _tag: "NodeDependencyError",
          rootFilePath: absolutePath("confect/http.ts"),
          absoluteFilePath: absolutePath("confect/dependencies.nodeAction.ts"),
        });
      }),
  );

  it.effect(
    "checks namespace aliases retained by the target without treating type annotations as imports",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/files.ts",
          `import "node:fs"; export namespace Files { export class Stats {} }`,
        );
        for (const [source, nodeImporter] of [
          [
            `import * as FS from "node:fs";
import Stats = FS.Stats;
export type FileStats = Stats;
export default {};`,
            "http",
          ],
          [
            `import * as Source from "./files";
import Stats = Source.Files.Stats;
export type FileStats = Stats;
export default {};`,
            "files",
          ],
          [
            `import { Files } from "./files";
namespace App { export const id = 1; import Stats = Files.Stats; }
export default App;`,
            "files",
          ],
        ] as const) {
          yield* writeFile("confect/http.ts", source);
          const error = yield* Effect.flip(plan(packageRoot));
          expect(error).toMatchObject({
            _tag: "NodeDependencyError",
            absoluteFilePath: absolutePath(`confect/${nodeImporter}.ts`),
          });
        }
        for (const source of [
          `import * as FS from "node:fs"; export type FileStats = FS.Stats;`,
          `import type * as FS from "node:fs"; export type FileStats = FS.Stats;`,
          `import * as FS from "node:fs"; namespace App { import Stats = FS.Stats; export type FileStats = Stats; }`,
          `import * as FS from "node:fs"; namespace App { export namespace FS { export class Stats {} } import Stats = FS.Stats; }`,
          `import * as FS from "node:fs"; declare namespace App { import Stats = FS.Stats; }`,
        ]) {
          yield* writeFile("confect/http.ts", source + " export default {};");
          yield* plan(packageRoot);
        }
      }),
  );

  it.effect(
    "does not treat a surviving type-only clause as a sibling Spec value",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* makeGroupFixture("jobs");
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"verbatimModuleSyntax":true}}`,
        );
        yield* writeFile(
          "confect/jobs.impl.ts",
          `import { type default as Jobs } from "./jobs.spec";
export default {};`,
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConfectApp.MissingSpecImportError.is(error)).toBe(true);
        yield* writeFile("tsconfig.json", "{}");
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec } from "@confect/core";
export class Job {}
export default GroupSpec.make();`,
        );
        yield* writeFile(
          "confect/jobs.impl.ts",
          `import * as Jobs from "./jobs.spec";
import Job = Jobs.Job;
export type JobInput = Job;
export default {};`,
        );
        const aliasError = yield* Effect.flip(plan(packageRoot));
        expect(ConfectApp.MissingSpecImportError.is(aliasError)).toBe(true);
      }),
  );

  it.effect(
    "checks shared and deferred value imports even when a Node provider reaches them first",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* makeGroupFixture("jobs");
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          `import "./shared"; export default {};`,
        );
        yield* writeFile(
          "confect/shared.ts",
          `export const load = () => import("./deferred");`,
        );
        yield* writeFile(
          "confect/deferred.ts",
          `import "node:fs"; throw new Error("executed");`,
        );
        yield* writeFile(
          "confect/http.ts",
          `import "./shared"; export default {};`,
        );
        const error = yield* Effect.flip(plan(packageRoot));
        expect(ConvexApp.NodeDependencyError.is(error)).toBe(true);
        expect(error).toMatchObject({
          rootFilePath: absolutePath("confect/http.ts"),
          absoluteFilePath: absolutePath("confect/deferred.ts"),
          requirement: { _tag: "Import", moduleSpecifier: "node:fs", line: 1 },
        });
      }),
  );

  it.effect(
    "rejects Node-only dependencies of deployment schemas and shared providers",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* makeGroupFixture("jobs");
        yield* writeFile(
          "confect/dependencies.ts",
          `import "./dependencies.nodeAction"; export default {};`,
        );
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          `export default {};`,
        );
        const providerError = yield* Effect.flip(plan(packageRoot));
        expect(providerError).toMatchObject({
          _tag: "NodeDependencyError",
          requirement: { _tag: "NodeSource" },
        });
        yield* writeFile(
          "confect/tables/jobs.ts",
          `import "../fields";
import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`,
        );
        yield* writeFile("confect/fields.ts", `"use node";`);
        const tableError = yield* Effect.flip(plan(packageRoot));
        expect(tableError).toMatchObject({
          _tag: "NodeDependencyError",
          absoluteFilePath: absolutePath("confect/fields.ts"),
          requirement: { _tag: "Directive" },
        });
      }),
  );

  it("keeps the group runtime and isolate registration correlated with the declarations", () => {
    type NodeGroup = Extract<ConfectApp.Group, { runtime: "Node" }>;
    expectTypeOf<NodeGroup["reuseContext"]>().toEqualTypeOf<false>();
    expectTypeOf<
      NodeGroup["functionDeclarations"][number]["functionType"]
    >().toEqualTypeOf<"action">();
    type IsolateGroup = Extract<ConfectApp.Group, { runtime: "Convex" }>;
    expectTypeOf<IsolateGroup["reuseContext"]>().toEqualTypeOf<boolean>();
    expectTypeOf<
      IsolateGroup["functionDeclarations"][number]["functionType"]
    >().toEqualTypeOf<"query" | "mutation" | "action">();
    type IsolateFunction = Extract<
      ConvexApp.ConvexModule,
      { role: "registration"; runtime: "Convex" }
    >["functionDeclarations"][number];
    expectTypeOf<
      Extract<IsolateFunction, { functionProvenance: "Convex" }>["registration"]
    >().toEqualTypeOf<"native">();
    expectTypeOf<
      Extract<
        IsolateFunction,
        { registration: "forward" }
      >["functionProvenance"]
    >().toEqualTypeOf<"Confect">();
  });

  it("keeps Node functions action-only and optional entry modules on the isolate", () => {
    type Module = ConvexModules.RenderedModule;
    type NodeModule = Extract<Module, { runtime: "Node" }>;
    expectTypeOf<
      Extract<Module, { role: "functions" }>["runtime"]
    >().toEqualTypeOf<"Convex" | "Node">();
    expectTypeOf<
      Extract<Module, { role: "schema" }>["runtime"]
    >().toEqualTypeOf<"Convex">();
    expectTypeOf<
      NodeModule["functionDeclarations"][number]["functionType"]
    >().toEqualTypeOf<"action">();
    expectTypeOf<NodeModule["reuseContext"]>().toEqualTypeOf<false>();
    expectTypeOf<NodeModule["role"]>().toEqualTypeOf<
      "registration" | "functions"
    >();
    expectTypeOf<Omit<Module, never>>().not.toMatchTypeOf<Module>();
    type PlannedModule = ConvexApp.ConvexModule;
    expectTypeOf<
      Omit<PlannedModule, never>
    >().not.toMatchTypeOf<PlannedModule>();
    type NodeRegistration = Extract<
      PlannedModule,
      { runtime: "Node"; role: "registration" }
    >;
    expectTypeOf<
      NodeRegistration["functionDeclarations"][0]["functionType"]
    >().toEqualTypeOf<"action">();
    expectTypeOf<
      NodeRegistration["dependencyProviders"][number]["role"]
    >().toEqualTypeOf<"dependencies" | "dependencies.nodeAction">();
    expectTypeOf<NodeRegistration>().not.toHaveProperty("tableNamesModule");
    expectTypeOf<PlannedModule>().not.toHaveProperty("sourceText");
    expectTypeOf<
      Omit<ConfectApp.ConfectApp, never>
    >().not.toMatchTypeOf<ConfectApp.ConfectApp>();
    expectTypeOf<
      Omit<ConvexApp.ConvexApp, never>
    >().not.toMatchTypeOf<ConvexApp.ConvexApp>();
  });
});
