import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import * as BinaryConsumer from "./BinaryConsumer";

const build = ["build", "--target", "convex"];
const groupSpec = `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { actionName } from "@settings";
export default GroupSpec.make().addFunction(FunctionSpec.publicAction({
  name: actionName, returns: () => Schema.Null,
}));`;
const groupImpl = `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import events from "./events.spec";
import { actionName } from "@settings";
export default GroupImpl.make(events).pipe(
  Layer.provide(FunctionImpl.make(events, actionName, () => Effect.succeed(null))),
  GroupImpl.finalize,
);`;
const application = Effect.gen(function* () {
  const consumer = yield* BinaryConsumer.make;
  yield* consumer.write("tsconfig.json", `{"extends":"./base.json"}`);
  yield* consumer.write(
    "base.json",
    `{"compilerOptions":{"paths":{"@settings":["./settings.ts"]}}}`,
  );
  yield* consumer.write(
    "settings.ts",
    `enum Actions { Dispatch = "dispatch" }
class Settings { constructor(readonly action: Actions.Dispatch) {} }
export const actionName = new Settings(Actions.Dispatch).action;`,
  );
  yield* consumer.write("confect/tasks/events.spec.ts", groupSpec);
  yield* consumer.write("confect/tasks/events.impl.ts", groupImpl);
  return consumer;
});

layer(NodeServices.layer, { excludeTestServices: true })("generation", (it) => {
  it.effect.each(BinaryConsumer.Runtime.literals)(
    "keeps wrapper ownership and removes only stale table helpers during codegen on %s",
    (runtime) =>
      Effect.gen(function* () {
        const {
          run,
          read,
          write,
          exists,
          fileSystem,
          absolutePath,
          packageRoot,
        } = yield* application;
        const generate = run(["codegen"], packageRoot, {}, runtime);
        const table = "confect/tables/tasks.ts";
        const helper = "confect/_generated/tables/tasks.ts";
        const wrapper = "convex/tasks/events.ts";
        const registration =
          "confect/_generated/registeredFunctions/tasks/events.ts";
        const manifest = "confect/_generated/.confect-outputs.json";
        yield* write(
          table,
          `import { Table } from "@confect/core"; export default Table.make(() => ({}));`,
        );
        const conventional = run(build, packageRoot, {}, runtime);
        const initial = yield* conventional;
        assert.strictEqual(initial.status, 0, initial.output);
        const wrapperText = yield* read(wrapper);
        const helperText = yield* read(helper);
        yield* fileSystem.remove(absolutePath(table));
        yield* write(helper, "edited");
        const conflict = yield* generate;
        expect(conflict.status).toBe(1);
        expect(conflict.output).toContain("ModifiedOutputError");
        const preservedHelper = yield* read(helper);
        expect(preservedHelper).toBe("edited");
        yield* write(helper, helperText);
        yield* write(wrapper, "edited wrapper");
        yield* fileSystem.remove(absolutePath(registration));
        const generated = yield* generate;
        assert.strictEqual(generated.status, 0, generated.output);
        const staleHelperExists = yield* exists(helper);
        expect(staleHelperExists).toBe(false);
        const preservedWrapper = yield* read(wrapper);
        expect(preservedWrapper).toBe("edited wrapper");
        const updatedManifest = yield* read(manifest);
        expect(updatedManifest).toContain(wrapper);
        expect(updatedManifest).toContain(registration);
        const regenerated = yield* exists(registration);
        expect(regenerated).toBe(false);
        const modified = yield* conventional;
        expect(modified.output).toContain("ModifiedOutputError");
        yield* write(wrapper, wrapperText);
        const restored = yield* conventional;
        assert.strictEqual(restored.status, 0, restored.output);
        yield* fileSystem.remove(absolutePath(manifest));
        const unowned = yield* generate;
        expect(unowned.status).toBe(1);
        expect(unowned.output).toContain("ModuleConflictError");
        const adopted = yield* exists(manifest);
        expect(adopted).toBe(false);
      }),
    60_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "uses the app config and rejects path shortcuts on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { run, write, read, exists, packageRoot } = yield* application;
        const generate = run(build, packageRoot, {}, runtime);
        const rejected = Effect.fnUntraced(function* (
          tag: string,
          remedy: string,
        ) {
          const result = yield* generate;
          assert.strictEqual(result.status, 1, result.output);
          expect(result.output).toContain(tag);
          expect(result.output).toContain(remedy);
          const published = yield* exists("convex/tasks/events.ts");
          expect(published).toBe(false);
        });
        const appConfig = yield* read("base.json");
        yield* write(
          "confect/tasks/tsconfig.json",
          `{"compilerOptions":{"paths":{"@settings":["../../settings.ts"]}}}`,
        );
        yield* write("base.json", "{}");
        yield* rejected("UnresolvedImportError", "@settings");
        yield* write(
          "base.json",
          `{"compilerOptions":{"paths":{"@settings":["./settings.ts"],"@helpers/*":["./confect/_generated/*"]}}}`,
        );
        yield* write(
          "confect/tasks/events.impl.ts",
          String.replace(groupImpl, "../_generated/server", "@helpers/server"),
        );
        yield* rejected("HelperPathError", "relative path");
        yield* write("confect/tasks/events.impl.ts", groupImpl);
        yield* write(
          "../shared/package.json",
          `{"name":"shared","type":"module","exports":"./index.js"}`,
        );
        yield* write(
          "../shared/index.js",
          `export const actionName = "dispatch";`,
        );
        yield* write(
          "base.json",
          `{"compilerOptions":{"paths":{"@settings":["../shared/index.js"]}}}`,
        );
        yield* rejected("PackageBoundaryError", "built ESM");
        yield* write("base.json", appConfig);
        const repaired = yield* generate;
        assert.strictEqual(repaired.status, 0, repaired.output);
        expect(repaired.output).toContain(`Confect build runtime: ${runtime}`);
        const wrapper = yield* read("convex/tasks/events.ts");
        expect(wrapper).toContain("dispatch");
      }),
    60_000,
  );

  it.effect(
    "requires the Convex functions directory before evaluating the app",
    () =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, run, write, exists } =
          yield* application;
        yield* fileSystem.remove(absolutePath("convex"));
        yield* write(
          "confect/tasks/events.spec.ts",
          `throw new Error("unexpected evaluation");`,
        );
        const failure = yield* run(build);
        assert.strictEqual(failure.status, 1, failure.output);
        expect(failure.output).toContain("ReadError");
        expect(failure.output).toContain(absolutePath("convex"));
        expect(failure.output).not.toContain("unexpected evaluation");
        const helpersCreated = yield* exists("confect/_generated");
        expect(helpersCreated).toBe(false);
      }),
    30_000,
  );

  it.effect(
    "rejects a tsconfig cycle but only warns for action-only context reuse",
    () =>
      Effect.gen(function* () {
        const { run, write, read } = yield* application;
        const inheritedConfiguration = yield* read("base.json");
        yield* write("base.json", `{"extends":"./tsconfig.json"}`);
        const cycle = yield* run(build);
        assert.strictEqual(cycle.status, 1, cycle.output);
        expect(cycle.output).toContain("tsconfig.json");
        expect(cycle.output).toMatch(/circular|cycle/iu);
        expect(cycle.output).not.toContain(BinaryConsumer.readiness);
        yield* write("base.json", inheritedConfiguration);
        yield* write(
          "confect/tasks/events.spec.ts",
          String.replace(
            groupSpec,
            "GroupSpec.make()",
            "GroupSpec.make({ experimental_reuseContext: true })",
          ),
        );
        const generated = yield* run(build);
        assert.strictEqual(generated.status, 0, generated.output);
        expect(generated.output).toContain("events.spec.ts");
        expect(generated.output).toContain("experimental_reuseContext");
        expect(generated.output).toContain(BinaryConsumer.readiness);
      }),
    30_000,
  );

  it.effect(
    "resolves the nearest package through a linked working directory and Windows short paths",
    () =>
      Effect.gen(function* () {
        const { fileSystem, packageRoot, absolutePath, run, read } =
          yield* application;
        const path = yield* Path.Path;
        const linkedRoot = absolutePath("../linked");
        yield* fileSystem.symlink(packageRoot, linkedRoot);
        const checkGeneration = Effect.fnUntraced(function* (root: string) {
          const { status, output } = yield* run(
            build,
            path.join(root, "confect", "tasks"),
          );
          assert.strictEqual(status, 0, output);
          expect(output).toContain(BinaryConsumer.readiness);
          const wrapper = yield* read("convex/tasks/events.ts");
          expect(wrapper).toContain("dispatch");
          expect(wrapper).toContain(
            "../../confect/_generated/registeredFunctions/tasks/events",
          );
          expect(wrapper).not.toContain("\\");
        });
        yield* checkGeneration(linkedRoot);
        if (process.platform === "win32") {
          const command = yield* ChildProcess.make(
            "cmd.exe",
            ["/d", "/c", "for %I in (.) do @echo %~fsI"],
            { cwd: packageRoot, extendEnv: false },
          );
          const shortRoot = yield* command.stdout.pipe(
            Stream.decodeText(),
            Stream.mkString,
          );
          const exitCode = yield* command.exitCode;
          expect(exitCode).toBe(0);
          yield* checkGeneration(String.trim(shortRoot));
        }
      }),
    30_000,
  );

  it.effect(
    "reports actionable migration errors once without publishing partial deployment files",
    () =>
      Effect.gen(function* () {
        const { run, write, exists } = yield* application;
        yield* write("package.json", "{}");
        const packageFailure = yield* run(["codegen"]);
        assert.strictEqual(packageFailure.status, 1, packageFailure.output);
        expect(packageFailure.output).toContain("PackageTypeError");
        expect(packageFailure.output).toContain(`"type": "module"`);
        expect(packageFailure.output).not.toContain(BinaryConsumer.readiness);
        yield* write("package.json", `{"type":"module"}`);
        yield* write(
          "confect/tasks/events.impl.ts",
          `${groupImpl}\nexport const load = (path: string) => import(path);`,
        );
        const importFailure = yield* run(build);
        assert.strictEqual(importFailure.status, 1, importFailure.output);
        expect(
          String.split(importFailure.output, "ComputedImportError"),
        ).toHaveLength(2);
        expect(importFailure.output).toMatch(/events\.impl\.ts:\d+:\d+:/u);
        expect(importFailure.output).toContain("literal");
        expect(importFailure.output).not.toContain(BinaryConsumer.readiness);
        const schemaExists = yield* exists("convex/schema.ts");
        const wrapperExists = yield* exists("convex/tasks/events.ts");
        expect(schemaExists).toBe(false);
        expect(wrapperExists).toBe(false);
      }),
    30_000,
  );

  it.effect(
    "recovers from configuration and table failures and defers owned deletions until validation succeeds",
    () =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, start, run, write, read, exists } =
          yield* application;
        yield* write("convex.json", "{");
        const invalidConfiguration = yield* run(build);
        assert.strictEqual(
          invalidConfiguration.status,
          1,
          invalidConfiguration.output,
        );
        expect(invalidConfiguration.output).toContain(
          "InvalidConfigurationError",
        );
        expect(invalidConfiguration.output).toContain("convex.json");
        expect(invalidConfiguration.output).not.toContain(
          BinaryConsumer.readiness,
        );

        yield* write("confect/tables/jobs.ts", "export default {};");
        yield* write("confect/auth.ts", "export default { providers: [] };");
        yield* write(
          "confect/http.ts",
          `import { httpRouter } from "convex/server"; export default httpRouter();`,
        );
        const manualCrons = `import { cronJobs } from "convex/server"; export default cronJobs();`;
        yield* write("convex/crons.ts", manualCrons);
        const watcher = yield* start([...build, "--watch"]);
        const reports = yield* watcher.all.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter(
            (line) =>
              String.includes(line, BinaryConsumer.readiness) ||
              String.includes(line, "Confect build runtime:") ||
              /\b\w+Error\b/u.test(line),
          ),
          Stream.toQueue({ capacity: 32 }),
        );
        const nextReport = Queue.take(reports);
        const expectReport = (text: string) =>
          Effect.map(nextReport, (report) => expect(report).toContain(text));
        yield* expectReport(
          `Confect build runtime: Node.js ${process.versions.node}`,
        );
        yield* expectReport("InvalidConfigurationError");
        yield* write("convex.json", `{"functions":"./convex/"}`);
        yield* expectReport("InvalidExportError");
        const schemaExists = yield* exists("convex/schema.ts");
        expect(schemaExists).toBe(false);
        yield* write(
          "confect/tables/jobs.ts",
          `import { Table } from "@confect/core"; export default Table.make(() => ({}));`,
        );
        yield* expectReport(BinaryConsumer.readiness);
        const initialWrapper = yield* read("convex/tasks/events.ts");
        expect(initialWrapper).toContain("dispatch");
        yield* write(
          "confect/tasks/events.impl.ts",
          `${groupImpl}\nexport const revision = 1;`,
        );
        yield* expectReport(BinaryConsumer.readiness);
        const unchangedWrapper = yield* read("convex/tasks/events.ts");
        expect(unchangedWrapper).toBe(initialWrapper);
        yield* write(
          "confect/tasks/events.impl.ts",
          `import events from "./events.spec"; export default events;`,
        );
        yield* expectReport("InvalidImplError");
        for (const entry of ["auth", "http"]) {
          yield* fileSystem.remove(absolutePath(`confect/${entry}.ts`));
          yield* expectReport("InvalidImplError");
        }
        const optionalOutputs = ["convex/auth.config.ts", "convex/http.ts"];
        for (const file of optionalOutputs) {
          const stillExists = yield* exists(file);
          assert.isTrue(stillExists, file);
        }
        yield* write("confect/tasks/events.impl.ts", groupImpl);
        yield* expectReport(BinaryConsumer.readiness);
        for (const file of optionalOutputs) {
          const stillExists = yield* exists(file);
          assert.isFalse(stillExists, file);
        }
        const preservedCrons = yield* read("convex/crons.ts");
        expect(preservedCrons).toBe(manualCrons);
        yield* write("settings.ts", `export const actionName = "retry";`);
        yield* expectReport(BinaryConsumer.readiness);
        const changedWrapper = yield* read("convex/tasks/events.ts");
        expect(changedWrapper).toContain("retry");
        const echo = yield* nextReport.pipe(Effect.timeoutOption("1 second"));
        expect(echo).toEqual(Option.none());
        const running = yield* watcher.isRunning;
        expect(running).toBe(true);
      }),
    60_000,
  );
});
