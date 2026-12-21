import * as NodeAssert from "node:assert/strict";
import { ConfectApp, Project } from "@confect/compiler";
import * as Inspection from "../../src/internal/Inspection";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as String from "effect/String";
import * as ProjectFixture from "../ProjectFixture";

const runtime = Match.value<string | undefined>(process.versions.bun).pipe(
  Match.when(undefined, () => "node"),
  Match.when(Match.defined, () => "bun"),
  Match.exhaustive,
);
NodeAssert.equal(runtime, process.argv[2]);

const moduleIdentityContract = Effect.gen(function* () {
  const { packageRoot, absolutePath, writeFile } = yield* ProjectFixture.make;
  yield* writeFile(
    "confect/identity.ts",
    `export default new URL(import.meta.url);`,
  );
  yield* writeFile(
    "confect/tables/jobs.ts",
    `import { Table } from "@confect/core";
import firstQueryUrl from "../identity.js?first";
import secondQueryUrl from "../identity.js?second";
import firstFragmentUrl from "../identity.js#first";
import emptyQueryFragmentUrl from "../identity.js?#first";
import secondFragmentUrl from "../identity.js#second";
import repeatedFragmentUrl from "../identity.ts#first";
if (firstQueryUrl.search !== "?first" || secondQueryUrl.search !== "?second") throw new Error("lost query");
if (firstFragmentUrl.hash !== "#first" || secondFragmentUrl.hash !== "#second") throw new Error("lost fragment");
if (firstFragmentUrl !== repeatedFragmentUrl) throw new Error("duplicate module instance");
if (firstFragmentUrl !== emptyQueryFragmentUrl) throw new Error("empty query split a module");
export default Table.make(() => ({}));`,
  );
  const project = yield* Project.discover(packageRoot);
  const confectApp = yield* ConfectApp.fromProject(project);
  NodeAssert.deepEqual(
    Array.filter(confectApp.dependencyPaths, String.includes("identity.ts")),
    [absolutePath("confect/identity.ts")],
  );
});

const runtimeContract = Effect.gen(function* () {
  const { packageRoot, absolutePath, fileSystem, writeFile } =
    yield* ProjectFixture.make;
  yield* writeFile(
    "base.json",
    `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]}}}`,
  );
  yield* writeFile("tsconfig.json", `{"extends":"./base.json"}`);
  yield* writeFile("confect/jobs.impl.ts");
  yield* writeFile(
    "confect/jobs.spec.ts",
    `export {default} from "@app/missing";`,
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
import { suffix } from "mixed";
import first from "./extra.ts?v=1#first";
import second from "./extra.ts?v=2#second";
if (suffix !== "Number") throw new Error("wrong workspace export");
if (first !== "?v=1#first" || second !== "?v=2#second") throw new Error("lost URL identity");
if ((process.versions.bun !== undefined) !== ${runtime === "bun"}) throw new Error("runtime handoff");
if (Object.keys(process.env).length !== 0) throw new Error("inherited environment");
if (process.execArgv.includes("--trace-warnings")) throw new Error("inherited unrelated flag");
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexInternalNodeAction()(functionName));`,
  );
  yield* writeFile(
    "shared/extra.ts",
    `import { Id } from "../confect/_generated/id";
const url = new URL(import.meta.url);
export default Id("jobs") && url.search + url.hash;`,
  );
  yield* writeFile(
    "linked/package.json",
    `{"name":"workspace","type":"module","exports":{
    "compiler-test":{"linked-source":{"bun":"./bun.js","node":{
      "node-addons":"./unselected.js","compiler env":"./node.js"
    }}},
    "default":"./unselected.js"
  }}`,
  );
  yield* writeFile(
    "mixed/package.json",
    `{"name":"mixed","exports":{".":{"import":"./dist/esm/index.js"}}}`,
  );
  yield* writeFile("mixed/dist/esm/package.json", `{"type":"module"}`);
  yield* writeFile(
    "mixed/dist/esm/index.js",
    `export const suffix = "Number";`,
  );
  yield* writeFile(
    `linked/${runtime}.js`,
    `import {functionNamePrefix} from "./state.js";
import {functionNameMiddle} from "./middle.mjs";
import functionNameSuffix from "./suffix.js";
const FunctionKind = { Job: 0 };
export const functionName = functionNamePrefix + functionNameMiddle + functionNameSuffix + FunctionKind.Job;`,
  );
  yield* writeFile(
    "linked/middle.mjs",
    `export const functionNameMiddle = "Job";`,
  );
  yield* writeFile("linked/suffix.js", `export default "Number";`);
  yield* writeFile("linked/unselected.js");
  yield* fileSystem.makeDirectory(absolutePath("node_modules"));
  yield* fileSystem.symlink(
    absolutePath("linked"),
    absolutePath("node_modules/workspace"),
  );
  yield* fileSystem.symlink(
    absolutePath("mixed"),
    absolutePath("node_modules/mixed"),
  );
  const project = yield* Project.discover(packageRoot);
  const groupSpec = project.groups[0].groupSpec;
  const tableSource = project.tables[0].tableSource;
  const inspectDeclarations = Inspection.inspect([tableSource, groupSpec]);
  const missingAliasTargetError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    ConfectApp.ImportError.is(missingAliasTargetError),
    missingAliasTargetError.message,
  );
  for (const dependency of [
    "tsconfig.json",
    "base.json",
    "shared/missing.ts",
  ]) {
    NodeAssert.ok(
      Array.contains(
        missingAliasTargetError.dependencyPaths,
        absolutePath(dependency),
      ),
      dependency,
    );
  }
  yield* writeFile(
    "confect/jobs.spec.ts",
    `export {default} from "@app/jobs";`,
  );
  const missingDependencyError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    ConfectApp.ImportError.is(missingDependencyError),
    missingDependencyError.message,
  );
  NodeAssert.ok(
    Array.contains(
      missingDependencyError.dependencyPaths,
      absolutePath("linked/state.js"),
    ),
    missingDependencyError.message,
  );
  NodeAssert.ok(
    Array.contains(
      missingDependencyError.dependencyPaths,
      absolutePath("base.json"),
    ),
  );
  yield* writeFile(
    "linked/state.js",
    `export const functionNamePrefix = "send";`,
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
      "tsconfig.json",
      "shared/jobs.ts",
      "shared/extra.ts",
      `linked/${runtime}.js`,
      "linked/state.js",
      "linked/middle.mjs",
      "linked/suffix.js",
      "mixed/dist/esm/index.js",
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
      absolutePath("linked/unselected.js"),
    ),
  );
  yield* writeFile("linked/state.js", "export const functionNamePrefix = ;");
  const syntaxError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(ConfectApp.ImportError.is(syntaxError), syntaxError.message);
  NodeAssert.equal(
    syntaxError.absoluteFilePath,
    absolutePath("linked/state.js"),
  );
  NodeAssert.deepEqual(syntaxError.position, { line: 1, column: 35 });
  yield* writeFile(
    "linked/state.js",
    `throw new Error("bad state"); export const functionNamePrefix="broken";`,
  );
  const failedImportError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    ConfectApp.ImportError.is(failedImportError),
    failedImportError.message,
  );
  NodeAssert.equal(
    failedImportError.absoluteFilePath,
    absolutePath("linked/state.js"),
  );
  NodeAssert.deepEqual(failedImportError.inspectableSource, groupSpec);
  NodeAssert.equal(failedImportError.position?.line, 1);
  NodeAssert.ok(failedImportError.position.column > 0);
  NodeAssert.match(failedImportError.message, /bad state/u);
  NodeAssert.ok(
    Array.contains(
      failedImportError.dependencyPaths,
      absolutePath("base.json"),
    ),
  );
  NodeAssert.ok(
    Array.contains(
      failedImportError.dependencyPaths,
      absolutePath("tsconfig.json"),
    ),
  );
  yield* writeFile(
    "linked/state.js",
    `export const functionNamePrefix = "redo";`,
  );
  const repairedEvaluation = yield* inspectDeclarations;
  const groupDeclaration = repairedEvaluation.declarations[1];
  NodeAssert.ok(groupDeclaration?.role === "spec");
  NodeAssert.equal(
    groupDeclaration.functionDeclarations[0].functionName,
    "redoJobNumber0",
  );
  yield* writeFile(
    "confect/jobs.spec.ts",
    `import "./shared"; export default {};`,
  );
  yield* writeFile(
    "confect/shared.ts",
    `import { Id } from "./_generated/id";
type TableName = "jobs";
Id("jobs" as TableName);
throw new Error("rewritten module");`,
  );
  const rewrittenFailure = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    ConfectApp.ImportError.is(rewrittenFailure),
    rewrittenFailure.message,
  );
  NodeAssert.deepEqual(rewrittenFailure.inspectableSource, groupSpec);
  NodeAssert.equal(
    rewrittenFailure.absoluteFilePath,
    absolutePath("confect/shared.ts"),
  );
  NodeAssert.equal(rewrittenFailure.position?.line, 4);
  NodeAssert.ok(
    Array.contains(
      rewrittenFailure.dependencyPaths,
      absolutePath("confect/shared.ts"),
    ),
  );
  for (const { positionFileExpression, expectedSource, expectedPosition } of [
    {
      positionFileExpression: "NodeUrl.fileURLToPath(import.meta.url)",
      expectedSource: groupSpec,
      expectedPosition: { line: 2, column: 1 },
    },
    {
      positionFileExpression: '"unobserved.ts"',
      expectedSource: tableSource,
      expectedPosition: undefined,
    },
  ]) {
    yield* writeFile(
      "confect/jobs.spec.ts",
      `import * as NodeUrl from "node:url";
const referrer = NodeUrl.fileURLToPath(new URL("./tables/jobs.ts", import.meta.url));
throw {
  position: { file: ${positionFileExpression}, line: 2, column: 1 },
  referrer,
  specifier: "./shared",
  get stack() { throw new Error("read stack after locating import"); },
};
export default {};`,
    );
    const locatedFailure = yield* Effect.flip(inspectDeclarations);
    NodeAssert.ok(
      ConfectApp.ImportError.is(locatedFailure),
      locatedFailure.message,
    );
    NodeAssert.equal(
      locatedFailure.absoluteFilePath,
      expectedSource.absoluteFilePath,
    );
    NodeAssert.deepEqual(locatedFailure.position, expectedPosition);
  }
  yield* writeFile("confect/jobs.spec.ts", "export default {};");
  const invalidExportError = yield* Effect.flip(inspectDeclarations);
  NodeAssert.ok(
    ConfectApp.InvalidExportError.is(invalidExportError),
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
    dependencyPaths: [NodeWorkerThreads.workerData.request[0].absoluteFilePath]
  }
});
export default {};`,
  );
  const invalidResponseError = yield* Effect.flip(
    Inspection.inspect([groupSpec]),
  );
  NodeAssert.ok(
    ConfectApp.InvalidResponseError.is(invalidResponseError),
    invalidResponseError.message,
  );
  NodeAssert.deepEqual(invalidResponseError.dependencyPaths, [
    groupSpec.absoluteFilePath,
  ]);
});

await Effect.runPromise(
  moduleIdentityContract.pipe(
    Effect.andThen(runtimeContract),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);
