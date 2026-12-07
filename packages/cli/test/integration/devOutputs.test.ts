import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const success = "Generated files are up-to-date";

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "confect dev",
  (it) => {
    it.effect(
      "does not invalidate Convex schema for ordinary source edits or full generation",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const config =
            'import { defineApp } from "convex/server"; export default defineApp();\n';
          yield* project.write("convex/convex.config.ts", config);
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const schema = path.join(project.root, "convex/schema.ts");
          const timestamp = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
          for (const [file, contents] of [
            [
              "confect/notes.impl.ts",
              `${Project.impl}\n// implementation edit\n`,
            ],
            [
              "confect/notes.spec.ts",
              `${Project.spec}\n// specification edit\n`,
            ],
            [
              "confect/tables/notes.ts",
              pipe(
                Project.table,
                String.replace(
                  "text: Schema.String",
                  "text: Schema.String, archived: Schema.Boolean",
                ),
              ),
            ],
            ["convex/convex.config.ts", `${config}\n// configuration edit\n`],
          ] as const) {
            yield* fs.utimes(schema, timestamp, timestamp);
            yield* project.write(file, contents);
            yield* watching.waitFor(success);
            expect(
              Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
            ).toBe(1000);
          }
        }).pipe(Effect.scoped),
      { timeout: process.platform === "win32" ? 60_000 : 30_000 },
    );

    it.effect.each([
      {
        file: "confect/notes.impl.ts",
        broken: Project.emptyImpl,
        repaired: Project.impl,
        error: "does not implement every function",
      },
      {
        file: "confect/tables/notes.ts",
        broken: "export default {};\n",
        repaired: Project.table,
        error: "must default-export a Table",
      },
    ])(
      "invalidates unchanged generated files after recovering $file",
      ({ file, broken, repaired, error }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const before = yield* project.generatedFiles;
          const schema = path.join(project.root, "convex/schema.ts");
          const timestamp = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
          yield* fs.utimes(schema, timestamp, timestamp);
          yield* project.write(file, broken);
          yield* watching.waitFor(error);
          expect(
            Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          ).toBe(1000);
          yield* project.write(file, repaired);
          yield* watching.waitFor(success);
          const actual = yield* project.generatedFiles;
          expect(actual).toEqual(before);
          expect(
            Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          ).toBeGreaterThan(1000);
          yield* fs.utimes(schema, timestamp, timestamp);
          yield* project.write(
            file,
            `${repaired}\n// ordinary edit after recovery\n`,
          );
          yield* watching.waitFor(success);
          expect(
            Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          ).toBe(1000);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "preserves optional outputs that are not owned by Confect",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const outputs = ["auth.config.ts", "http.ts", "crons.ts"];
          const contents = "export default {};\n";
          yield* Effect.forEach(
            outputs,
            (output) => project.write(`convex/${output}`, contents),
            { concurrency: 1 },
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          for (const output of outputs) {
            const contents2 = yield* fs.readFileString(
              path.join(project.root, "convex", output),
            );
            expect(contents2).toBe(contents);
          }
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each([
      {
        source: "auth.ts",
        output: "auth.config.ts",
        contents: "export default { providers: [] };",
      },
      {
        source: "http.ts",
        output: "http.ts",
        contents:
          'import { httpRouter } from "convex/server"; export default httpRouter();',
      },
      {
        source: "crons.ts",
        output: "crons.ts",
        contents:
          'import { cronJobs } from "convex/server"; export default cronJobs();',
      },
    ])(
      "retries removal of $output after impl validation recovers",
      ({ source, output, contents }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write(`confect/${source}`, contents);
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const generated = path.join(project.root, "convex", output);
          const before = yield* fs.exists(generated);
          expect(before).toBe(true);
          yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
          yield* watching.waitFor("does not implement every function");
          yield* Project.remove(path.join(project.root, "confect", source));
          yield* watching.waitFor("does not implement every function");
          yield* project.write("confect/notes.impl.ts", Project.impl);
          yield* watching.waitFor(success);
          const after = yield* fs.exists(generated);
          expect(after).toBe(false);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "regenerates the server builders and every registry when root dependencies appear and disappear",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write("confect/other.spec.ts", Project.spec);
          yield* project.write(
            "confect/other.impl.ts",
            Project.implFor("other"),
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const withoutRootDependencies = yield* project.generatedFiles;
          const server = path.join("confect/_generated", "server.ts");
          const registries = [
            path.join("confect/_generated", "registeredFunctions", "notes.ts"),
            path.join("confect/_generated", "registeredFunctions", "other.ts"),
          ];
          const bound = [server, ...registries];
          for (const file of bound) {
            expect(withoutRootDependencies[file]).not.toContain(
              "rootDependencies",
            );
          }

          yield* project.write(
            "confect/dependencies.ts",
            Project.rootDependencies,
          );
          yield* watching.waitFor(success);
          const withRootDependencies = yield* project.generatedFiles;
          const changed = Array.filter(
            Record.keys(withRootDependencies),
            (file) =>
              withRootDependencies[file] !== withoutRootDependencies[file],
          );
          expect(Array.sort(changed, String.Order)).toEqual(
            Array.sort(bound, String.Order),
          );
          expect(withRootDependencies[server]).toContain(
            'import type rootDependencies from "../dependencies";',
          );
          for (const registry of registries) {
            expect(withRootDependencies[registry]).toContain(
              'import rootDependencies from "../../dependencies";',
            );
            expect(withRootDependencies[registry]).toContain(
              "groupLayer, { all: rootDependencies });",
            );
          }
          const convexFile = yield* fs.exists(
            path.join(project.root, "convex/dependencies.ts"),
          );
          expect(convexFile).toBe(false);

          const timestamp = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
          yield* Effect.forEach(
            bound,
            (file) =>
              fs.utimes(path.join(project.root, file), timestamp, timestamp),
            { concurrency: 1 },
          );
          yield* project.write(
            "confect/dependencies.ts",
            pipe(
              Project.rootDependencies,
              String.replace('"hello"', '"goodbye"'),
            ),
          );
          yield* watching.waitFor(success);
          for (const file of bound) {
            const modified = (yield* fs.stat(path.join(project.root, file)))
              .mtime;
            expect(Option.getOrThrow(modified).getTime()).toBe(1000);
          }
          const afterEdit = yield* project.generatedFiles;
          expect(afterEdit).toEqual(withRootDependencies);

          yield* Project.remove(
            path.join(project.root, "confect/dependencies.ts"),
          );
          yield* watching.waitFor(success);
          const restored = yield* project.generatedFiles;
          expect(restored).toEqual(withoutRootDependencies);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "regenerates the server builders and the registries of that type when root dependencies for one function type appear and disappear",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const withoutRootDependencies = yield* project.generatedFiles;
          const server = path.join("confect/_generated", "server.ts");
          const registry = path.join(
            "confect/_generated",
            "registeredFunctions",
            "notes.ts",
          );
          const changedFrom = (
            before: typeof withoutRootDependencies,
            after: typeof withoutRootDependencies,
          ) =>
            Array.sort(
              Array.filter(
                Record.keys(after),
                (file) => after[file] !== before[file],
              ),
              String.Order,
            );

          watching.clear();
          yield* project.write(
            "confect/dependencies.query.ts",
            Project.queryDependencies,
          );
          yield* watching.waitFor(success);
          const withQuery = yield* project.generatedFiles;
          expect(changedFrom(withoutRootDependencies, withQuery)).toEqual(
            Array.sort([server, registry], String.Order),
          );
          expect(withQuery[server]).toContain(
            "FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; }>();",
          );
          expect(withQuery[registry]).toContain(
            'import queryDependencies from "../../dependencies.query";',
          );
          expect(withQuery[registry]).toContain(
            "groupLayer, { query: queryDependencies });",
          );

          watching.clear();
          yield* project.write(
            "confect/dependencies.nodeAction.ts",
            Project.nodeActionDependencies,
          );
          yield* watching.waitFor(success);
          const withNodeAction = yield* project.generatedFiles;
          expect(changedFrom(withQuery, withNodeAction)).toEqual([server]);
          expect(withNodeAction[server]).toContain(
            'import type nodeActionDependencies from "../dependencies.nodeAction";',
          );
          expect(withNodeAction[registry]).not.toContain("nodeAction");
          for (const file of [
            "dependencies.query.ts",
            "dependencies.nodeAction.ts",
          ]) {
            const convexFile = yield* fs.exists(
              path.join(project.root, "convex", file),
            );
            expect(convexFile).toBe(false);
          }

          watching.clear();
          yield* Project.remove(
            path.join(project.root, "confect/dependencies.nodeAction.ts"),
          );
          yield* watching.waitFor(success);
          const withoutNodeAction = yield* project.generatedFiles;
          expect(withoutNodeAction).toEqual(withQuery);

          watching.clear();
          yield* Project.remove(
            path.join(project.root, "confect/dependencies.query.ts"),
          );
          yield* watching.waitFor(success);
          const restored = yield* project.generatedFiles;
          expect(restored).toEqual(withoutRootDependencies);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "removes optional output and the last group when their entry points disappear",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          yield* project.write(
            "confect/auth.ts",
            "export default { providers: [] };\n",
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor(success);
          const actual4 = yield* fs.exists(
            path.join(project.root, "convex/auth.config.ts"),
          );
          expect(actual4).toBe(true);
          yield* Project.remove(path.join(project.root, "confect/auth.ts"));
          yield* watching.waitFor(success);
          const actual5 = yield* fs.exists(
            path.join(project.root, "convex/auth.config.ts"),
          );
          expect(actual5).toBe(false);
          yield* Project.remove(
            path.join(project.root, "confect/notes.impl.ts"),
          );
          yield* Project.remove(
            path.join(project.root, "confect/notes.spec.ts"),
          );
          yield* Project.remove(path.join(project.root, "confect/tables"), {
            recursive: true,
          });
          yield* watching.waitFor(success);
          const actual6 = yield* fs.exists(
            path.join(project.root, "convex/notes.ts"),
          );
          expect(actual6).toBe(false);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
