import { Evaluation, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { fixture } from "../fixture";

layer(NodeServices.layer)("Evaluation.inspect", (it) => {
  it.effect.each(["node", "bun"] as const)(
    "preserves the %s runtime across edits, failures and repairs",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const child = yield* ChildProcess.make(
          runtime,
          [
            ...(runtime === "bun"
              ? ["--no-env-file", "--no-install"]
              : ["--import=tsx", "--no-addons"]),
            "--conditions=compiler-test",
            "--conditions=linked-source",
            path.join(import.meta.dirname, "runtime.ts"),
            runtime,
          ],
          runtime === "node"
            ? {
                extendEnv: true,
                env: {
                  NODE_OPTIONS: '--conditions="compiler env" --trace-warnings',
                },
              }
            : {},
        );
        const [output, status] = yield* Effect.all(
          [
            child.all.pipe(Stream.decodeText(), Stream.mkString),
            child.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(status, 0, output);
      }),
    30_000,
  );
  it.effect("rejects malformed messages at the worker boundary", () =>
    Effect.gen(function* () {
      const { root, write } = yield* fixture;
      yield* write(
        "confect/jobs.spec.ts",
        `import {parentPort} from "node:worker_threads";
parentPort.postMessage({_tag:"Success",report:{dependencies:[],declarations:[]}});
export default {};`,
      );
      yield* write("confect/jobs.impl.ts");
      const project = yield* Project.discover(root);
      const source = project.groups[0].spec;
      const invalid = yield* Effect.flip(Evaluation.inspect([source]));
      expect(Evaluation.InvalidResponseError.is(invalid)).toBe(true);
      expect(invalid.dependencies).toEqual([source.file]);
    }),
  );
  it.effect(
    "reports the expected table export and separates a premature worker exit",
    () =>
      Effect.gen(function* () {
        const { root, write } = yield* fixture;
        yield* write("confect/tables/notes.ts", "export default {};");
        const project = yield* Project.discover(root);
        const source = project.tables[0].source;
        const inspect = Evaluation.inspect([source]);
        const invalid = yield* Effect.flip(inspect);
        expect(Evaluation.InvalidExportError.is(invalid)).toBe(true);
        expect(invalid.message).toContain("Table.make (unnamed)");
        expect(invalid).toMatchObject({ source });
        yield* write("confect/tables/notes.ts", "process.exit(17);");
        const exit = yield* Effect.flip(inspect);
        expect(Evaluation.WorkerExitError.is(exit)).toBe(true);
        expect(exit).toMatchObject({ status: 17, dependencies: [source.file] });
      }),
  );

  it.effect("rejects a Node spec containing a Convex action", () =>
    Effect.gen(function* () {
      const { root, write } = yield* fixture;
      yield* write(
        "confect/jobs.spec.ts",
        `import {GroupSpec,FunctionSpec} from "@confect/core";
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexPublicAction()("jobs"));`,
      );
      yield* write("confect/jobs.impl.ts");
      const project = yield* Project.discover(root);
      const invalid = yield* Effect.flip(
        Evaluation.inspect([project.groups[0].spec]),
      );
      expect(Evaluation.InvalidExportError.is(invalid)).toBe(true);
    }),
  );
  it.effect(
    "loads selected declarations without executing implementations or forcing schemas",
    () =>
      Effect.gen(function* () {
        const { root, write } = yield* fixture;
        yield* write(
          "confect/tables/notes.ts",
          `import {Table} from "@confect/core";
export default Table.make(() => { throw new Error("eager table") });`,
        );
        yield* write(
          "confect/notes.spec.ts",
          `import {GroupSpec, FunctionSpec} from "@confect/core";
export const extra = "other export";
const lazy = () => { throw new Error("eager codec") };
export default GroupSpec.make({experimental_reuseContext:true})
  .addFunction(FunctionSpec.publicQuery({name:"list",args:lazy,returns:lazy,error:lazy}));`,
        );
        yield* write("confect/notes.impl.ts", `import "./_generated/server";`);
        yield* write("confect/crons.ts");
        yield* write("confect/dependencies.ts");
        yield* write("convex/convex.config.ts");
        const project = yield* Project.discover(root);
        const report = yield* Evaluation.inspect([
          project.tables[0].source,
          project.groups[0].spec,
        ]);
        expect(report.declarations).toEqual([
          { role: "table", path: "confect/tables/notes.ts" },
          {
            role: "spec",
            path: "confect/notes.spec.ts",
            runtime: "Convex",
            reuseContext: true,
            middleware: [],
            functions: [
              {
                name: "list",
                kind: "query",
                visibility: "public",
                provenance: "Confect",
                middleware: [],
              },
            ],
          },
        ]);
        expect(report.dependencies).not.toContain(project.groups[0].impl.file);
      }),
  );

  it.effect(
    "resolves inherited aliases and linked packages, then reloads a repaired transitive dependency",
    () =>
      Effect.gen(function* () {
        const { fs, root, local, write } = yield* fixture;
        yield* write(
          "base.json",
          `{"compilerOptions":{"paths":{"@app/*":["./shared/*"]}}}`,
        );
        yield* write("confect/tsconfig.json", `{"extends":"../base.json"}`);
        yield* write(
          "confect/jobs.spec.ts",
          `export {default} from "@app/jobs"`,
        );
        yield* write("confect/jobs.impl.ts");
        yield* write(
          "shared/jobs.ts",
          `import {GroupSpec,FunctionSpec} from "@confect/core";
import {name} from "workspace";
export default GroupSpec.makeNode().addFunction(FunctionSpec.convexInternalNodeAction()(name));`,
        );
        yield* write(
          "linked/package.json",
          `{"name":"workspace","type":"module","exports":{"import":"./entry.ts","require":"./missing.cjs"}}`,
        );
        yield* write("linked/entry.ts", `export {name} from "./value.js";`);
        yield* fs.makeDirectory(local("node_modules"));
        yield* fs.symlink(local("linked"), local("node_modules/workspace"));
        const project = yield* Project.discover(root);
        const inspect = Evaluation.inspect([project.groups[0].spec]);
        const missing = yield* Effect.flip(inspect);
        expect(Evaluation.ImportError.is(missing)).toBe(true);
        expect(missing).toMatchObject({
          source: project.groups[0].spec,
          path: local("linked/entry.ts"),
        });
        expect(missing.message).toContain("ERR_MODULE_NOT_FOUND");
        expect(missing.dependencies).toContain(local("linked/value.ts"));
        yield* write(
          "linked/value.ts",
          `export const name: string = "deliver"`,
        );
        const report = yield* inspect;
        expect(report.declarations).toMatchObject([
          {
            runtime: "Node",
            functions: [
              {
                kind: "action",
                name: "deliver",
                visibility: "internal",
                provenance: "Convex",
              },
            ],
          },
        ]);
        expect(report.dependencies).toEqual(
          expect.arrayContaining([
            local("base.json"),
            local("confect/tsconfig.json"),
            local("shared/jobs.ts"),
            local("linked/entry.ts"),
            local("linked/value.ts"),
          ]),
        );
        yield* write("linked/value.ts", `export const name = "send"`);
        expect((yield* inspect).declarations).toMatchObject([
          { functions: [{ name: "send" }] },
        ]);
      }),
  );

  it.effect(
    "keeps ESM query and fragment identity separate from watch paths",
    () =>
      Effect.gen(function* () {
        const { root, write, local } = yield* fixture;
        yield* write("confect/jobs.impl.ts");
        yield* write(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import first from "./name.mjs?name=send#Job";
import second from "./name.mjs?name=To#Queue";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(first + second));`,
        );
        yield* write(
          "confect/name.mts",
          `const url = new URL(import.meta.url);
export default (url.searchParams.get("name") ?? "missing") + url.hash.slice(1);`,
        );
        const project = yield* Project.discover(root);
        const report = yield* Evaluation.inspect([project.groups[0].spec]);
        expect(report.declarations).toMatchObject([
          { functions: [{ name: "sendJobToQueue" }] },
        ]);
        expect(
          Array.filter(report.dependencies, String.includes("name.mts")),
        ).toEqual([local("confect/name.mts")]);
      }),
  );

  it.effect("honors a CommonJS package type for a .ts helper", () =>
    Effect.gen(function* () {
      const { root, write } = yield* fixture;
      yield* write("confect/jobs.impl.ts");
      yield* write(
        "confect/jobs.spec.ts",
        `import { GroupSpec, FunctionSpec } from "@confect/core";
import name from "../shared/name.ts";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(name));`,
      );
      yield* write("shared/package.json", '{"type":"commonjs"}');
      yield* write(
        "shared/name.ts",
        `const name: string = "send"; module.exports = name;`,
      );
      const project = yield* Project.discover(root);
      const report = yield* Evaluation.inspect([project.groups[0].spec]);
      expect(report.declarations).toMatchObject([
        { functions: [{ name: "send" }] },
      ]);
    }),
  );

  it.effect(
    "selects conditioned workspace sources and follows emitted ESM and CommonJS extensions",
    () =>
      Effect.gen(function* () {
        const { root, write, fs, local } = yield* fixture;
        yield* write("confect/jobs.impl.ts");
        yield* write(
          "confect/jobs.spec.ts",
          `export { default } from "workspace"`,
        );
        yield* write(
          "linked/package.json",
          `{"name":"workspace","exports":{"compiler-test":{"linked-source":"./entry.ts"},"default":"./absent.js"}}`,
        );
        yield* write(
          "linked/entry.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import { prefix } from "./prefix.mjs";
import suffix from "./suffix.cjs";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicAction()(prefix + suffix));`,
        );
        yield* write("linked/prefix.mts", `export const prefix: string = "do"`);
        yield* write(
          "linked/suffix.cts",
          `const suffix: string = "Work"; module.exports = suffix`,
        );
        yield* fs.makeDirectory(local("node_modules"));
        yield* fs.symlink(local("linked"), local("node_modules/workspace"));
        const project = yield* Project.discover(root);
        const result = yield* Evaluation.inspect([project.groups[0].spec]);
        expect(result.declarations).toMatchObject([
          { functions: [{ name: "doWork" }] },
        ]);
        expect(result.dependencies).toContain(local("linked/prefix.mts"));
        expect(result.dependencies).toContain(local("linked/suffix.cts"));
      }),
  );

  it.effect(
    "preserves self-references, CommonJS conditions, aliases and original import URLs",
    () =>
      Effect.gen(function* () {
        const { root, write, local } = yield* fixture;
        yield* write(
          "package.json",
          `{"name":"app","type":"module","exports":{"./bridge":"./bridge.cjs","./value":{"import":"./unexpected.js","require":"./value.cjs"}}}`,
        );
        yield* write(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@local/*":["./shared/*"]}}}`,
        );
        yield* write(
          "bridge.cjs",
          `module.exports = require("@local/name") + require("app/value")`,
        );
        yield* write("value.cjs", `module.exports = "Name"`);
        yield* write("shared/name.cjs", `module.exports = "user"`);
        yield* write("confect/jobs.impl.ts");
        yield* write(
          "confect/jobs.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import name from "app/bridge";
enum Kind { Query }
if (!import.meta.url.endsWith("/confect/jobs.spec.ts")) throw new Error("wrong module URL");
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()(name + Kind.Query));`,
        );
        const project = yield* Project.discover(root);
        const report = yield* Evaluation.inspect([project.groups[0].spec]);
        expect(report.declarations).toMatchObject([
          { functions: [{ name: "userName0" }] },
        ]);
        expect(report.dependencies).toContain(local("shared/name.cjs"));
      }),
  );

  it.effect(
    "keeps failed imports and module state out of subsequent evaluations",
    () =>
      Effect.gen(function* () {
        const { root, write, local } = yield* fixture;
        yield* write("confect/notes.impl.ts");
        yield* write(
          "confect/notes.spec.ts",
          `import "./state"; export default {};`,
        );
        yield* write("confect/state.ts", `throw new Error("invalid state")`);
        const project = yield* Project.discover(root);
        const inspect = Evaluation.inspect([project.groups[0].spec]);
        const failure = yield* Effect.flip(inspect);
        expect(Evaluation.ImportError.is(failure)).toBe(true);
        expect(failure.message).toContain("invalid state");
        expect(failure).toMatchObject({
          source: project.groups[0].spec,
          path: local("confect/state.ts"),
          position: { line: 1, column: 7 },
        });
        expect(failure.dependencies).toContain(local("confect/state.ts"));
        yield* write(
          "confect/state.ts",
          `if (Object.keys(process.env).length !== 0) throw new Error("inherited environment");`,
        );
        const invalid = yield* Effect.flip(inspect);
        expect(Evaluation.InvalidExportError.is(invalid)).toBe(true);
        expect(invalid).toMatchObject({
          source: { role: "spec", file: local("confect/notes.spec.ts") },
        });
        expect(invalid.message).toContain("GroupSpec.make");
      }),
  );
});
