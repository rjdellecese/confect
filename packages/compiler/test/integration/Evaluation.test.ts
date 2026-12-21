import { ConfectApp, Project } from "@confect/compiler";
import * as Inspection from "../../src/internal/Inspection";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ProjectFixture from "../ProjectFixture";

layer(NodeServices.layer)("Inspection.inspect", (it) => {
  it.effect.each(ProjectFixture.Runtime.literals)(
    "preserves the %s runtime across edits, failures and repairs",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fixtureArguments = [
          "--conditions=compiler-test",
          "--conditions=linked-source",
          path.join(import.meta.dirname, "runtime.ts"),
          runtime,
        ];
        const runtimeArguments = ProjectFixture.runtimeArguments(runtime);
        const runtimeProcess = yield* Match.value(runtime).pipe(
          Match.when("node", () =>
            ChildProcess.make(
              runtime,
              [...runtimeArguments, "--no-addons", ...fixtureArguments],
              {
                extendEnv: true,
                env: {
                  NODE_OPTIONS: '--conditions="compiler env" --trace-warnings',
                },
              },
            ),
          ),
          Match.when("bun", () =>
            ChildProcess.make(runtime, [
              ...runtimeArguments,
              ...fixtureArguments,
            ]),
          ),
          Match.exhaustive,
        );
        const [runtimeOutput, exitStatus] = yield* Effect.all(
          [
            runtimeProcess.all.pipe(Stream.decodeText(), Stream.mkString),
            runtimeProcess.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(exitStatus, 0, runtimeOutput);
      }),
    30_000,
  );
  it.effect("rejects malformed messages at the worker boundary", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "confect/jobs.spec.ts",
        `import * as NodeWorkerThreads from "node:worker_threads";
NodeWorkerThreads.parentPort.postMessage({_tag:"Success",evaluation:{dependencyPaths:[],declarations:[]}});
export default {};`,
      );
      yield* writeFile("confect/jobs.impl.ts");
      const project = yield* Project.discover(packageRoot);
      const inspectableSource = project.groups[0].groupSpec;
      const inspectionError = yield* Effect.flip(
        Inspection.inspect([inspectableSource]),
      );
      expect(ConfectApp.InvalidResponseError.is(inspectionError)).toBe(true);
      expect(inspectionError.dependencyPaths).toEqual([
        inspectableSource.absoluteFilePath,
      ]);
    }),
  );
  it.effect(
    "reports the expected table export and separates a premature worker exit",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile("confect/tables/notes.ts", "export default {};");
        const project = yield* Project.discover(packageRoot);
        const inspectableSource = project.tables[0].tableSource;
        const inspectDeclarations = Inspection.inspect([inspectableSource]);
        const inspectionError = yield* Effect.flip(inspectDeclarations);
        expect(ConfectApp.InvalidExportError.is(inspectionError)).toBe(true);
        expect(inspectionError.message).toContain("Table.make (unnamed)");
        expect(inspectionError).toMatchObject({ inspectableSource });
        yield* writeFile("confect/tables/notes.ts", "process.exit(17);");
        const workerExitError = yield* Effect.flip(inspectDeclarations);
        expect(ConfectApp.WorkerExitError.is(workerExitError)).toBe(true);
        expect(workerExitError).toMatchObject({
          exitStatus: 17,
          dependencyPaths: [inspectableSource.absoluteFilePath],
        });
      }),
  );

  it.effect("rejects a Node spec containing a Convex action", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "confect/jobs.spec.ts",
        `import {GroupSpec,FunctionSpec} from "@confect/core";
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexPublicAction()("jobs"));`,
      );
      yield* writeFile("confect/jobs.impl.ts");
      const project = yield* Project.discover(packageRoot);
      const inspectionError = yield* Effect.flip(
        Inspection.inspect([project.groups[0].groupSpec]),
      );
      expect(ConfectApp.InvalidExportError.is(inspectionError)).toBe(true);
    }),
  );
  it.effect(
    "loads selected declarations without executing implementations or forcing schemas",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/tables/notes.ts",
          `import {Table} from "@confect/core";
export default Table.make(() => { throw new Error("eager table") });`,
        );
        yield* writeFile(
          "confect/notes.spec.ts",
          `import {GroupSpec, FunctionSpec} from "@confect/core";
export const unrelatedExport = "other export";
const lazySchema = () => { throw new Error("eager codec") };
export default GroupSpec.make({experimental_reuseContext:true})
  .addFunction(FunctionSpec.publicQuery({name:"list",args:lazySchema,returns:lazySchema,error:lazySchema}));`,
        );
        yield* writeFile(
          "confect/notes.impl.ts",
          `import "./_generated/server";`,
        );
        yield* writeFile("confect/crons.ts");
        yield* writeFile("confect/dependencies.ts");
        yield* writeFile("convex/convex.config.ts");
        const project = yield* Project.discover(packageRoot);
        const evaluation = yield* Inspection.inspect([
          ...Project.tableSources(project),
          ...Project.groupSpecSources(project),
        ]);
        expect(evaluation.declarations).toEqual([
          { role: "table", logicalModulePath: "confect/tables/notes.ts" },
          {
            role: "spec",
            logicalModulePath: "confect/notes.spec.ts",
            runtime: "Convex",
            reuseContext: true,
            middlewareKeys: [],
            functionDeclarations: [
              {
                functionName: "list",
                functionType: "query",
                functionVisibility: "public",
                functionProvenance: "Confect",
                middlewareKeys: [],
              },
            ],
          },
        ]);
        expect(evaluation.dependencyPaths).not.toContain(
          project.groups[0].groupImpl.absoluteFilePath,
        );
      }),
  );

  it.effect(
    "attributes a transitive import failure to its requested declaration",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile("confect/first.spec.ts", `export default {};`);
        yield* writeFile("confect/first.impl.ts");
        yield* writeFile("confect/second.spec.ts", `import "./indirect";`);
        yield* writeFile("confect/second.impl.ts");
        yield* writeFile("confect/indirect.ts", `\nrequire("./legacy");`);
        const project = yield* Project.discover(packageRoot);
        const failure = yield* Effect.flip(
          Inspection.inspect(Project.groupSpecSources(project)),
        );
        expect(failure).toMatchObject({
          _tag: "ImportError",
          inspectableSource: project.groups[1].groupSpec,
          absoluteFilePath: absolutePath("confect/indirect.ts"),
          position: { line: 2, column: 1 },
        });
      }),
  );

  it.effect(
    "resolves inherited aliases and linked packages, then reloads a repaired transitive dependency",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "base.json",
          `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]}}}`,
        );
        yield* writeFile("tsconfig.json", `{"extends":"./base.json"}`);
        yield* writeFile(
          "confect/jobs.spec.ts",
          `export {default} from "@app/jobs"`,
        );
        yield* writeFile("confect/jobs.impl.ts");
        yield* writeFile(
          "shared/jobs.ts",
          `import {GroupSpec,FunctionSpec} from "@confect/core";
import { functionName } from "workspace";
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexInternalNodeAction()(functionName));`,
        );
        yield* writeFile(
          "linked/package.json",
          `{"name":"workspace","type":"module","exports":{"import":"./entry.js","require":"./missing.cjs"}}`,
        );
        yield* writeFile(
          "linked/entry.js",
          `export { functionName } from "./value.js";`,
        );
        yield* fileSystem.makeDirectory(absolutePath("node_modules"));
        yield* fileSystem.symlink(
          absolutePath("linked"),
          absolutePath("node_modules/workspace"),
        );
        const project = yield* Project.discover(packageRoot);
        const inspectDeclarations = Inspection.inspect([
          project.groups[0].groupSpec,
        ]);
        const missingDependencyError = yield* Effect.flip(inspectDeclarations);
        expect(ConfectApp.ImportError.is(missingDependencyError)).toBe(true);
        expect(missingDependencyError).toMatchObject({
          inspectableSource: project.groups[0].groupSpec,
          absoluteFilePath: absolutePath("linked/entry.js"),
        });
        expect(missingDependencyError.message).toContain(
          "Cannot resolve ./value.js",
        );
        expect(missingDependencyError.dependencyPaths).toContain(
          absolutePath("linked/value.js"),
        );
        yield* writeFile(
          "linked/value.js",
          `export const functionName = "deliver"`,
        );
        const evaluation = yield* inspectDeclarations;
        expect(evaluation.declarations).toMatchObject([
          {
            runtime: "Node",
            functionDeclarations: [
              {
                functionType: "action",
                functionName: "deliver",
                functionVisibility: "internal",
                functionProvenance: "Convex",
              },
            ],
          },
        ]);
        expect(evaluation.dependencyPaths).toEqual(
          expect.arrayContaining([
            absolutePath("base.json"),
            absolutePath("tsconfig.json"),
            absolutePath("shared/jobs.ts"),
            absolutePath("linked/entry.js"),
            absolutePath("linked/value.js"),
          ]),
        );
        yield* writeFile(
          "linked/value.js",
          `export const functionName = "send"`,
        );
        expect((yield* inspectDeclarations).declarations).toMatchObject([
          { functionDeclarations: [{ functionName: "send" }] },
        ]);
      }),
  );

  it.effect(
    "keeps ESM query and fragment identity separate from watch paths",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile("confect/jobs.impl.ts");
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import functionNamePrefix from "./name.mjs?name=send#Job";
import functionNameSuffix from "./name.mjs?name=To#Queue";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(functionNamePrefix + functionNameSuffix));`,
        );
        yield* writeFile(
          "confect/name.mts",
          `const moduleUrl = new URL(import.meta.url);
export default (moduleUrl.searchParams.get("name") ?? "missing") + moduleUrl.hash.slice(1);`,
        );
        const project = yield* Project.discover(packageRoot);
        const evaluation = yield* Inspection.inspect([
          project.groups[0].groupSpec,
        ]);
        expect(evaluation.declarations).toMatchObject([
          { functionDeclarations: [{ functionName: "sendJobToQueue" }] },
        ]);
        expect(
          Array.filter(evaluation.dependencyPaths, String.includes("name.mts")),
        ).toEqual([absolutePath("confect/name.mts")]);
      }),
  );

  it.effect(
    "rejects a conflicting CommonJS package scope for a .ts helper",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile("confect/jobs.impl.ts");
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import functionName from "../shared/name.ts";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(functionName));`,
        );
        yield* writeFile("shared/package.json", '{"type":"commonjs"}');
        yield* writeFile(
          "shared/name.ts",
          `const functionName: string = "send"; module.exports = functionName;`,
        );
        const project = yield* Project.discover(packageRoot);
        const failure = yield* Effect.flip(
          Inspection.inspect([project.groups[0].groupSpec]),
        );
        expect(failure.message).toContain("package boundary");
        expect(failure.message).toContain("../shared/name.ts");
      }),
  );

  it.effect(
    "selects conditioned workspace exports and follows runnable ESM files",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, fileSystem, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile("confect/jobs.impl.ts");
        yield* writeFile(
          "confect/jobs.spec.ts",
          `export { default } from "workspace"`,
        );
        yield* writeFile(
          "linked/package.json",
          `{"name":"workspace","type":"module","exports":{"compiler-test":{"linked-source":"./entry.js"},"default":"./absent.js"}}`,
        );
        yield* writeFile(
          "linked/entry.js",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import { functionNamePrefix } from "./prefix.mjs";
import functionNameSuffix from "./suffix.js";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(functionNamePrefix + functionNameSuffix));`,
        );
        yield* writeFile(
          "linked/prefix.mjs",
          `export const functionNamePrefix = "do"`,
        );
        yield* writeFile("linked/suffix.js", `export default "Work";`);
        yield* fileSystem.makeDirectory(absolutePath("node_modules"));
        yield* fileSystem.symlink(
          absolutePath("linked"),
          absolutePath("node_modules/workspace"),
        );
        const project = yield* Project.discover(packageRoot);
        const evaluation = yield* Inspection.inspect([
          project.groups[0].groupSpec,
        ]);
        expect(evaluation.declarations).toMatchObject([
          { functionDeclarations: [{ functionName: "doWork" }] },
        ]);
        expect(evaluation.dependencyPaths).toContain(
          absolutePath("linked/prefix.mjs"),
        );
        expect(evaluation.dependencyPaths).toContain(
          absolutePath("linked/suffix.js"),
        );
      }),
  );

  it.effect(
    "preserves ESM self-references, aliases and original import URLs",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile(
          "package.json",
          `{"name":"app","type":"module","exports":{"./bridge":"./bridge.js","./value":{"import":"./value.js","require":"./unexpected.cjs"}}}`,
        );
        yield* writeFile(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@local/*":["./shared/*"]}}}`,
        );
        yield* writeFile(
          "bridge.js",
          `import name from "@local/name"; import value from "app/value"; export default name + value;`,
        );
        yield* writeFile("value.js", `export default "Name"`);
        yield* writeFile("shared/name.js", `export default "user"`);
        yield* writeFile("confect/jobs.impl.ts");
        yield* writeFile(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import functionName from "app/bridge";
enum FunctionKind { Query }
if (!import.meta.url.endsWith("/confect/jobs.spec.ts")) throw new Error("wrong module URL");
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()(functionName + FunctionKind.Query));`,
        );
        const project = yield* Project.discover(packageRoot);
        const evaluation = yield* Inspection.inspect([
          project.groups[0].groupSpec,
        ]);
        expect(evaluation.declarations).toMatchObject([
          { functionDeclarations: [{ functionName: "userName0" }] },
        ]);
        expect(evaluation.dependencyPaths).toContain(
          absolutePath("shared/name.js"),
        );
      }),
  );

  it.effect(
    "keeps failed imports and module state out of subsequent evaluations",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        yield* writeFile("confect/notes.impl.ts");
        yield* writeFile(
          "confect/notes.spec.ts",
          `import "./state"; export default {};`,
        );
        yield* writeFile(
          "confect/state.ts",
          `throw new Error("invalid state")`,
        );
        const project = yield* Project.discover(packageRoot);
        const inspectDeclarations = Inspection.inspect([
          project.groups[0].groupSpec,
        ]);
        const importError = yield* Effect.flip(inspectDeclarations);
        expect(ConfectApp.ImportError.is(importError)).toBe(true);
        expect(importError.message).toContain("invalid state");
        expect(importError).toMatchObject({
          inspectableSource: project.groups[0].groupSpec,
          absoluteFilePath: absolutePath("confect/state.ts"),
          position: { line: 1, column: 7 },
        });
        expect(importError.dependencyPaths).toContain(
          absolutePath("confect/state.ts"),
        );
        yield* writeFile(
          "confect/state.ts",
          `if (Object.keys(process.env).length !== 0) throw new Error("inherited environment");`,
        );
        const inspectionError = yield* Effect.flip(inspectDeclarations);
        expect(ConfectApp.InvalidExportError.is(inspectionError)).toBe(true);
        expect(inspectionError).toMatchObject({
          inspectableSource: {
            role: "spec",
            absoluteFilePath: absolutePath("confect/notes.spec.ts"),
          },
        });
        expect(inspectionError.message).toContain("GroupSpec.make");
      }),
  );
});
