import assert from "node:assert/strict";
import { Evaluation, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { fixture } from "../fixture";

const runtime = process.versions.bun === undefined ? "node" : "bun";
assert.equal(runtime, process.argv[2]);

const contract = Effect.gen(function* () {
  const { root, local, fs, write } = yield* fixture;
  yield* write(
    "base.json",
    `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]}}}`,
  );
  yield* write("confect/tsconfig.json", `{"extends":"../base.json"}`);
  yield* write("confect/jobs.impl.ts");
  yield* write("confect/jobs.spec.ts", `export {default} from "@app/jobs";`);
  yield* write(
    "confect/tables/jobs.ts",
    `import {Table} from "@confect/core";
export default Table.make(() => { throw new Error("eager table") });`,
  );
  yield* write(
    "shared/jobs.ts",
    `import {GroupSpec, FunctionSpec} from "@confect/core";
import {name} from "workspace";
await import("./extra.ts?v=1");
if ((process.versions.bun === undefined ? "node" : "bun") !== "${runtime}") throw new Error("runtime handoff");
if (Object.keys(process.env).length !== 0) throw new Error("inherited environment");
if (process.execArgv.includes("--trace-warnings")) throw new Error("inherited unrelated flag");
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexInternalNodeAction()(name));`,
  );
  yield* write("shared/extra.ts", `export const version = 1;`);
  yield* write(
    "linked/package.json",
    `{"name":"workspace","type":"module","exports":{
    "compiler-test":{"linked-source":{"bun":"./bun.ts","node":{
      "node-addons":"./unselected.ts","compiler env":"./node.ts"
    }}},
    "default":"./unselected.ts"
  }}`,
  );
  yield* write(
    `linked/${runtime}.ts`,
    `import {prefix} from "./state.js";
import {middle} from "./middle.mjs";
import suffix from "./suffix.cjs";
enum Kind { Job }
export const name = prefix + middle + suffix + Kind.Job;`,
  );
  yield* write("linked/middle.mts", `export const middle: string = "Job";`);
  yield* write(
    "linked/suffix.cts",
    `const suffix: string = "Number"; module.exports = suffix;`,
  );
  yield* write("linked/unselected.ts");
  yield* fs.makeDirectory(local("node_modules"));
  yield* fs.symlink(local("linked"), local("node_modules/workspace"));
  const project = yield* Project.discover(root);
  const spec = project.groups[0].spec;
  const table = project.tables[0].source;
  const inspect = Evaluation.inspect([table, spec]);
  const missing = yield* Effect.flip(inspect);
  assert.ok(Evaluation.ImportError.is(missing), missing.message);
  assert.ok(
    Array.contains(missing.dependencies, local("linked/state.ts")),
    missing.message,
  );
  yield* write("linked/state.ts", `export const prefix: string = "send";`);
  const loaded = yield* inspect;
  assert.deepEqual(loaded.declarations, [
    { role: "table", path: table.path },
    {
      role: "spec",
      path: spec.path,
      runtime: "Node",
      reuseContext: false,
      middleware: [],
      functions: [
        {
          name: "sendJobNumber0",
          kind: "action",
          provenance: "Convex",
          visibility: "internal",
          middleware: [],
        },
      ],
    },
  ]);
  const watched = Array.map(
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
    local,
  );
  assert.deepEqual(Array.difference(watched, loaded.dependencies), []);
  assert.ok(
    !Array.contains(loaded.dependencies, local("linked/unselected.ts")),
  );
  yield* write("linked/state.ts", "export const prefix = ;");
  const syntax = yield* Effect.flip(inspect);
  assert.ok(Evaluation.ImportError.is(syntax), syntax.message);
  assert.equal(syntax.path, local("linked/state.ts"));
  assert.deepEqual(syntax.position, { line: 1, column: 23 });
  yield* write(
    "linked/state.ts",
    `throw new Error("bad state"); export const prefix="broken";`,
  );
  const broken = yield* Effect.flip(inspect);
  assert.ok(Evaluation.ImportError.is(broken), broken.message);
  assert.equal(broken.path, local("linked/state.ts"));
  assert.deepEqual(broken.source, spec);
  assert.equal(broken.position?.line, 1);
  assert.ok(broken.position.column > 0);
  assert.match(broken.message, /bad state/u);
  yield* write("linked/state.ts", `export const prefix: string = "redo";`);
  const repaired = yield* inspect;
  const group = repaired.declarations[1];
  assert.ok(group?.role === "spec");
  assert.equal(group.functions[0].name, "redoJobNumber0");
  yield* write("confect/jobs.spec.ts", "export default {};");
  const invalid = yield* Effect.flip(inspect);
  assert.ok(Evaluation.InvalidExportError.is(invalid), invalid.message);
  assert.deepEqual(invalid.source, spec);
});

await Effect.runPromise(
  contract.pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
