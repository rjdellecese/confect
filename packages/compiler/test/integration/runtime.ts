import * as NodeAssert from "node:assert/strict";
import { Evaluation, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as ProjectFixture from "../ProjectFixture";

const runtime = process.versions.bun === undefined ? "node" : "bun";
NodeAssert.equal(runtime, process.argv[2]);

const runtimeContract = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "base.json",
    `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]}}}`,
  );
  yield* writeFile("confect/tsconfig.json", `{"extends":"../base.json"}`);
  yield* writeFile("confect/jobs.impl.ts");
  yield* writeFile(
    "confect/jobs.spec.ts",
    `export {default} from "@app/jobs";`,
  );
  yield* writeFile(
    "confect/tables/jobs.ts",
    `import {Table} from "@confect/core";
export default Table.make(() => { throw new Error("eager table") });`,
  );
  yield* writeFile(
    "shared/jobs.ts",
    `import {GroupSpec, FunctionSpec} from "@confect/core";
import { functionName } from "workspace";
await import("./extra.ts?v=1");
if ((process.versions.bun === undefined ? "node" : "bun") !== "${runtime}") throw new Error("runtime handoff");
if (Object.keys(process.env).length !== 0) throw new Error("inherited environment");
if (process.execArgv.includes("--trace-warnings")) throw new Error("inherited unrelated flag");
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexInternalNodeAction()(functionName));`,
  );
  yield* writeFile("shared/extra.ts", `export {};`);
  yield* writeFile(
    "linked/package.json",
    `{"name":"workspace","type":"module","exports":{
    "compiler-test":{"linked-source":{"bun":"./bun.ts","node":{
      "node-addons":"./unselected.ts","compiler env":"./node.ts"
    }}},
    "default":"./unselected.ts"
  }}`,
  );
  yield* writeFile(
    `linked/${runtime}.ts`,
    `import {functionNamePrefix} from "./state.js";
import {functionNameMiddle} from "./middle.mjs";
import functionNameSuffix from "./suffix.cjs";
enum FunctionKind { Job }
export const functionName = functionNamePrefix + functionNameMiddle + functionNameSuffix + FunctionKind.Job;`,
  );
  yield* writeFile(
    "linked/middle.mts",
    `export const functionNameMiddle: string = "Job";`,
  );
  yield* writeFile(
    "linked/suffix.cts",
    `const functionNameSuffix: string = "Number"; module.exports = functionNameSuffix;`,
  );
  yield* writeFile("linked/unselected.ts");
  yield* fileSystem.makeDirectory(absolutePath("node_modules"));
  yield* fileSystem.symlink(
    absolutePath("linked"),
    absolutePath("node_modules/workspace"),
  );
  const project = yield* Project.discover(packageRoot);
  const groupSpec = project.groups[0].groupSpec;
  const tableSource = project.tables[0].tableSource;
  const inspectDeclarations = Evaluation.inspect([tableSource, groupSpec]);
  const missingDependencyError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    Evaluation.ImportError.is(missingDependencyError),
    missingDependencyError.message,
  );
  NodeAssert.ok(
    Array.contains(
      missingDependencyError.dependencyPaths,
      absolutePath("linked/state.ts"),
    ),
    missingDependencyError.message,
  );
  yield* writeFile(
    "linked/state.ts",
    `export const functionNamePrefix: string = "send";`,
  );
  const initialEvaluation = yield* inspectDeclarations;
  NodeAssert.deepEqual(initialEvaluation.declarations, [
    { role: "table", logicalModulePath: tableSource.logicalModulePath },
    {
      role: "spec",
      logicalModulePath: groupSpec.logicalModulePath,
      runtime: "Node",
      reuseContext: false,
      middlewareKeys: [],
      functionDeclarations: [
        {
          functionName: "sendJobNumber0",
          functionType: "action",
          functionProvenance: "Convex",
          functionVisibility: "internal",
          middlewareKeys: [],
        },
      ],
    },
  ]);
  const expectedDependencyPaths = Array.map(
    [
      "base.json",
      "confect/tsconfig.json",
      "shared/jobs.ts",
      "shared/extra.ts",
      `linked/${runtime}.ts`,
      "linked/state.ts",
      "linked/middle.mts",
      "linked/suffix.cts",
    ],
    absolutePath,
  );
  NodeAssert.deepEqual(
    Array.difference(
      expectedDependencyPaths,
      initialEvaluation.dependencyPaths,
    ),
    [],
  );
  NodeAssert.ok(
    !Array.contains(
      initialEvaluation.dependencyPaths,
      absolutePath("linked/unselected.ts"),
    ),
  );
  yield* writeFile("linked/state.ts", "export const functionNamePrefix = ;");
  const syntaxError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(Evaluation.ImportError.is(syntaxError), syntaxError.message);
  NodeAssert.equal(
    syntaxError.absoluteFilePath,
    absolutePath("linked/state.ts"),
  );
  NodeAssert.deepEqual(syntaxError.position, { line: 1, column: 35 });
  yield* writeFile(
    "linked/state.ts",
    `throw new Error("bad state"); export const functionNamePrefix="broken";`,
  );
  const failedImportError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    Evaluation.ImportError.is(failedImportError),
    failedImportError.message,
  );
  NodeAssert.equal(
    failedImportError.absoluteFilePath,
    absolutePath("linked/state.ts"),
  );
  NodeAssert.deepEqual(failedImportError.inspectableSource, groupSpec);
  NodeAssert.equal(failedImportError.position?.line, 1);
  NodeAssert.ok(failedImportError.position.column > 0);
  NodeAssert.match(failedImportError.message, /bad state/u);
  yield* writeFile(
    "linked/state.ts",
    `export const functionNamePrefix: string = "redo";`,
  );
  const repairedEvaluation = yield* inspectDeclarations;
  const groupDeclaration = repairedEvaluation.declarations[1];
  NodeAssert.ok(groupDeclaration?.role === "spec");
  NodeAssert.equal(
    groupDeclaration.functionDeclarations[0].functionName,
    "redoJobNumber0",
  );
  yield* writeFile("confect/jobs.spec.ts", "export default {};");
  const invalidExportError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    Evaluation.InvalidExportError.is(invalidExportError),
    invalidExportError.message,
  );
  NodeAssert.deepEqual(invalidExportError.inspectableSource, groupSpec);
  yield* writeFile(
    "confect/jobs.spec.ts",
    `import * as NodeWorkerThreads from "node:worker_threads";
NodeWorkerThreads.parentPort.postMessage({
  _tag: "Success",
  evaluation: {
    declarations: [{ role: "table", logicalModulePath: "confect/tables/other.ts" }],
    dependencyPaths: [NodeWorkerThreads.workerData[0].absoluteFilePath]
  }
});
export default {};`,
  );
  const invalidResponseError = yield* Effect.flip(
    Evaluation.inspect([groupSpec]),
  );
  NodeAssert.ok(
    Evaluation.InvalidResponseError.is(invalidResponseError),
    invalidResponseError.message,
  );
  NodeAssert.deepEqual(invalidResponseError.dependencyPaths, [
    groupSpec.absoluteFilePath,
  ]);
});

await Effect.runPromise(
  runtimeContract.pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
