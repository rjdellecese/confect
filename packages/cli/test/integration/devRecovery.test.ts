import { codegenHandler } from "@confect/cli/confect/codegen";
import {
  ImplUnknownFunctionError,
  renderCodegenError,
} from "@confect/cli/CodegenError";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import { assert, expect, layer } from "@effect/vitest";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const success = "Generated files are up-to-date";

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "confect dev",
  (it) => {
    it.effect.each(["waiting for output", "closing the scope"] as const)(
      "surfaces a dev-loop crash after readiness when %s",
      (observation) =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const crash = yield* Deferred.make<void>();
          const running = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
          const defect = "simulated dev-loop crash";
          const exit = yield* Effect.gen(function* () {
            const watching = yield* InProcessDev.start({
              ...project,
              provide: () =>
                Effect.gen(function* () {
                  const fiber = yield* Effect.fiber;
                  yield* Deferred.succeed(running, fiber);
                  yield* Console.log(success);
                  yield* Deferred.await(crash);
                  return yield* Effect.die(defect);
                }),
            });
            yield* watching.waitFor(success);
            yield* Deferred.succeed(crash, undefined);
            if (observation === "waiting for output") {
              yield* watching.waitFor("next rebuild");
            } else {
              const fiber = yield* Deferred.await(running);
              yield* Fiber.await(fiber);
              expect(watching.output()).toBe(`${success}\n`);
            }
          }).pipe(Effect.scoped, Effect.exit);
          expect(exit).toEqual(Exit.die(defect));
        }),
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
      "recovers an invalid %s without executing it",
      (file) =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write(`confect/${file}`, "export default ;");
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor('Unexpected ";"');
          const current2 = watching.output();
          expect(current2).not.toContain(success);
          yield* project.write(
            `confect/${file}`,
            'import "./_generated/registeredFunctions/notes"; import "../convex/notes"; throw new Error("Optional runtime must not execute"); export default {};',
          );
          yield* watching.waitFor(success);
          const current3 = watching.output();
          expect(current3).not.toContain("Optional runtime must not execute");
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reports the build error that a generation's output leaves behind",
      () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write("confect/tables/things.ts", Project.table);
          yield* project.write(
            "confect/notes.impl.ts",
            `import thingsTable from "./_generated/tables/things";\nexport const things = thingsTable;\n${Project.impl}`,
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          yield* Project.remove(
            path.join(project.root, "confect", "tables", "things.ts"),
          );
          yield* watching.waitFor(
            'Could not resolve "./_generated/tables/things"',
          );
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reports root dependencies that stop compiling and recovers without changing generated files",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write(
            "confect/dependencies.ts",
            Project.rootDependencies,
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const generated = yield* project.generatedFiles;
          watching.clear();
          yield* project.write("confect/dependencies.ts", "export default ;");
          yield* watching.waitFor('Unexpected ";"');
          const broken = watching.output();
          expect(broken).toContain("dependencies.ts");
          expect(broken).not.toContain(success);
          const duringFailure = yield* project.generatedFiles;
          expect(duringFailure).toEqual(generated);
          yield* project.write(
            "confect/dependencies.ts",
            `${Project.rootDependencies}\n// repaired\n`,
          );
          yield* watching.waitFor(success);
          const recovered = yield* project.generatedFiles;
          expect(recovered).toEqual(generated);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reports generated files up-to-date only after the build errors clear",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write(
            "confect/dependencies.ts",
            Project.rootDependencies,
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          watching.clear();
          yield* project.write("confect/dependencies.ts", "export default ;");
          yield* watching.waitFor('Unexpected ";"');
          yield* project.write(
            "confect/notes.impl.ts",
            `${Project.impl}\nimport { mark } from "../probe";\nmark("IMPL:notes");\n`,
          );
          yield* watching.waitFor("IMPL:notes");
          expect(watching.output()).not.toContain(success);
          yield* project.write(
            "confect/dependencies.ts",
            `${Project.rootDependencies}\n// repaired\n`,
          );
          yield* watching.waitFor(success);
          expect(pipe(watching.output(), String.split(success))).toHaveLength(
            2,
          );
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reports an invalid optional module once and exits unsuccessfully without readiness",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write("confect/http.ts", "export default ;");
          const once = yield* project.start("codegen");
          const exitCode = yield* once.handle.exitCode;
          yield* once.closed;
          expect(exitCode).toBe(1);
          expect(once.output()).not.toContain(success);
          expect(String.split(once.output(), 'Unexpected ";"')).toHaveLength(2);
          expect(once.output()).not.toContain("BundleFailedError");
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "does not hide a failing impl when an unrelated impl is edited",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write("confect/other.spec.ts", Project.spec);
          const otherImpl = Project.implFor("other");
          yield* project.write("confect/other.impl.ts", otherImpl);
          const watching = yield* project.start("dev");
          yield* watching.waitFor(success);
          yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
          yield* watching.waitFor("does not implement every function");
          const before = watching.output();
          yield* project.write(
            "confect/other.impl.ts",
            `${otherImpl}\n// unrelated edit\n`,
          );
          yield* watching.waitFor("does not implement every function");
          const current4 = watching.output();
          expect(pipe(current4, String.slice(before.length))).not.toContain(
            success,
          );
          yield* project.write("confect/notes.impl.ts", Project.impl);
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each([
      { missing: "spec", directory: "" },
      { missing: "impl", directory: "" },
      { missing: "spec", directory: "nested/" },
      { missing: "impl", directory: "nested/" },
    ] as const)(
      'reports a missing $missing in "$directory" and recovers when it is authored',
      ({ missing, directory }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const spec =
            directory !== ""
              ? pipe(
                  Project.spec,
                  String.replaceAll('"./_generated/', '"../_generated/'),
                )
              : Project.spec;
          const impl =
            directory !== ""
              ? pipe(
                  Project.impl,
                  String.replaceAll('"./_generated/', '"../_generated/'),
                )
              : Project.impl;
          if (directory !== "") {
            yield* fs.makeDirectory(
              path.join(project.root, "confect", directory),
            );
            yield* fs.remove(path.join(project.root, "confect/notes.spec.ts"));
            yield* fs.remove(path.join(project.root, "confect/notes.impl.ts"));
            yield* project.write(`confect/${directory}notes.spec.ts`, spec);
            yield* project.write(`confect/${directory}notes.impl.ts`, impl);
          }
          const missingFile = `confect/${directory}notes.${missing}.ts`;
          yield* fs.remove(path.join(project.root, missingFile));
          const result = yield* project
            .provide(codegenHandler)
            .pipe(Effect.result);
          assert(result._tag === "Failure");
          expect(result.failure._tag).toBe(
            missing === "impl"
              ? "MissingImplFileError"
              : "MissingSpecFileError",
          );
          yield* fs.remove(path.join(project.root, "confect/_generated"), {
            recursive: true,
          });
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(`has no sibling ${missing}`);
          const current6 = watching.output();
          expect(current6).not.toContain(success);
          yield* project.write(missingFile, missing === "spec" ? spec : impl);
          yield* watching.waitFor(success);
          const actual3 = yield* fs.exists(
            path.join(project.root, `convex/${directory}notes.ts`),
          );
          expect(actual3).toBe(true);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reports a stale impl after a spec rename and recovers when the impl is saved",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          watching.clear();
          yield* project.write(
            "confect/notes.spec.ts",
            pipe(
              Project.spec,
              String.replace('name: "list"', 'name: "listAll"'),
            ),
          );
          yield* watching.waitFor(
            renderCodegenError(
              ImplUnknownFunctionError.make({
                implPath: "notes.impl.ts",
                groupPath: "notes",
                functionNames: ["list"],
                specFunctionNames: ["listAll"],
              }),
            ),
          );
          const stale = watching.output();
          expect(stale).not.toContain(success);
          yield* project.write(
            "confect/notes.impl.ts",
            pipe(Project.impl, String.replaceAll('"list"', '"listAll"')),
          );
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "recovers when an invalid table is fixed before bindings exist",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          yield* project.write(
            "confect/tables/notes.ts",
            "export default {};\n",
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("must default-export a Table");
          yield* watching.waitFor("must default-export a Table");
          const current7 = watching.output();
          expect(current7).not.toContain(success);
          yield* project.write("confect/tables/notes.ts", Project.table);
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "does not report an optional-only retry as a successful full generation",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* fs.remove(path.join(project.root, "confect/notes.spec.ts"));
          yield* fs.remove(path.join(project.root, "confect/notes.impl.ts"));
          yield* fs.remove(path.join(project.root, "confect/tables"), {
            recursive: true,
          });
          yield* project.write("confect/schema.ts", "export default {};\n");
          yield* project.write(
            "confect/auth.ts",
            "export default { providers: [] };\n",
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("Found a legacy");
          yield* watching.waitFor("Dependencies may have changed");
          yield* watching.waitFor("Found a legacy");
          const current8 = watching.output();
          expect(current8).not.toContain(success);
          yield* Project.remove(path.join(project.root, "confect/schema.ts"));
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each(["immediately", "after watcher startup"] as const)(
      "watches spec dependencies while its implementation is missing (%s)",
      (when) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* fs.remove(path.join(project.root, "confect/notes.impl.ts"));
          yield* project.write("group.ts", "export default {};\n");
          yield* project.write(
            "confect/notes.spec.ts",
            'export { default } from "../group";\n',
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("must default-export a GroupSpec");
          if (when === "after watcher startup") {
            yield* watching.waitFor("must default-export a GroupSpec");
          }
          yield* project.write(
            "group.ts",
            'import { GroupSpec } from "@confect/core";\nexport default GroupSpec.make();\n',
          );
          yield* watching.waitFor("has no sibling impl");
          const current9 = watching.output();
          expect(current9).not.toContain(success);
          yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "reconciles table watches and removes obsolete bindings while an impl is missing",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* fs.remove(path.join(project.root, "confect/notes.impl.ts"));
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("has no sibling impl");
          yield* watching.waitFor("has no sibling impl");
          yield* project.write(
            "labelTable.ts",
            'import { Table } from "@confect/core";\nimport * as Schema from "effect/Schema";\nexport default Table.make(() => Schema.Struct({ name: Schema.String }));\n',
          );
          yield* project.write(
            "confect/tables/labels.ts",
            'export { default } from "../../labelTable";\n',
          );
          yield* watching.waitFor("has no sibling impl");
          const actual4 = yield* fs.exists(
            path.join(project.root, "confect/_generated/tables/labels.ts"),
          );
          expect(actual4).toBe(true);
          watching.clear();
          yield* project.write("labelTable.ts", "export default {};\n");
          yield* watching.waitFor("must default-export a Table");
          const current10 = watching.output();
          expect(current10).not.toContain(success);
          yield* Project.remove(
            path.join(project.root, "confect/tables/labels.ts"),
          );
          yield* watching.waitFor("has no sibling impl");
          yield* project.write("confect/notes.impl.ts", Project.impl);
          yield* watching.waitFor(success);
          const actual5 = yield* fs.exists(
            path.join(project.root, "confect/_generated/tables/labels.ts"),
          );
          expect(actual5).toBe(false);
          const settled = watching.output();
          yield* Effect.sleep("2 seconds");
          const current11 = watching.output();
          expect(current11).toBe(settled);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
