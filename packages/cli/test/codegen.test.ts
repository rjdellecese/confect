import * as EsbuildSpy from "./EsbuildSpy";
import * as BundlerSpy from "./BundlerSpy";
import assert from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import { Table } from "@confect/core";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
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

const noRootDependencies: RootDependencies.Paths = {
  all: Option.none(),
  query: Option.none(),
  mutation: Option.none(),
  action: Option.none(),
  nodeAction: Option.none(),
};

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

export default Test.root("codegen")(function* () {
  yield* Test.suite({
    label: "codegenHandler in installed and workspace-linked consumer projects",
    shared: Project.layer,
  })(function* () {
    yield* Test.test({
      label: "matches fresh output with workspace-linked dependencies",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const installed = yield* Project.make;
      yield* installed.provide(codegenHandler);
      const expected = yield* installed.generatedFiles;
      const installedBundle = yield* installed.provide(
        Bundler.bundle(path.join(installed.root, "confect/tables/notes.ts")),
      );
      Assert.equals(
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
        [true],
      );
      const workspace = yield* Project.make;
      const workspaceModules = path.join(workspace.root, "node_modules");
      yield* fs.remove(workspaceModules);
      yield* fs.symlink(
        path.resolve(import.meta.dirname, "../node_modules"),
        workspaceModules,
      );
      yield* workspace.provide(codegenHandler);
      const actual = yield* workspace.generatedFiles;
      Assert.equals(actual, expected);
      const workspaceBundle = yield* workspace.provide(
        Bundler.bundle(path.join(workspace.root, "confect/tables/notes.ts")),
      );
      Assert.equals(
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
        [false],
      );
      Assert.lessThan(
        Record.keys(installedBundle.metafile.inputs).length,
        Record.keys(workspaceBundle.metafile.inputs).length,
      );
    });

    for (const group of ["schema", "nested/."]) {
      yield* Test.test({
        label: `rejects invalid on-disk group ${group} before replacing the Convex schema`,
        timeout: 30_000,
      })(function* () {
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
        yield* project.write(`confect/${group}.impl.ts`, "export default {};");
        const previousSchema = "export default {};\n";
        yield* project.write("convex/schema.ts", previousSchema);
        const result = yield* project
          .provide(codegenHandler)
          .pipe(Effect.result);
        Assert.ok(result._tag === "Failure");
        Assert.hasTag(result.failure, "SnapshotError");
        Assert.propertyEquals(result.failure, "reason", "NoncanonicalPath");
        Assert.propertyEquals(result.failure, "relativePath", spec);
        const contents2 = yield* fs.readFileString(
          path.join(project.root, "convex/schema.ts"),
        );
        Assert.strictEquals(contents2, previousSchema);
      });
    }

    for (const file of [
      "http.ts",
      "crons.ts",
      "auth.ts",
      "dependencies.ts",
      "dependencies.query.ts",
      "dependencies.mutation.ts",
      "dependencies.action.ts",
      "dependencies.nodeAction.ts",
    ]) {
      yield* Test.test({
        label: `checks optional module ${file} and recovers after compile errors`,
        timeout: 30_000,
      })(function* () {
        const project = yield* Project.make;
        for (const contents of [
          "export default ;",
          'export { default } from "./missing-optional-dependency";',
        ]) {
          yield* project.write(`confect/${file}`, contents);
          const result = yield* project
            .provide(codegenHandler)
            .pipe(Effect.result);
          Assert.ok(result._tag === "Failure");
          Assert.hasTag(result.failure, "BundleFailedError");
          Assert.strictEquals(result.failure.errors.length, 1);
          assert.partialDeepStrictEqual(result.failure.errors, [
            {
              location: { file },
            },
          ]);
        }
        yield* project.write(
          `confect/${file}`,
          'throw new Error("Optional runtime must not execute"); export default {};',
        );
        yield* project.provide(codegenHandler);
      });
    }

    yield* Test.test({
      label:
        "checks optional modules after their generated dependencies exist without evaluating them",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      for (const file of ["http.ts", "crons.ts", "auth.ts"]) {
        yield* project.write(
          `confect/${file}`,
          'import "./_generated/registeredFunctions/notes"; import "../convex/notes"; throw new Error("Optional runtime must not execute"); export default {};',
        );
      }
      yield* project.provide(codegenHandler);
    });

    yield* Test.test({
      label:
        "binds every group to the root dependencies only while confect/dependencies.ts exists",
      timeout: 30_000,
    })(function* () {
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
        jobs: path.join("confect/_generated", "registeredFunctions", "jobs.ts"),
        empty: path.join(
          "confect/_generated",
          "registeredFunctions",
          "groups",
          "empty.ts",
        ),
      };
      Assert.strictEquals(
        withoutRootDependencies[server],
        templates.serverBuilders({
          rootDependenciesImportPaths: noRootDependencies,
        }),
      );
      for (const registry of Record.values(registries)) {
        Assert.notIncludes(
          withoutRootDependencies[registry],
          "rootDependencies",
        );
      }

      yield* project.write("confect/dependencies.ts", Project.rootDependencies);
      yield* project.provide(codegenHandler);
      const withRootDependencies = yield* project.generatedFiles;
      Assert.equals(
        Record.keys(withRootDependencies),
        Record.keys(withoutRootDependencies),
      );
      Assert.equals(
        Array.sort(
          Array.filter(
            Record.keys(withRootDependencies),
            (file) =>
              withRootDependencies[file] !== withoutRootDependencies[file],
          ),
          Order.String,
        ),
        Array.sort([server, ...Record.values(registries)], Order.String),
      );
      Assert.strictEquals(
        withRootDependencies[server],
        templates.serverBuilders({
          rootDependenciesImportPaths: {
            ...noRootDependencies,
            all: Option.some("../dependencies"),
          },
        }),
      );
      Assert.includes(
        withRootDependencies[registries.notes],
        'import rootDependencies from "../../dependencies";',
      );
      Assert.includes(
        withRootDependencies[registries.notes],
        "(tableNames, groupLayer, { all: rootDependencies });",
      );
      Assert.includes(
        withRootDependencies[registries.jobs],
        'import rootDependencies from "../../dependencies";',
      );
      Assert.includes(
        withRootDependencies[registries.jobs],
        "(groupLayer, { all: rootDependencies });",
      );
      Assert.includes(
        withRootDependencies[registries.empty],
        'import rootDependencies from "../../../dependencies";',
      );
      Assert.includes(
        withRootDependencies[registries.empty],
        "([], groupLayer, { all: rootDependencies });",
      );

      yield* fs.remove(path.join(project.root, "confect/dependencies.ts"));
      yield* project.provide(codegenHandler);
      const restored = yield* project.generatedFiles;
      Assert.equals(restored, withoutRootDependencies);
    });

    yield* Test.test({
      label:
        "gives each group only the root dependencies for its own runtime and function types",
      timeout: 30_000,
    })(function* () {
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
      Assert.strictEquals(
        withNodeAction[server],
        templates.serverBuilders({
          rootDependenciesImportPaths: {
            ...noRootDependencies,
            nodeAction: Option.some("../dependencies.nodeAction"),
          },
        }),
      );
      Assert.notIncludes(withNodeAction[notes], "Dependencies");
      Assert.includes(withNodeAction[notes], "(tableNames, groupLayer);");
      Assert.includes(
        withNodeAction[jobs],
        'import nodeActionDependencies from "../../dependencies.nodeAction";',
      );
      Assert.includes(
        withNodeAction[jobs],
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
      Assert.strictEquals(
        withEvery[server],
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
      const noteDependencies = Array.filter(
        String.split(withEvery[notes] ?? "", "\n"),
        (line) => pipe(line, String.includes("ependencies")),
      );
      Assert.strictEquals(noteDependencies.length, 3);
      Assert.strictEquals(
        noteDependencies[0],
        'import rootDependencies from "../../dependencies";',
      );
      Assert.strictEquals(
        noteDependencies[1],
        'import queryDependencies from "../../dependencies.query";',
      );
      Assert.includes(
        noteDependencies[2],
        "(tableNames, groupLayer, { all: rootDependencies, query: queryDependencies });",
      );
      const jobDependencies = Array.filter(
        String.split(withEvery[jobs] ?? "", "\n"),
        (line) => pipe(line, String.includes("ependencies")),
      );
      Assert.strictEquals(jobDependencies.length, 3);
      Assert.strictEquals(
        jobDependencies[0],
        'import rootDependencies from "../../dependencies";',
      );
      Assert.strictEquals(
        jobDependencies[1],
        'import nodeActionDependencies from "../../dependencies.nodeAction";',
      );
      Assert.includes(
        jobDependencies[2],
        "(groupLayer, { all: rootDependencies, nodeAction: nodeActionDependencies });",
      );
      for (const file of [
        "dependencies.query.ts",
        "dependencies.mutation.ts",
        "dependencies.action.ts",
        "dependencies.nodeAction.ts",
      ]) {
        const convexFile = yield* fs.exists(
          path.join(project.root, "convex", file),
        );
        Assert.strictEquals(convexFile, false);
      }
    });

    yield* Test.test({
      label:
        "notifies Convex after explicit codegen even when generated contents are unchanged",
      timeout: 30_000,
    })(function* () {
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
      Assert.equals(actual2, []);
      const actual3 = yield* project.generatedFiles;
      Assert.equals(actual3, before);
      Assert.strictEquals(
        Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
        2000,
      );
    });

    yield* Test.test({
      label:
        "updates a spec without evaluating unrelated modules and matches full generation",
      timeout: 30_000,
    })(function* () {
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* project.write("confect/other.spec.ts", Project.spec);
      yield* project.write("confect/other.impl.ts", Project.implFor("other"));
      const { snapshot } = yield* project.provide(generateWithSnapshot);
      yield* project.write(
        "confect/notes.spec.ts",
        pipe(Project.spec, String.replace('name: "list"', 'name: "latest"')),
      );
      yield* project.write(
        "confect/notes.impl.ts",
        pipe(Project.impl, String.replace('"list"', '"latest"')),
      );
      const bundle = yield* BundlerSpy.observeBundle();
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
      Assert.equals(
        Array.map(Spy.args(bundle), ([entry]) =>
          path.relative(project.root, entry),
        ),
        [
          path.join("confect", "notes.spec.ts"),
          path.join("confect", "notes.impl.ts"),
        ],
      );
      Assert.equals(
        Array.map(
          [...GenerationSnapshot.functionPaths(next)],
          (fn) => fn.name,
        ).sort(),
        ["latest", "list"],
      );
      Assert.equals(
        Array.map(
          [...GenerationSnapshot.functionPaths(snapshot)],
          (fn) => fn.name,
        ),
        ["list", "list"],
      );
      const incremental = yield* project.generatedFiles;
      const actual4 = yield* Project.writtenFiles(
        project.provide(codegenHandler),
      );
      Assert.equals(actual4, []);
      const actual5 = yield* project.generatedFiles;
      Assert.equals(actual5, incremental);
    });

    yield* Test.test({
      label:
        "checks global parent collisions before validating an updated implementation",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* fs.makeDirectory(path.join(project.root, "confect", "notes"));
      yield* project.write(
        "confect/notes/archived.spec.ts",
        pipe(Project.spec, String.replace('"./_generated/', '"../_generated/')),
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
        pipe(Project.spec, String.replace('name: "list"', 'name: "archived"')),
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
      Assert.ok(result._tag === "Failure");
      Assert.hasTag(result.failure, "ParentChildNameCollisionError");
      Assert.propertyEquals(result.failure, "parentSpecPath", "notes.spec.ts");
      Assert.propertyEquals(
        result.failure,
        "childSpecPath",
        "notes/archived.spec.ts",
      );
      Assert.propertyEquals(result.failure, "collisionName", "archived");
      const actual6 = yield* project.generatedFiles;
      Assert.equals(actual6, before);
    });

    yield* Test.test({
      label: "updates context reuse alone with fresh-generation parity",
      timeout: 30_000,
    })(function* () {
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
        Assert.ok(entryPoint !== undefined);
        Assert.strictEquals(
          pipe(
            entryPoint,
            String.includes("export const experimental_reuseContext = true;"),
          ),
          enabled,
        );
        const writes = yield* Project.writtenFiles(
          project.provide(codegenHandler),
        );
        Assert.equals(writes, []);
        const fresh = yield* project.generatedFiles;
        Assert.equals(fresh, generated);
        if (!enabled) {
          Assert.equals(generated, baseline);
        }
      }
    });

    yield* Test.test({
      label:
        "updates runtime and removes the last function with fresh-generation parity",
      timeout: 30_000,
    })(function* () {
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
      Assert.includes(
        nodeOutputs[path.join("convex", "notes.ts")],
        '"use node"',
      );
      const actual7 = yield* Project.writtenFiles(
        project.provide(codegenHandler),
      );
      Assert.equals(actual7, []);
      const actual8 = yield* project.generatedFiles;
      Assert.equals(actual8, nodeOutputs);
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
      Assert.equals([...GenerationSnapshot.functionPaths(empty)], []);
      const removedOutputs = yield* project.generatedFiles;
      Assert.strictEquals(
        Record.has(removedOutputs, path.join("convex", "notes.ts")),
        false,
      );
      const actual9 = yield* Project.writtenFiles(
        project.provide(codegenHandler),
      );
      Assert.equals(actual9, []);
      const actual10 = yield* project.generatedFiles;
      Assert.equals(actual10, removedOutputs);
    });

    yield* Test.test({
      label:
        "validates changed tables before affected implementations without rewriting declarations",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      const { snapshot } = yield* project.provide(generateWithSnapshot);
      yield* project.write("confect/tables/notes.ts", "export default {};\n");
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
      Assert.ok(failed._tag === "Failure");
      Assert.strictEquals(
        failed.failure._tag,
        "InvalidTableDefaultExportError",
      );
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
      Assert.equals(actual11, before);
      const actual12 = yield* Project.writtenFiles(
        project.provide(codegenHandler),
      );
      Assert.equals(actual12, []);
      const actual13 = yield* project.generatedFiles;
      Assert.equals(actual13, before);
    });

    yield* Test.test({
      label:
        "shares one build per evaluation phase without changing generated output",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      yield* project.write("confect/tables/labels.ts", Project.table);
      for (const name of ["other", "another"]) {
        yield* project.write(`confect/${name}.spec.ts`, Project.spec);
        yield* project.write(`confect/${name}.impl.ts`, Project.implFor(name));
      }
      const run = project.provide(codegenHandler);
      const build = yield* EsbuildSpy.observeBuild();
      const actual14 = yield* Project.writtenFiles(run);
      Assert.notEquals(actual14, []);
      const batchedOutputs = yield* project.generatedFiles;
      Assert.equals(
        Array.filter(
          Array.map(Spy.args(build), ([options]) => {
            const entryPoints = options?.entryPoints ?? {};
            return Array.isArray(entryPoints)
              ? entryPoints.length
              : Record.keys(entryPoints).length;
          }),
          (count) => count > 1,
        ),
        [2, 3, 3],
      );
      yield* BundlerSpy.disableBatching;
      const actual15 = yield* Project.writtenFiles(run);
      Assert.equals(actual15, []);
      const actual16 = yield* project.generatedFiles;
      Assert.equals(actual16, batchedOutputs);
    });

    yield* Test.test({
      label: "bounds spec and impl phases without overlapping them",
      timeout: 30_000,
    })(function* () {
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
      yield* BundlerSpy.observeBundle((entry) =>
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
            Assert.strictEquals(completedSpecs, 9);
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
      );
      yield* project.provide(codegenHandler);
      Assert.equals(maximum, { spec: 4, impl: 4 });
      Assert.strictEquals(completedSpecs, 9);
    });

    yield* Test.test(
      "does not bundle the same spec twice during one codegen pass",
    )(function* () {
      const path = yield* Path.Path;
      const project = yield* Project.make;
      const bundle = yield* BundlerSpy.observeBundle();
      yield* project.provide(codegenHandler);
      const specBuilds = Array.filter(
        Spy.args(bundle),
        ([entry]) => entry === path.join(project.root, "confect/notes.spec.ts"),
      );
      Assert.strictEquals(specBuilds.length, 1);
      Assert.notContains(
        Array.map(Spy.args(bundle), ([entry]) => entry),
        path.join(project.root, "confect/_generated/spec.ts"),
      );
    });

    yield* Test.test({
      label:
        "shares builds for a project that tolerates a missing optional package",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      yield* project.write(
        "confect/optional.ts",
        'export const optional = await import("not-an-installed-package").catch(() => undefined);',
      );
      yield* project.write(
        "confect/notes.impl.ts",
        `import "./optional";\n${Project.impl}`,
      );
      const build = yield* EsbuildSpy.observeBuild();
      yield* project.provide(codegenHandler);
      Assert.equals(
        Array.map(
          [/\.spec\.ts$/, /\.impl\.ts$/, /[\\/]tables[\\/]/],
          (kind) =>
            Array.filter(
              Spy.args(build),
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
        [1, 1, 1],
      );
    });

    yield* Test.test({
      label:
        "bootstraps dependent modules once without relying on stale output",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* Project.make;
      const confect = path.join(project.root, "confect");
      const run = project.provide(codegenHandler);
      const actual17 = yield* Project.writtenFiles(run);
      Assert.notEquals(actual17, []);
      const actual18 = yield* Project.writtenFiles(run);
      Assert.equals(actual18, []);
      yield* fs.remove(path.join(confect, "_generated"), {
        recursive: true,
      });
      const actual19 = yield* Project.writtenFiles(run);
      Assert.notEquals(actual19, []);
      const actual20 = yield* Project.writtenFiles(run);
      Assert.equals(actual20, []);
    });
  });

  yield* Test.suite({ label: "TableModule.validate", shared: CodegenLayer })(
    function* () {
      yield* Test.test("bounds table bundling to four concurrent builds")(
        function* () {
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          let active = 0;
          let maximum = 0;
          const bundle = yield* BundlerSpy.observeBundle(() =>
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
          );
          const fiber = yield* validateTables(
            Array.map(Array.range(0, 8), (index) => ({
              relativePath: `tables/t${index}.ts`,
              tableName: `t${index}`,
            })),
          ).pipe(Effect.forkScoped);
          yield* Deferred.await(started);
          yield* Effect.yieldNow;
          Assert.strictEquals(active, 4);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(fiber);
          Assert.strictEquals(maximum, 4);
          Assert.strictEquals(Spy.calls(bundle).length, 9);
        },
      );
    },
  );

  yield* Test.suite({ label: "TableModule.discover", shared: CodegenLayer })(
    function* () {
      yield* Test.test("discovers the fixture tables")(function* () {
        const path = yield* Path.Path;
        const tables = yield* discoverTables;
        Assert.equals(Array.map(tables, (t) => t.tableName).sort(), [
          "events",
          "notes",
          "tags",
          "users",
        ]);
        for (const table of tables) {
          Assert.strictEquals(
            String.startsWith(`tables${path.sep}`)(table.relativePath),
            true,
          );
        }
      });

      yield* Test.test(
        "rejects a `confect/tables/*.ts` file that does not default-export an UnnamedTable",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const actual21 = yield* ConfectDirectory.get;
        const stowedPath = path.join(actual21, "tables", "stowed.ts");

        yield* Effect.gen(function* () {
          yield* fs.writeFileString(stowedPath, "export default {};\n");
          const tables = yield* discoverTables;
          const result = yield* Effect.result(validateTables(tables));

          Assert.ok(result._tag === "Failure");
          Assert.strictEquals(
            result.failure._tag,
            "InvalidTableDefaultExportError",
          );
        }).pipe(Effect.ensuring(fs.remove(stowedPath).pipe(Effect.orDie)));
      });

      // Each rejected filename exercises a different validator branch:
      //   - "user-profiles.ts" violates the JS identifier pattern (dash).
      //   - "_internal.ts" starts with `_`, which is reserved for Convex system
      //     tables and excluded by `validateConfectTableIdentifier` even though
      //     `_internal` is a legal JS identifier.
      //   - "import.ts" is a legal-looking identifier but a reserved JS keyword,
      //     so emitting it as a binding in generated files would fail to parse.
      for (const filename of [
        "user-profiles.ts",
        "_internal.ts",
        "import.ts",
      ]) {
        yield* Test.test(`rejects table filename ${filename}`)(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const actual22 = yield* ConfectDirectory.get;
          const invalidPath = path.join(actual22, "tables", filename);

          yield* Effect.gen(function* () {
            yield* fs.writeFileString(invalidPath, "export default {};\n");
            const result = yield* Effect.result(discoverTables);

            Assert.ok(result._tag === "Failure");
            Assert.strictEquals(
              result.failure._tag,
              "InvalidTableFilenameError",
            );
          }).pipe(Effect.ensuring(fs.remove(invalidPath).pipe(Effect.orDie)));
        });
      }

      // Names are derived from the basename alone, but the directory is scanned
      // recursively—so two files in different subdirectories can resolve to the
      // same table name. That must fail loudly rather than racing on a shared
      // generated wrapper path/emitting duplicate schema bindings. Two distinct
      // colliding names are seeded so we can assert that *all* collisions are
      // captured in a single pass, not just the first.
      yield* Test.test(
        "rejects every set of files that resolve to the same name",
      )(function* () {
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

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "DuplicateTableNameError");
        const byName = Record.fromEntries(
          Array.map(result.failure.collisions, (c) => [
            c.tableName,
            [...c.tablePaths].sort(),
          ]),
        );
        Assert.equals(byName, {
          notes: [
            path.join("tables", "a", "notes.ts"),
            path.join("tables", "b", "notes.ts"),
          ],
          users: [
            path.join("tables", "a", "users.ts"),
            path.join("tables", "b", "users.ts"),
          ],
        });
      });

      yield* Test.test(
        "returns an empty array when there is no tables/ directory",
      )(function* () {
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

        Assert.equals(tables, []);
      });

      // The "tables/ exists but has no .ts files" branch in `listTableFiles`
      // is structurally distinct from the missing-directory branch above
      // (different early return path) and deserves its own regression test;
      // both branches collapse to an empty result, which the codegen pipeline
      // promotes into a `⚠` warning at the call site (see `warnIfNoTables`).
      yield* Test.test(
        "returns an empty array when tables/ exists but has no .ts files",
      )(function* () {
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

        Assert.equals(tables, []);
      });
    },
  );
});
