import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as Bootstrap from "../../src/internal/Bootstrap";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ProjectFixture from "../ProjectFixture";

const consumer = `import type { Ref } from "@confect/core";
import type { WorkId } from "@convex-dev/workpool";
import type { ComponentApi } from "@convex-dev/workpool/_generated/component.js";
import refs from "./confect/_generated/refs";
import type { Docs, NotesDoc } from "./confect/_generated/docs";
import { Id, type TableNames } from "./confect/_generated/id";
import { components } from "./confect/_generated/components";
import type { NoteNotFound } from "./confect/notes_and_random/notes.spec";
import type { DatabaseReader } from "./confect/_generated/services";
import type * as Effect from "effect/Effect";
import notesTable from "./confect/_generated/tables/notes";
import { DatabaseReader as Reader } from "./confect/_generated/services";
import * as RuntimeEffect from "effect/Effect";
import type { RegisteredMutation, RegisteredQuery } from "convex/server";
import type * as notes from "./convex/notes_and_random/notes";
import type * as workpool from "./convex/workpool";
import type { enqueue } from "./confect/workpool";

type Equal<Left,Right> = (<T>() => T extends Left ? 1 : 2) extends (<T>() => T extends Right ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type GetOrFailRef = typeof refs.public.notes_and_random.notes.getOrFail;
export type Names = Assert<Equal<TableNames,"notes"|"tags"|"users">>;
export type Note = Assert<Equal<Docs["notes"], NotesDoc>>;
export type Failure = Assert<Equal<Ref.Error<GetOrFailRef>, NoteNotFound>>;
export type Result = Assert<Equal<Ref.Returns<GetOrFailRef>, typeof notesTable.Doc.Type>>;
export type DocumentResult = Assert<Ref.Returns<GetOrFailRef> extends NotesDoc ? NotesDoc extends Ref.Returns<GetOrFailRef> ? true : false : false>;
export type Argument = Assert<Equal<Ref.Args<GetOrFailRef>["noteId"], Id<"notes">>>;
export type ClearAllIsNotPublic = Assert<Equal<"clearAll" extends keyof typeof refs.public.notes_and_random.notes ? true : false,false>>;
export type EnqueueReturnsWorkId = Assert<Equal<Ref.Returns<typeof refs.public.workpool.enqueue>, WorkId>>;
export type EnqueuePreservesNativeType = Assert<Equal<typeof workpool.enqueue, typeof enqueue>>;
export type ClearAllIsInternal = Assert<typeof notes.clearAll extends RegisteredMutation<"internal", infer Args, infer Returns> ? true : false>;
export type GetOrFailAcceptsNoteId = Assert<typeof notes.getOrFail extends RegisteredQuery<"public", infer Args, infer Returns> ? Equal<Args["noteId"], Id<"notes">> : false>;
export type DirectMount = Assert<Equal<typeof components.workpool, ComponentApi<"workpool">>>;
export const system = Id("_storage");
export const read: Effect.Effect<ReadonlyArray<NotesDoc>, never, DatabaseReader> =
  RuntimeEffect.gen(function* () {
    const reader = yield* Reader;
    return yield* reader.table(notesTable).index("by_creation_time").collect().pipe(RuntimeEffect.orDie);
  });`;

layer(NodeServices.layer)("ConfectApp", (it) => {
  it("keeps conventional loading independent of SDK source options", () => {
    expectTypeOf(ConfectApp.fromProject).parameters.toEqualTypeOf<
      [Project.Project]
    >();
  });
  it.effect.each(ProjectFixture.Runtime.literals)(
    "bootstraps without either generated tree on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...ProjectFixture.runtimeArguments(runtime),
          "--conditions=compiler-test",
          path.join(import.meta.dirname, "bootstrap.ts"),
        ]);
      }),
    60_000,
  );

  it.effect(
    "emits precise declarations for the example in both optional property modes",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fileSystem = yield* FileSystem.FileSystem;
        const exampleRoot = path.resolve(
          import.meta.dirname,
          "../../../../apps/example",
        );
        const packageRoot = yield* fileSystem.makeTempDirectoryScoped({
          directory: exampleRoot,
          prefix: "compiler-emit-",
        });
        const absolutePath = (fileName: string) =>
          path.join(packageRoot, fileName);
        yield* fileSystem.writeFileString(
          absolutePath("package.json"),
          `{"type":"module"}`,
        );
        yield* fileSystem.copy(
          path.join(exampleRoot, "confect"),
          absolutePath("confect"),
        );
        yield* fileSystem.remove(absolutePath("confect/_generated"), {
          recursive: true,
        });
        yield* fileSystem.makeDirectory(absolutePath("convex"));
        yield* fileSystem.copy(
          path.join(exampleRoot, "convex/_generated"),
          absolutePath("convex/_generated"),
        );
        yield* fileSystem.writeFileString(
          absolutePath("consumer.ts"),
          consumer,
        );
        yield* fileSystem.writeFileString(
          absolutePath("tsconfig.json"),
          `{
      "compilerOptions":{"target":"ESNext","module":"ESNext","moduleResolution":"Bundler","strict":true,"skipLibCheck":true,"types":["node"],"rootDir":".","outDir":"types","declaration":true,"emitDeclarationOnly":true},
      "include":["confect/**/*.ts","convex/**/*.ts","consumer.ts"]
    }`,
        );
        const project = yield* Project.discover(packageRoot);
        const confectApp = yield* ConfectApp.fromProject(project);
        expect(confectApp.groups).toHaveLength(project.groups.length);
        expect(confectApp.tables).toHaveLength(project.tables.length);
        expect(confectApp.helperModules).not.toHaveLength(0);
        const convexApp = yield* Effect.fromResult(
          ConvexApp.fromConfectApp(confectApp),
        );
        expect(convexApp.componentMounts).toMatchObject([{ name: "workpool" }]);
        const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
        expect(renderedConvexModules.helperModules).toEqual(
          confectApp.helperModules,
        );
        yield* ConvexModules.write(renderedConvexModules);
        const manifestPath = yield* path.fromFileUrl(
          new URL(import.meta.resolve("@effect/tsgo/package.json")),
        );
        for (const exact of ["true", "false"]) {
          yield* ProjectFixture.checkCommand(process.execPath, [
            path.join(path.dirname(manifestPath), "dist/effect-tsgo.cjs"),
            "tsrs",
            "--project",
            absolutePath("tsconfig.json"),
            "--exactOptionalPropertyTypes",
            exact,
          ]);
          const declarations = yield* fileSystem.readFileString(
            absolutePath("types/confect/_generated/services.d.ts"),
          );
          expect(declarations).toContain("DatabaseReaderTag");
          expect(declarations).not.toContain("node_modules");
        }
      }),
    60_000,
  );

  it.effect(
    "keeps physical client helpers lazy and server builders independent of application tables and roots",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/counters.ts",
          `import * as Ref from "effect/Ref";
import * as Effect from "effect/Effect";
export const reads = Ref.makeUnsafe(0);
export const count = () => Effect.runSync(Ref.update(reads, (value) => value + 1));`,
        );
        yield* writeFile(
          "confect/tables/jobs.ts",
          `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { count } from "../counters";
export default Table.make(() => { count(); return Schema.Struct({ name: Schema.String }); });`,
        );
        yield* writeFile(
          "confect/__proto__/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { count } from "../counters";
import jobs from "../_generated/tables/jobs";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name:"list",
  args: () => { count(); return {}; },
  returns: () => { count(); return Schema.Array(jobs.Doc); },
  error: () => { count(); return Schema.String; },
}));`,
        );
        yield* writeFile("confect/__proto__/jobs.impl.ts");
        yield* writeFile("confect/dependencies.nodeAction.ts");
        const project = yield* Project.discover(packageRoot);
        const bootstrap = yield* Bootstrap.fromProject(project);
        for (const {
          logicalModulePath,
          sourceText,
        } of bootstrap.helperModules) {
          yield* writeFile(logicalModulePath, sourceText);
        }
        yield* writeFile(
          "client.ts",
          `import * as NodeAssert from "node:assert/strict";
import * as NodeModule from "node:module";
import * as Ref from "effect/Ref";
import { reads } from "./confect/counters";
NodeModule.registerHooks({
  resolve(moduleSpecifier, context, nextResolve) {
    NodeAssert.ok(!moduleSpecifier.startsWith("@confect/server"), moduleSpecifier);
    return nextResolve(moduleSpecifier, context);
  }
});
const {default: refs} = await import("./confect/_generated/refs");
const list = refs.public.__proto__.jobs.list;
NodeAssert.ok(list);
NodeAssert.equal(Ref.getUnsafe(reads),0);
void list.returns;
NodeAssert.equal(Ref.getUnsafe(reads),2);`,
        );
        yield* ProjectFixture.checkCommand(process.execPath, [
          "--import=tsx",
          absolutePath("client.ts"),
        ]);
        yield* writeFile("confect/tables/jobs.ts");
        yield* writeFile(
          "server.ts",
          `import { Id } from "./confect/_generated/id";
import { FunctionImpl, GroupImpl, MiddlewareImpl } from "./confect/_generated/server";
import { DatabaseReader } from "./confect/_generated/services";
if (!Id("jobs") || !FunctionImpl || !GroupImpl || !MiddlewareImpl || !DatabaseReader) throw new Error("missing service or builder");`,
        );
        yield* ProjectFixture.checkCommand(process.execPath, [
          "--import=tsx",
          absolutePath("server.ts"),
        ]);
      }),
    30_000,
  );

  it.effect(
    "rejects transitive server values before executing client modules",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import "./shared"; throw new Error("executed spec");`,
        );
        yield* writeFile(
          "confect/shared.ts",
          `export { Auth } from "@confect/server";`,
        );
        yield* writeFile("confect/jobs.impl.ts");
        const project = yield* Project.discover(packageRoot);
        const serverImportError = yield* Effect.flip(
          ConfectApp.fromProject(project),
        );
        expect(ConfectApp.ServerImportError.is(serverImportError)).toBe(true);
        expect(serverImportError).toMatchObject({
          importerFilePath: absolutePath("confect/shared.ts"),
          source: project.groups[0].groupSpec,
        });
        yield* writeFile(
          "confect/shared.ts",
          `export const lazy = () => import("@confect/server/Auth");`,
        );
        const lazyImportError = yield* Effect.flip(
          ConfectApp.fromProject(project),
        );
        expect(ConfectApp.StaticImportRequiredError.is(lazyImportError)).toBe(
          true,
        );
        yield* writeFile("confect/shared.ts", `require("@confect/server");`);
        const requireCallError = yield* Effect.flip(
          ConfectApp.fromProject(project),
        );
        expect(ConfectApp.CommonJsError.is(requireCallError)).toBe(true);
        yield* writeFile(
          "node_modules/bridge/package.json",
          `{"type":"module","exports":"./index.js"}`,
        );
        yield* writeFile(
          "node_modules/bridge/index.js",
          `export * from "@confect/server";`,
        );
        yield* writeFile("confect/shared.ts", `import "bridge";`);
        const installedImportError = yield* Effect.flip(
          ConfectApp.fromProject(project),
        );
        expect(ConfectApp.ServerImportError.is(installedImportError)).toBe(
          true,
        );
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"effect/local":["./confect/local.ts"]}}}`,
        );
        yield* writeFile("confect/local.ts", `import "@confect/server";`);
        yield* writeFile("confect/shared.ts", `export {} from "effect/local";`);
        const aliasImportError = yield* Effect.flip(
          ConfectApp.fromProject(project),
        );
        expect(ConfectApp.ServerImportError.is(aliasImportError)).toBe(true);
      }),
  );

  it.effect(
    "requires a sibling value import, a finalized layer and all registrations",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()("list"));`,
        );
        yield* writeFile(
          "confect/jobs.impl.ts",
          `import type spec from "./jobs.spec"; export default {};`,
        );
        const project = yield* Project.discover(packageRoot);
        const failure = Effect.flip(ConfectApp.fromProject(project));
        const missingImport = yield* failure;
        expect(ConfectApp.MissingSpecImportError.is(missingImport)).toBe(true);
        const imports = `import { GroupImpl } from "./_generated/server"; import spec from "./jobs.spec";`;
        yield* writeFile(
          "confect/jobs.impl.ts",
          `${imports} export default GroupImpl.make(spec);`,
        );
        const unfinalized = yield* failure;
        expect(ConfectApp.InvalidImplError.is(unfinalized)).toBe(true);
        yield* writeFile(
          "confect/jobs.impl.ts",
          `${imports} export default GroupImpl.finalize(GroupImpl.make(spec));`,
        );
        const missingFunction = yield* failure;
        expect(missingFunction).toMatchObject({
          _tag: "RegistrationError",
          missingFunctionNames: ["list"],
        });
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Schema from "effect/Schema";
class Gate extends MiddlewareSpec.MiddlewareSpec()("Gate",{ options: () => Schema.Struct({limit:Schema.Number}), functionTypes:{query:true,mutation:false,action:false} }) {}
export default GroupSpec.make().middleware(Gate,{limit:2}).middleware(Gate,{limit:2});`,
        );
        const duplicateMiddleware = yield* failure;
        expect(duplicateMiddleware).toMatchObject({
          _tag: "InvalidMiddlewareError",
          middlewareKey: "Gate",
        });
      }),
    30_000,
  );

  it.effect(
    "requires the owning app to migrate mixed CommonJS helpers to ESM",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile("package.json", `{"type":"commonjs"}`);
        yield* writeFile(
          "confect/bridge.js",
          `module.exports = require("./_generated/id").Id("jobs");`,
        );
        yield* writeFile(
          "confect/tables/jobs.ts",
          `import { Table } from "@confect/core";
import { Id } from "../_generated/id";
import jobId from "../bridge.js";
if (!Id("jobs") || !jobId) throw new Error("missing ID");
export default Table.make(() => { throw new Error("forced fields"); });`,
        );
        const failure = yield* Effect.flip(Project.discover(packageRoot));
        expect(Project.PackageTypeError.is(failure)).toBe(true);
        expect(failure.message).toContain('"type": "module"');
      }),
  );

  it.effect("does not resolve package imports to stale generated files", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "package.json",
        `{"type":"module","imports":{"#old":"./confect/_generated/obsolete.ts"}}`,
      );
      yield* writeFile("confect/http.ts", `import "#old"; export default {};`);
      const project = yield* Project.discover(packageRoot);
      yield* writeFile("confect/_generated/obsolete.ts", "export {};");
      const staleImport = yield* Effect.flip(ConfectApp.fromProject(project));
      expect(staleImport).toMatchObject({
        _tag: "HelperPathError",
        moduleSpecifier: "#old",
      });
    }),
  );

  it.effect(
    "requires built ESM workspace exports and rejects path bypasses",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile, fileSystem } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@neighbor/*":["./neighbor/*"]}}}`,
        );
        yield* writeFile(
          "neighbor/package.json",
          `{"name":"neighbor","type":"module","exports":{".":"./index.js","./raw":"./raw.ts","./legacy":"./legacy.cjs"}}`,
        );
        yield* writeFile("neighbor/index.js", `export const present = true;`);
        yield* writeFile("neighbor/raw.ts", `export const present = true;`);
        yield* writeFile("neighbor/legacy.cjs", `module.exports = {};`);
        yield* fileSystem.makeDirectory(absolutePath("node_modules"));
        yield* fileSystem.symlink(
          absolutePath("neighbor"),
          absolutePath("node_modules/neighbor"),
        );
        yield* writeFile(
          "confect/http.ts",
          `import "neighbor"; export default {};`,
        );
        const project = yield* Project.discover(packageRoot);
        yield* ConfectApp.fromProject(project);
        for (const moduleSpecifier of [
          "../neighbor/index.js",
          "@neighbor/index",
          "neighbor/raw",
          "neighbor/legacy",
        ]) {
          yield* writeFile(
            "confect/http.ts",
            `import "${moduleSpecifier}"; export default {};`,
          );
          const failure = yield* Effect.flip(ConfectApp.fromProject(project));
          expect(failure).toMatchObject({
            _tag: "PackageBoundaryError",
            moduleSpecifier,
            importerFilePath: absolutePath("confect/http.ts"),
          });
          expect(failure.message).toContain("built ESM");
        }
      }),
  );

  it.effect(
    "checks lazy modules and rejects dynamic declaration and helper paths",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "confect/http.ts",
          `export default () => import("./lazy");`,
        );
        yield* writeFile(
          "confect/lazy.ts",
          `throw new Error("not evaluated");`,
        );
        const project = yield* Project.discover(packageRoot);
        const app = yield* ConfectApp.fromProject(project);
        expect(app.dependencyPaths).toContain(absolutePath("confect/lazy.ts"));
        for (const [sourceText, tag] of [
          [
            `export const load = () => import("./_generated/refs");`,
            "StaticImportRequiredError",
          ],
          [`export {Id} from "./_generated/id";`, "HelperPathError"],
          [
            `import {Id as local} from "./_generated/id"; export { local as Id };`,
            "HelperPathError",
          ],
          [
            `import * as helpers from "./_generated/id"; export default helpers;`,
            "HelperPathError",
          ],
          [
            `export const load = (file: string) => import(\`./\${file}\`);`,
            "ComputedImportError",
          ],
          [`import value = require("./value");`, "CommonJsError"],
          [`const lazy = () => require("./x");`, "CommonJsError"],
          [`module["exports"] = {};`, "CommonJsError"],
        ]) {
          yield* writeFile("confect/lazy.ts", sourceText);
          const failure = yield* Effect.flip(ConfectApp.fromProject(project));
          expect(failure).toMatchObject({
            _tag: tag,
            importerFilePath: absolutePath("confect/lazy.ts"),
            line: 1,
          });
        }
      }),
  );

  it.effect("checks literal handler dependencies without executing them", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "confect/http.ts",
        `export default () => import("optional-library");`,
      );
      const project = yield* Project.discover(packageRoot);
      const missing = yield* Effect.flip(ConfectApp.fromProject(project));
      expect(ConfectApp.UnresolvedImportError.is(missing)).toBe(true);
      yield* writeFile(
        "confect/http.ts",
        `export default () => import("../convex/_generated/api.js");`,
      );
      const missingSdk = yield* Effect.flip(ConfectApp.fromProject(project));
      expect(missingSdk).toMatchObject({
        _tag: "MissingSdkError",
        moduleSpecifier: "../convex/_generated/api.js",
      });
      expect(missingSdk.message).toContain("convex codegen");
    }),
  );

  it.effect("requires failed validation to cover the requested Impl", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "confect/jobs.spec.ts",
        `import * as NodeWorkerThreads from "node:worker_threads";
const { groupSpec, groupImpl } = NodeWorkerThreads.workerData.request.sources[0];
NodeWorkerThreads.parentPort.postMessage({
  _tag: "ValidationFailure",
  failure: { _tag: "InvalidImplError", groupImpl },
  dependencyPaths: [groupSpec.absoluteFilePath]
});
export default {};`,
      );
      yield* writeFile(
        "confect/jobs.impl.ts",
        `import spec from "./jobs.spec"; export default spec;`,
      );
      const project = yield* Project.discover(packageRoot);
      const failure = yield* Effect.flip(ConfectApp.fromProject(project));
      expect(ConfectApp.InvalidResponseError.is(failure)).toBe(true);
      expect(failure).toMatchObject({
        dependencyPaths: [
          project.groups[0].groupImpl.absoluteFilePath,
          project.groups[0].groupSpec.absoluteFilePath,
        ],
      });
    }),
  );

  it.effect(
    "checks the assembled refs before Impls even without an explicit import",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/notes.spec.ts",
          `import { FunctionSpec, GroupSpec } from "@confect/core";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()("list"));`,
        );
        yield* writeFile(
          "confect/notes.impl.ts",
          `import spec from "./notes.spec";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "list", () => { throw new Error("executed handler"); })),
  GroupImpl.finalize,
);`,
        );
        yield* writeFile(
          "confect/notes/list.spec.ts",
          `import { GroupSpec } from "@confect/core";
export default GroupSpec.make();`,
        );
        yield* writeFile(
          "confect/notes/list.impl.ts",
          `import spec from "./list.spec";
import { GroupImpl } from "../_generated/server";
export default GroupImpl.finalize(GroupImpl.make(spec));`,
        );
        const project = yield* Project.discover(packageRoot);
        const collision = yield* Effect.flip(ConfectApp.fromProject(project));
        expect(collision).toMatchObject({
          _tag: "RefsLoadError",
          cause: expect.stringContaining("notes:list"),
        });
      }),
  );

  it.effect("accepts a namespace as an optional entry's default export", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, absolutePath } =
        yield* ProjectFixture.make;
      yield* writeFile(
        "confect/auth.ts",
        `export * as default from "./providers";`,
      );
      yield* writeFile(
        "confect/providers.ts",
        `throw new Error("unexpected execution"); export const providers = [];`,
      );
      const app = yield* Project.discover(packageRoot).pipe(
        Effect.flatMap(ConfectApp.fromProject),
      );
      expect(app.dependencyPaths).toContain(
        absolutePath("confect/providers.ts"),
      );
    }),
  );

  it.effect(
    "validates optional entry syntax, default exports and transitive imports without running them",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile("confect/crons.ts", `export default ;`);
        const project = yield* Project.discover(packageRoot);
        const failure = Effect.flip(ConfectApp.fromProject(project));
        const syntax = yield* failure;
        expect(ConfectApp.ModuleReadError.is(syntax)).toBe(true);
        yield* writeFile(
          "confect/crons.ts",
          `throw new Error("not called"); export const jobs = {};`,
        );
        const noDefault = yield* failure;
        expect(ConfectApp.MissingDefaultExportError.is(noDefault)).toBe(true);
        yield* writeFile(
          "confect/crons.ts",
          `export default interface Jobs {}`,
        );
        const erased = yield* failure;
        expect(ConfectApp.MissingDefaultExportError.is(erased)).toBe(true);
        yield* writeFile(
          "confect/crons.ts",
          `export { default } from "./jobs";`,
        );
        yield* writeFile(
          "confect/jobs.ts",
          `import "./missing"; export default {};`,
        );
        const missing = yield* failure;
        expect(missing).toMatchObject({
          _tag: "UnresolvedImportError",
          moduleSpecifier: "./missing",
        });
        yield* writeFile(
          "confect/jobs.ts",
          `import { missing } from "./_generated/services"; export default missing;`,
        );
        const missingExport = yield* failure;
        expect(missingExport).toMatchObject({
          _tag: "MissingHelperExportError",
          exportName: "missing",
        });
      }),
  );

  it.effect("rejects invalid apps and ambiguous document aliases", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile("convex/convex.config.ts", `export default {};`);
      const project = yield* Project.discover(packageRoot);
      const invalid = yield* Effect.flip(ConfectApp.fromProject(project));
      expect(ConfectApp.ApplicationDefinitionError.is(invalid)).toBe(true);
      for (const name of ["user_profiles", "userProfiles"]) {
        yield* writeFile(`confect/tables/${name}.ts`);
      }
      const duplicate = yield* Project.discover(packageRoot).pipe(
        Effect.flatMap(ConfectApp.fromProject),
        Effect.flip,
      );
      expect(duplicate).toMatchObject({
        _tag: "DuplicateDocumentAliasError",
        documentAlias: "UserProfilesDoc",
      });
    }),
  );

  it.effect("retains acronyms and digit boundaries in document aliases", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      for (const name of ["httpURL", "user42foo", "user___ID"]) {
        yield* writeFile(`confect/tables/${name}.ts`);
      }
      const bootstrap = yield* Project.discover(packageRoot).pipe(
        Effect.flatMap(Bootstrap.fromProject),
      );
      const docsModule = Array.findFirst(
        bootstrap.helperModules,
        ({ logicalModulePath }) =>
          logicalModulePath === "confect/_generated/docs.ts",
      ).pipe(Option.getOrThrow);
      expect(docsModule.sourceText).toContain("type HttpURLDoc =");
      expect(docsModule.sourceText).toContain("type User42fooDoc =");
      expect(docsModule.sourceText).toContain("type UserIDDoc =");
    }),
  );
});
