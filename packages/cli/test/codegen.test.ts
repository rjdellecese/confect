import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import { Table } from "@confect/core";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { assert, expect, layer } from "@effect/vitest";
import { vi } from "vitest";
import * as esbuild from "esbuild";
import * as Bundler from "@confect/cli/Bundler";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Order from "effect/Order";
import * as TestClock from "effect/testing/TestClock";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import {
  codegenHandler,
  generateWithSnapshot,
  updateDeclarations,
} from "@confect/cli/confect/codegen";
import * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import { SpecModulePath } from "@confect/cli/SpecModulePath";
import { TableModulePath } from "@confect/cli/TableModulePath";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import {
  discover as discoverTables,
  validate as validateTables,
} from "@confect/cli/TableModule";
import * as Project from "./integration/Project";
import type * as RootDependencies from "@confect/cli/RootDependencies";
import * as templates from "@confect/cli/templates";

vi.mock("esbuild", (importOriginal) =>
  importOriginal<typeof esbuild>().then((original) => ({
    ...original,
    build: vi.fn<typeof original.build>(original.build),
  })),
);

const noRootDependencies: RootDependencies.Paths = {
  all: Option.none(),
  query: Option.none(),
  mutation: Option.none(),
  action: Option.none(),
  nodeAction: Option.none(),
};

layer(Project.layer)(
  "codegenHandler in installed and workspace-linked consumer projects",
  (it) => {
    it.effect(
      "matches fresh output with workspace-linked dependencies",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const installed = yield* Project.make;
          yield* installed.provide(codegenHandler);
          const expected = yield* installed.generatedFiles;
          const installedBundle = yield* installed.provide(
            Bundler.bundle(
              path.join(installed.root, "confect/tables/notes.ts"),
            ),
          );
          expect(
            Array.dedupe(
              Array.map(
                Array.filter(
                  Array.flatMap(
                    Record.values(installedBundle.metafile.inputs),
                    (input) => input.imports,
                  ),
                  (imported) => imported.original === "@confect/core",
                ),
                (imported) => Boolean(imported.external),
              ),
            ),
          ).toEqual([true]);
          const workspace = yield* Project.make;
          const workspaceModules = path.join(workspace.root, "node_modules");
          yield* fs.remove(workspaceModules);
          yield* fs.symlink(
            path.resolve(import.meta.dirname, "../node_modules"),
            workspaceModules,
          );
          yield* workspace.provide(codegenHandler);
          const actual = yield* workspace.generatedFiles;
          expect(actual).toEqual(expected);
          const workspaceBundle = yield* workspace.provide(
            Bundler.bundle(
              path.join(workspace.root, "confect/tables/notes.ts"),
            ),
          );
          expect(
            Array.dedupe(
              Array.map(
                Array.filter(
                  Array.flatMap(
                    Record.values(workspaceBundle.metafile.inputs),
                    (input) => input.imports,
                  ),
                  (imported) => imported.original === "@confect/core",
                ),
                (imported) => Boolean(imported.external),
              ),
            ),
          ).toEqual([false]);
          expect(
            Record.keys(installedBundle.metafile.inputs).length,
          ).toBeLessThan(Record.keys(workspaceBundle.metafile.inputs).length);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each(["schema", "nested/."])(
      "rejects invalid on-disk group %s before replacing the Convex schema",
      (group) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const spec = `${group}.spec.ts`;
          yield* fs.makeDirectory(
            path.dirname(path.join(project.root, "confect", spec)),
            { recursive: true },
          );
          yield* project.write(
            `confect/${spec}`,
            'import { GroupSpec } from "@confect/core"; export default GroupSpec.make();',
          );
          yield* project.write(
            `confect/${group}.impl.ts`,
            "export default {};",
          );
          const previousSchema = "export default {};\n";
          yield* project.write("convex/schema.ts", previousSchema);
          const result = yield* project
            .provide(codegenHandler)
            .pipe(Effect.result);
          assert(result._tag === "Failure");
          expect(result.failure).toMatchObject({
            _tag: "SnapshotError",
            reason: "NoncanonicalPath",
            relativePath: spec,
          });
          const contents2 = yield* fs.readFileString(
            path.join(project.root, "convex/schema.ts"),
          );
          expect(contents2).toBe(previousSchema);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each([
      "http.ts",
      "crons.ts",
      "auth.ts",
      "dependencies.ts",
      "dependencies.query.ts",
      "dependencies.mutation.ts",
      "dependencies.action.ts",
      "dependencies.nodeAction.ts",
    ])(
      "checks optional module %s and recovers after compile errors",
      (file) =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          for (const contents of [
            "export default ;",
            'export { default } from "./missing-optional-dependency";',
          ]) {
            yield* project.write(`confect/${file}`, contents);
            const result = yield* project
              .provide(codegenHandler)
              .pipe(Effect.result);
            assert(result._tag === "Failure");
            expect(result.failure).toMatchObject({
              _tag: "BundleFailedError",
              errors: [
                expect.objectContaining({
                  location: expect.objectContaining({ file }),
                }),
              ],
            });
          }
          yield* project.write(
            `confect/${file}`,
            'throw new Error("Optional runtime must not execute"); export default {};',
          );
          yield* project.provide(codegenHandler);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "checks optional modules after their generated dependencies exist without evaluating them",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          for (const file of ["http.ts", "crons.ts", "auth.ts"]) {
            yield* project.write(
              `confect/${file}`,
              'import "./_generated/registeredFunctions/notes"; import "../convex/notes"; throw new Error("Optional runtime must not execute"); export default {};',
            );
          }
          yield* project.provide(codegenHandler);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "binds every group to the root dependencies only while confect/dependencies.ts exists",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* fs.makeDirectory(path.join(project.root, "confect/groups"));
          yield* project.write(
            "confect/groups/empty.spec.ts",
            'import { GroupSpec } from "@confect/core"; export default GroupSpec.make();',
          );
          yield* project.write(
            "confect/groups/empty.impl.ts",
            'import { GroupImpl } from "../_generated/server"; import emptySpec from "./empty.spec"; export default GroupImpl.make(emptySpec).pipe(GroupImpl.finalize);',
          );
          yield* project.write(
            "confect/jobs.spec.ts",
            'import { GroupSpec } from "@confect/core"; export default GroupSpec.makeNode();',
          );
          yield* project.write(
            "confect/jobs.impl.ts",
            'import { GroupImpl } from "./_generated/server"; import jobsSpec from "./jobs.spec"; export default GroupImpl.make(jobsSpec).pipe(GroupImpl.finalize);',
          );
          yield* project.provide(codegenHandler);
          const withoutRootDependencies = yield* project.generatedFiles;
          const server = path.join("confect/_generated", "server.ts");
          const registries = {
            notes: path.join(
              "confect/_generated",
              "registeredFunctions",
              "notes.ts",
            ),
            jobs: path.join(
              "confect/_generated",
              "registeredFunctions",
              "jobs.ts",
            ),
            empty: path.join(
              "confect/_generated",
              "registeredFunctions",
              "groups",
              "empty.ts",
            ),
          };
          expect(withoutRootDependencies[server]).toBe(
            templates.serverBuilders({
              rootDependenciesImportPaths: noRootDependencies,
            }),
          );
          for (const registry of Record.values(registries)) {
            expect(withoutRootDependencies[registry]).not.toContain(
              "rootDependencies",
            );
          }

          yield* project.write(
            "confect/dependencies.ts",
            Project.rootDependencies,
          );
          yield* project.provide(codegenHandler);
          const withRootDependencies = yield* project.generatedFiles;
          expect(Record.keys(withRootDependencies)).toEqual(
            Record.keys(withoutRootDependencies),
          );
          expect(
            Array.sort(
              Array.filter(
                Record.keys(withRootDependencies),
                (file) =>
                  withRootDependencies[file] !== withoutRootDependencies[file],
              ),
              Order.String,
            ),
          ).toEqual(
            Array.sort([server, ...Record.values(registries)], Order.String),
          );
          expect(withRootDependencies[server]).toBe(
            templates.serverBuilders({
              rootDependenciesImportPaths: {
                ...noRootDependencies,
                all: Option.some("../dependencies"),
              },
            }),
          );
          expect(withRootDependencies[registries.notes]).toContain(
            'import rootDependencies from "../../dependencies";',
          );
          expect(withRootDependencies[registries.notes]).toContain(
            "(tableNames, groupLayer, { all: rootDependencies });",
          );
          expect(withRootDependencies[registries.jobs]).toContain(
            'import rootDependencies from "../../dependencies";',
          );
          expect(withRootDependencies[registries.jobs]).toContain(
            "(groupLayer, { all: rootDependencies });",
          );
          expect(withRootDependencies[registries.empty]).toContain(
            'import rootDependencies from "../../../dependencies";',
          );
          expect(withRootDependencies[registries.empty]).toContain(
            "([], groupLayer, { all: rootDependencies });",
          );

          yield* fs.remove(path.join(project.root, "confect/dependencies.ts"));
          yield* project.provide(codegenHandler);
          const restored = yield* project.generatedFiles;
          expect(restored).toEqual(withoutRootDependencies);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "gives each group only the root dependencies for its own runtime and function types",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write(
            "confect/jobs.spec.ts",
            'import { FunctionSpec, GroupSpec } from "@confect/core"; import * as Schema from "effect/Schema"; export default GroupSpec.makeNode().addFunction(FunctionSpec.publicNodeAction({ name: "platform", returns: () => Schema.String }));',
          );
          yield* project.write(
            "confect/jobs.impl.ts",
            `import { FunctionImpl, GroupImpl } from "./_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Platform } from "./dependencies.nodeAction";
import jobsSpec from "./jobs.spec";
const platform = FunctionImpl.make(jobsSpec, "platform", () => Effect.gen(function* () {
  return yield* Platform;
}));
export default GroupImpl.make(jobsSpec).pipe(Layer.provide(platform), GroupImpl.finalize);
`,
          );
          yield* project.write(
            "confect/dependencies.nodeAction.ts",
            Project.nodeActionDependencies,
          );
          yield* project.provide(codegenHandler);
          const withNodeAction = yield* project.generatedFiles;
          const server = path.join("confect/_generated", "server.ts");
          const notes = path.join(
            "confect/_generated",
            "registeredFunctions",
            "notes.ts",
          );
          const jobs = path.join(
            "confect/_generated",
            "registeredFunctions",
            "jobs.ts",
          );
          expect(withNodeAction[server]).toBe(
            templates.serverBuilders({
              rootDependenciesImportPaths: {
                ...noRootDependencies,
                nodeAction: Option.some("../dependencies.nodeAction"),
              },
            }),
          );
          expect(withNodeAction[notes]).not.toContain("Dependencies");
          expect(withNodeAction[notes]).toContain("(tableNames, groupLayer);");
          expect(withNodeAction[jobs]).toContain(
            'import nodeActionDependencies from "../../dependencies.nodeAction";',
          );
          expect(withNodeAction[jobs]).toContain(
            "(groupLayer, { nodeAction: nodeActionDependencies });",
          );

          for (const [file, contents] of [
            ["dependencies.ts", Project.rootDependencies],
            ["dependencies.query.ts", Project.queryDependencies],
            ["dependencies.mutation.ts", Project.queryDependencies],
            ["dependencies.action.ts", Project.queryDependencies],
          ] as const) {
            yield* project.write(`confect/${file}`, contents);
          }
          yield* project.provide(codegenHandler);
          const withEvery = yield* project.generatedFiles;
          expect(withEvery[server]).toBe(
            templates.serverBuilders({
              rootDependenciesImportPaths: {
                all: Option.some("../dependencies"),
                query: Option.some("../dependencies.query"),
                mutation: Option.some("../dependencies.mutation"),
                action: Option.some("../dependencies.action"),
                nodeAction: Option.some("../dependencies.nodeAction"),
              },
            }),
          );
          expect(
            Array.filter(String.split(withEvery[notes] ?? "", "\n"), (line) =>
              pipe(line, String.includes("ependencies")),
            ),
          ).toEqual([
            'import rootDependencies from "../../dependencies";',
            'import queryDependencies from "../../dependencies.query";',
            expect.stringContaining(
              "(tableNames, groupLayer, { all: rootDependencies, query: queryDependencies });",
            ),
          ]);
          expect(
            Array.filter(String.split(withEvery[jobs] ?? "", "\n"), (line) =>
              pipe(line, String.includes("ependencies")),
            ),
          ).toEqual([
            'import rootDependencies from "../../dependencies";',
            'import nodeActionDependencies from "../../dependencies.nodeAction";',
            expect.stringContaining(
              "(groupLayer, { all: rootDependencies, nodeAction: nodeActionDependencies });",
            ),
          ]);
          for (const file of [
            "dependencies.query.ts",
            "dependencies.mutation.ts",
            "dependencies.action.ts",
            "dependencies.nodeAction.ts",
          ]) {
            const convexFile = yield* fs.exists(
              path.join(project.root, "convex", file),
            );
            expect(convexFile).toBe(false);
          }
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "notifies Convex after explicit codegen even when generated contents are unchanged",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.provide(codegenHandler);
          const before = yield* project.generatedFiles;
          const schema = path.join(project.root, "convex/schema.ts");
          const timestamp = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
          yield* fs.utimes(schema, timestamp, timestamp);
          yield* TestClock.setTime(2000);
          const actual2 = yield* Project.writtenFiles(
            project.provide(codegenHandler),
          );
          expect(actual2).toEqual([]);
          const actual3 = yield* project.generatedFiles;
          expect(actual3).toEqual(before);
          expect(
            Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          ).toBe(2000);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "updates a spec without evaluating unrelated modules and matches full generation",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write("confect/other.spec.ts", Project.spec);
          yield* project.write(
            "confect/other.impl.ts",
            Project.implFor("other"),
          );
          const { snapshot } = yield* project.provide(generateWithSnapshot);
          yield* project.write(
            "confect/notes.spec.ts",
            pipe(
              Project.spec,
              String.replace('name: "list"', 'name: "latest"'),
            ),
          );
          yield* project.write(
            "confect/notes.impl.ts",
            pipe(Project.impl, String.replace('"list"', '"latest"')),
          );
          const bundle = yield* Effect.acquireRelease(
            Effect.sync(() => vi.spyOn(Bundler, "bundle")),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          const next = yield* project.provide(
            updateDeclarations(
              snapshot,
              [
                {
                  _tag: "Spec",
                  relativePath: SpecModulePath.make("notes.spec.ts"),
                },
              ],
              [],
            ),
          );
          expect(
            Array.map(bundle.mock.calls, ([entry]) =>
              path.relative(project.root, entry),
            ),
          ).toEqual([
            path.join("confect", "notes.spec.ts"),
            path.join("confect", "notes.impl.ts"),
          ]);
          expect(
            Array.map(
              [...GenerationSnapshot.functionPaths(next)],
              (fn) => fn.name,
            ).sort(),
          ).toEqual(["latest", "list"]);
          expect(
            Array.map(
              [...GenerationSnapshot.functionPaths(snapshot)],
              (fn) => fn.name,
            ),
          ).toEqual(["list", "list"]);
          const incremental = yield* project.generatedFiles;
          const actual4 = yield* Project.writtenFiles(
            project.provide(codegenHandler),
          );
          expect(actual4).toEqual([]);
          const actual5 = yield* project.generatedFiles;
          expect(actual5).toEqual(incremental);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "checks global parent collisions before validating an updated implementation",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* fs.makeDirectory(path.join(project.root, "confect", "notes"));
          yield* project.write(
            "confect/notes/archived.spec.ts",
            pipe(
              Project.spec,
              String.replace('"./_generated/', '"../_generated/'),
            ),
          );
          yield* project.write(
            "confect/notes/archived.impl.ts",
            pipe(
              Project.implFor("archived"),
              String.replaceAll('"./_generated/', '"../_generated/'),
            ),
          );
          const { snapshot } = yield* project.provide(generateWithSnapshot);
          const before = yield* project.generatedFiles;
          yield* project.write(
            "confect/notes.spec.ts",
            pipe(
              Project.spec,
              String.replace('name: "list"', 'name: "archived"'),
            ),
          );
          const result = yield* project
            .provide(
              updateDeclarations(
                snapshot,
                [
                  {
                    _tag: "Spec",
                    relativePath: SpecModulePath.make("notes.spec.ts"),
                  },
                ],
                [],
              ),
            )
            .pipe(Effect.result);
          assert(result._tag === "Failure");
          expect(result.failure).toMatchObject({
            _tag: "ParentChildNameCollisionError",
            parentSpecPath: "notes.spec.ts",
            childSpecPath: "notes/archived.spec.ts",
            collisionName: "archived",
          });
          const actual6 = yield* project.generatedFiles;
          expect(actual6).toEqual(before);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "updates context reuse alone with fresh-generation parity",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const project = yield* Project.make;
          let { snapshot } = yield* project.provide(generateWithSnapshot);
          const baseline = yield* project.generatedFiles;
          for (const enabled of [true, false]) {
            yield* project.write(
              "confect/notes.spec.ts",
              pipe(
                Project.spec,
                String.replace(
                  "GroupSpec.make()",
                  `GroupSpec.make({ experimental_reuseContext: ${enabled} })`,
                ),
              ),
            );
            snapshot = yield* project.provide(
              updateDeclarations(
                snapshot,
                [
                  {
                    _tag: "Spec",
                    relativePath: SpecModulePath.make("notes.spec.ts"),
                  },
                ],
                [],
              ),
            );
            const generated = yield* project.generatedFiles;
            const entryPoint = generated[path.join("convex", "notes.ts")];
            assert(entryPoint !== undefined);
            expect(
              pipe(
                entryPoint,
                String.includes(
                  "export const experimental_reuseContext = true;",
                ),
              ),
            ).toBe(enabled);
            const writes = yield* Project.writtenFiles(
              project.provide(codegenHandler),
            );
            expect(writes).toEqual([]);
            const fresh = yield* project.generatedFiles;
            expect(fresh).toEqual(generated);
            if (!enabled) {
              expect(generated).toEqual(baseline);
            }
          }
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "updates runtime and removes the last function with fresh-generation parity",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const project = yield* Project.make;
          let { snapshot } = yield* project.provide(generateWithSnapshot);
          yield* project.write(
            "confect/notes.spec.ts",
            pipe(
              Project.spec,
              String.replace("GroupSpec.make()", "GroupSpec.makeNode()"),
              String.replace(
                "FunctionSpec.publicQuery",
                "FunctionSpec.publicNodeAction",
              ),
            ),
          );
          yield* project.write(
            "confect/notes.impl.ts",
            `import { FunctionImpl, GroupImpl } from "./_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import notesSpec from "./notes.spec";
export default GroupImpl.make(notesSpec).pipe(Layer.provide(FunctionImpl.make(notesSpec, "list", () => Effect.succeed([]))), GroupImpl.finalize);
`,
          );
          snapshot = yield* project.provide(
            updateDeclarations(
              snapshot,
              [
                {
                  _tag: "Spec",
                  relativePath: SpecModulePath.make("notes.spec.ts"),
                },
              ],
              [],
            ),
          );
          const nodeOutputs = yield* project.generatedFiles;
          expect(nodeOutputs[path.join("convex", "notes.ts")]).toContain(
            '"use node"',
          );
          const actual7 = yield* Project.writtenFiles(
            project.provide(codegenHandler),
          );
          expect(actual7).toEqual([]);
          const actual8 = yield* project.generatedFiles;
          expect(actual8).toEqual(nodeOutputs);
          yield* project.write(
            "confect/notes.spec.ts",
            'import { GroupSpec } from "@confect/core"; export default GroupSpec.makeNode();\n',
          );
          yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
          const empty = yield* project.provide(
            updateDeclarations(
              snapshot,
              [
                {
                  _tag: "Spec",
                  relativePath: SpecModulePath.make("notes.spec.ts"),
                },
              ],
              [],
            ),
          );
          expect([...GenerationSnapshot.functionPaths(empty)]).toEqual([]);
          const removedOutputs = yield* project.generatedFiles;
          expect(
            Record.has(removedOutputs, path.join("convex", "notes.ts")),
          ).toBe(false);
          const actual9 = yield* Project.writtenFiles(
            project.provide(codegenHandler),
          );
          expect(actual9).toEqual([]);
          const actual10 = yield* project.generatedFiles;
          expect(actual10).toEqual(removedOutputs);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "validates changed tables before affected implementations without rewriting declarations",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const { snapshot } = yield* project.provide(generateWithSnapshot);
          yield* project.write(
            "confect/tables/notes.ts",
            "export default {};\n",
          );
          const failed = yield* project
            .provide(
              updateDeclarations(
                snapshot,
                [
                  {
                    _tag: "Table",
                    relativePath: TableModulePath.make("tables/notes.ts"),
                  },
                ],
                [ImplModulePath.make("notes.impl.ts")],
              ),
            )
            .pipe(Effect.result);
          assert(failed._tag === "Failure");
          expect(failed.failure._tag).toBe("InvalidTableDefaultExportError");
          yield* project.write(
            "confect/tables/notes.ts",
            pipe(
              Project.table,
              String.replace(
                "text: Schema.String",
                "text: Schema.String, archived: Schema.Boolean",
              ),
            ),
          );
          const before = yield* project.generatedFiles;
          yield* project.provide(
            updateDeclarations(
              snapshot,
              [
                {
                  _tag: "Table",
                  relativePath: TableModulePath.make("tables/notes.ts"),
                },
              ],
              [ImplModulePath.make("notes.impl.ts")],
            ),
          );
          const actual11 = yield* project.generatedFiles;
          expect(actual11).toEqual(before);
          const actual12 = yield* Project.writtenFiles(
            project.provide(codegenHandler),
          );
          expect(actual12).toEqual([]);
          const actual13 = yield* project.generatedFiles;
          expect(actual13).toEqual(before);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "shares one build per evaluation phase without changing generated output",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write("confect/tables/labels.ts", Project.table);
          for (const name of ["other", "another"]) {
            yield* project.write(`confect/${name}.spec.ts`, Project.spec);
            yield* project.write(
              `confect/${name}.impl.ts`,
              Project.implFor(name),
            );
          }
          const run = project.provide(codegenHandler);
          vi.mocked(esbuild.build).mockClear();
          const actual14 = yield* Project.writtenFiles(run);
          expect(actual14).not.toEqual([]);
          const batchedOutputs = yield* project.generatedFiles;
          expect(
            Array.filter(
              Array.map(vi.mocked(esbuild.build).mock.calls, ([options]) => {
                const entryPoints = options?.entryPoints ?? {};
                return Array.isArray(entryPoints)
                  ? entryPoints.length
                  : Record.keys(entryPoints).length;
              }),
              (count) => count > 1,
            ),
          ).toEqual([2, 3, 3]);
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              vi
                .spyOn(Bundler, "withBatch")
                .mockImplementation(
                  <A, E, R>(
                    _entries: ReadonlyArray<string>,
                    effect: Effect.Effect<A, E, R>,
                  ) => effect,
                ),
            ),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          const actual15 = yield* Project.writtenFiles(run);
          expect(actual15).toEqual([]);
          const actual16 = yield* project.generatedFiles;
          expect(actual16).toEqual(batchedOutputs);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "bounds spec and impl phases without overlapping them",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          for (const index of Array.range(0, 7)) {
            yield* project.write(
              `confect/group${index}.spec.ts`,
              'import { GroupSpec } from "@confect/core"; export default GroupSpec.make();',
            );
            yield* project.write(
              `confect/group${index}.impl.ts`,
              `import { GroupImpl } from "./_generated/server";
import group${index}Spec from "./group${index}.spec";
export default GroupImpl.make(group${index}Spec).pipe(GroupImpl.finalize);`,
            );
          }
          const active = { spec: 0, impl: 0 };
          const maximum = { spec: 0, impl: 0 };
          let completedSpecs = 0;
          const original = Bundler.bundle;
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              vi.spyOn(Bundler, "bundle").mockImplementation((entry) =>
                Effect.gen(function* () {
                  const phase = pipe(entry, String.endsWith(".spec.ts"))
                    ? "spec"
                    : pipe(entry, String.endsWith(".impl.ts"))
                      ? "impl"
                      : undefined;
                  if (phase === undefined) {
                    return yield* original(entry);
                  }
                  if (phase === "impl") {
                    expect(completedSpecs).toBe(9);
                  }
                  active[phase]++;
                  maximum[phase] = Math.max(maximum[phase], active[phase]);
                  yield* Effect.yieldNow;
                  return yield* original(entry).pipe(
                    Effect.ensuring(
                      Effect.sync(() => {
                        active[phase]--;
                        if (phase === "spec") {
                          completedSpecs++;
                        }
                      }),
                    ),
                  );
                }),
              ),
            ),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          yield* project.provide(codegenHandler);
          expect(maximum).toEqual({ spec: 4, impl: 4 });
          expect(completedSpecs).toBe(9);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "does not bundle the same spec twice during one codegen pass",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const bundle = yield* Effect.acquireRelease(
            Effect.sync(() => vi.spyOn(Bundler, "bundle")),
            (spy) => Effect.sync(() => spy.mockRestore()),
          );
          yield* project.provide(codegenHandler);
          const specBuilds = Array.filter(
            bundle.mock.calls,
            ([entry]) =>
              entry === path.join(project.root, "confect/notes.spec.ts"),
          );
          expect(specBuilds).toHaveLength(1);
          expect(
            Array.map(bundle.mock.calls, ([entry]) => entry),
          ).not.toContain(
            path.join(project.root, "confect/_generated/spec.ts"),
          );
        }).pipe(Effect.scoped),
    );

    it.effect(
      "shares builds for a project that tolerates a missing optional package",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write(
            "confect/optional.ts",
            'export const optional = await import("not-an-installed-package").catch(() => undefined);',
          );
          yield* project.write(
            "confect/notes.impl.ts",
            `import "./optional";\n${Project.impl}`,
          );
          vi.mocked(esbuild.build).mockClear();
          yield* project.provide(codegenHandler);
          expect(
            Array.map(
              [/\.spec\.ts$/, /\.impl\.ts$/, /[\\/]tables[\\/]/],
              (kind) =>
                Array.filter(
                  vi.mocked(esbuild.build).mock.calls,
                  ([options]) =>
                    Array.isArray(options?.entryPoints) &&
                    Array.some(
                      options.entryPoints,
                      (entry) =>
                        Predicate.hasProperty(entry, "in") &&
                        typeof entry.in === "string" &&
                        kind.test(entry.in),
                    ),
                ).length,
            ),
          ).toEqual([1, 1, 1]);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "bootstraps dependent modules once without relying on stale output",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const confect = path.join(project.root, "confect");
          const run = project.provide(codegenHandler);
          const actual17 = yield* Project.writtenFiles(run);
          expect(actual17).not.toEqual([]);
          const actual18 = yield* Project.writtenFiles(run);
          expect(actual18).toEqual([]);
          yield* fs.remove(path.join(confect, "_generated"), {
            recursive: true,
          });
          const actual19 = yield* Project.writtenFiles(run);
          expect(actual19).not.toEqual([]);
          const actual20 = yield* Project.writtenFiles(run);
          expect(actual20).toEqual([]);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);

const fixtureConfect = `${import.meta.dirname}/../../server/test/mock-backend/fixtures/confect`;

const CodegenLayer = Layer.effect(
  ConfectDirectory,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({
      directory: import.meta.dirname,
      prefix: "table-fixture-",
    });
    yield* fs.makeDirectory(path.join(directory, "tables"));
    yield* fs.makeDirectory(path.join(directory, "_generated"));
    for (const file of [
      "tables/events.ts",
      "tables/notes.ts",
      "tables/tags.ts",
      "tables/users.ts",
      "_generated/id.ts",
    ]) {
      yield* fs.copyFile(
        path.join(fixtureConfect, file),
        path.join(directory, file),
      );
    }
    return ConfectDirectory.of({ get: Effect.succeed(directory) });
  }),
).pipe(
  Layer.provideMerge(Layer.mergeAll(NodePath.layer, NodeFileSystem.layer)),
);

layer(CodegenLayer)("TableModule.validate", (it) => {
  it.effect("bounds table bundling to four concurrent builds", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let active = 0;
      let maximum = 0;
      const bundle = yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(Bundler, "bundle").mockImplementation(() =>
            Effect.gen(function* () {
              active++;
              maximum = Math.max(maximum, active);
              if (active === 4) {
                yield* Deferred.succeed(started, undefined);
              }
              yield* Deferred.await(release);
              active--;
              return {
                module: { default: Table.make(() => Schema.Struct({})) },
                metafile: { inputs: {}, outputs: {} },
              };
            }),
          ),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const fiber = yield* validateTables(
        Array.map(Array.range(0, 8), (index) => ({
          relativePath: `tables/t${index}.ts`,
          tableName: `t${index}`,
        })),
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      yield* Effect.yieldNow;
      expect(active).toBe(4);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(fiber);
      expect(maximum).toBe(4);
      expect(bundle).toHaveBeenCalledTimes(9);
    }).pipe(Effect.scoped),
  );
});

layer(CodegenLayer)("TableModule.discover", (it) => {
  it.effect("discovers the fixture tables", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const tables = yield* discoverTables;
      expect(Array.map(tables, (t) => t.tableName).sort()).toEqual([
        "events",
        "notes",
        "tags",
        "users",
      ]);
      for (const table of tables) {
        expect(String.startsWith(`tables${path.sep}`)(table.relativePath)).toBe(
          true,
        );
      }
    }),
  );

  it.effect(
    "rejects a `confect/tables/*.ts` file that does not default-export an UnnamedTable",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const actual21 = yield* ConfectDirectory.get;
        const stowedPath = path.join(actual21, "tables", "stowed.ts");

        yield* Effect.gen(function* () {
          yield* fs.writeFileString(stowedPath, "export default {};\n");
          const tables = yield* discoverTables;
          const result = yield* Effect.result(validateTables(tables));

          assert(result._tag === "Failure");
          expect(result.failure._tag).toBe("InvalidTableDefaultExportError");
        }).pipe(Effect.ensuring(fs.remove(stowedPath).pipe(Effect.orDie)));
      }),
  );

  // Each rejected filename exercises a different validator branch:
  //   - "user-profiles.ts" violates the JS identifier pattern (dash).
  //   - "_internal.ts" starts with `_`, which is reserved for Convex system
  //     tables and excluded by `validateConfectTableIdentifier` even though
  //     `_internal` is a legal JS identifier.
  //   - "import.ts" is a legal-looking identifier but a reserved JS keyword,
  //     so emitting it as a binding in generated files would fail to parse.
  it.effect.each(["user-profiles.ts", "_internal.ts", "import.ts"])(
    "rejects table filename %s",
    (filename) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const actual22 = yield* ConfectDirectory.get;
        const invalidPath = path.join(actual22, "tables", filename);

        yield* Effect.gen(function* () {
          yield* fs.writeFileString(invalidPath, "export default {};\n");
          const result = yield* Effect.result(discoverTables);

          assert(result._tag === "Failure");
          expect(result.failure._tag).toBe("InvalidTableFilenameError");
        }).pipe(Effect.ensuring(fs.remove(invalidPath).pipe(Effect.orDie)));
      }),
  );

  // Names are derived from the basename alone, but the directory is scanned
  // recursively—so two files in different subdirectories can resolve to the
  // same table name. That must fail loudly rather than racing on a shared
  // generated wrapper path/emitting duplicate schema bindings. Two distinct
  // colliding names are seeded so we can assert that *all* collisions are
  // captured in a single pass, not just the first.
  it.effect("rejects every set of files that resolve to the same name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped();
      const tablesDir = path.join(tempDir, "tables");
      yield* fs.makeDirectory(path.join(tablesDir, "a"), { recursive: true });
      yield* fs.makeDirectory(path.join(tablesDir, "b"), { recursive: true });
      yield* fs.writeFileString(
        path.join(tablesDir, "a", "notes.ts"),
        "export default {};\n",
      );
      yield* fs.writeFileString(
        path.join(tablesDir, "b", "notes.ts"),
        "export default {};\n",
      );
      yield* fs.writeFileString(
        path.join(tablesDir, "a", "users.ts"),
        "export default {};\n",
      );
      yield* fs.writeFileString(
        path.join(tablesDir, "b", "users.ts"),
        "export default {};\n",
      );

      const services = yield* Layer.build(
        Layer.succeed(
          ConfectDirectory,
          ConfectDirectory.of({ get: Effect.succeed(tempDir) }),
        ),
      );
      const result = yield* Effect.result(
        discoverTables.pipe(Effect.provideContext(services)),
      );

      assert(result._tag === "Failure");
      assert(result.failure._tag === "DuplicateTableNameError");
      const byName = Record.fromEntries(
        Array.map(result.failure.collisions, (c) => [
          c.tableName,
          [...c.tablePaths].sort(),
        ]),
      );
      expect(byName).toEqual({
        notes: [
          path.join("tables", "a", "notes.ts"),
          path.join("tables", "b", "notes.ts"),
        ],
        users: [
          path.join("tables", "a", "users.ts"),
          path.join("tables", "b", "users.ts"),
        ],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("returns an empty array when there is no tables/ directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tempDir = yield* fs.makeTempDirectoryScoped();

      const services2 = yield* Layer.build(
        Layer.succeed(
          ConfectDirectory,
          ConfectDirectory.of({ get: Effect.succeed(tempDir) }),
        ),
      );
      const tables = yield* discoverTables.pipe(
        Effect.provideContext(services2),
      );

      expect(tables).toEqual([]);
    }).pipe(Effect.scoped),
  );

  // The "tables/ exists but has no .ts files" branch in `listTableFiles`
  // is structurally distinct from the missing-directory branch above
  // (different early return path) and deserves its own regression test;
  // both branches collapse to an empty result, which the codegen pipeline
  // promotes into a `⚠` warning at the call site (see `warnIfNoTables`).
  it.effect(
    "returns an empty array when tables/ exists but has no .ts files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped();
        const tablesDir = path.join(tempDir, "tables");
        yield* fs.makeDirectory(tablesDir);
        yield* fs.writeFileString(path.join(tablesDir, ".gitkeep"), "");
        yield* fs.writeFileString(
          path.join(tablesDir, "README.md"),
          "tables go here\n",
        );

        const services3 = yield* Layer.build(
          Layer.succeed(
            ConfectDirectory,
            ConfectDirectory.of({ get: Effect.succeed(tempDir) }),
          ),
        );
        const tables = yield* discoverTables.pipe(
          Effect.provideContext(services3),
        );

        expect(tables).toEqual([]);
      }).pipe(Effect.scoped),
  );
});
