import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { assert, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Project from "./Project";

const success = "Generated files are up-to-date";

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "confect dev startup",
  (it) => {
    it.effect(
      "preserves component targets across edits and rejects application authentication",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* project.write(
            "package.json",
            '{"type":"module","name":"counter"}',
          );
          yield* project.write(
            "convex/convex.config.ts",
            'import { defineComponent } from "convex/server"; export default defineComponent("counter");',
          );
          const watching = yield* project.start("dev", [
            "--component-dir",
            "convex",
          ]);
          yield* watching.waitFor(success);
          const id = yield* fs.readFileString(
            path.join(project.root, "confect/_generated/id.ts"),
          );
          expect(id).toContain('IdScope.component("counter:convex")');
          yield* project.write(
            "confect/auth.ts",
            "export default { providers: [] };",
          );
          yield* watching.waitFor(
            "Components cannot configure application authentication",
          );
          const hasAuth = yield* fs.exists(
            path.join(project.root, "convex/auth.config.ts"),
          );
          expect(hasAuth).toBe(false);
          yield* fs.remove(path.join(project.root, "confect/auth.ts"));
          yield* watching.waitFor(success);
          yield* project.write("confect/notes.spec.ts", `${Project.spec}\n`);
          yield* watching.waitFor(success);
          const services = yield* fs.readFileString(
            path.join(project.root, "confect/_generated/services.ts"),
          );
          expect(services).toContain(
            "Storage_.Storage.forScope<typeof scope>()",
          );
          const registry = yield* fs.readFileString(
            path.join(
              project.root,
              "confect/_generated/registeredFunctions/notes.ts",
            ),
          );
          expect(registry).toContain(">(tableNames, groupLayer, target);");
          yield* fs.remove(path.join(project.root, "convex/convex.config.ts"));
          yield* project.write("confect/tables/other.ts", Project.table);
          yield* watching.waitFor("component definition is required");
          yield* project.write(
            "convex/convex.config.ts",
            'import { defineComponent } from "convex/server"; export default defineComponent("counter");',
          );
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "generates once when startup bindings reveal additional library dependencies",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const spec = pipe(
            Project.spec,
            Str.replace(
              'import { FunctionSpec, GroupSpec } from "@confect/core";',
              'import * as FunctionSpec from "@confect/core/FunctionSpec"; import * as GroupSpec from "@confect/core/GroupSpec";',
            ),
          );
          yield* project.write(
            "confect/tables/notes.ts",
            pipe(
              Project.table,
              Str.replace(
                'import { Table } from "@confect/core";',
                'import * as Table from "@confect/core/Table";',
              ),
            ),
          );
          yield* project.write("confect/notes.spec.ts", spec);
          yield* project.write(
            "confect/notes.impl.ts",
            pipe(
              Project.impl,
              Str.replace(
                'import { FunctionImpl, GroupImpl } from "./_generated/server";',
                'import * as FunctionImpl from "@confect/server/FunctionImpl"; import * as GroupImpl from "@confect/server/GroupImpl";',
              ),
            ),
          );
          yield* project.write(
            "convex/convex.config.ts",
            'import { defineApp } from "convex/server"; console.log("FULL_GENERATION"); export default defineApp();\n',
          );
          const watching = yield* project.start("dev");
          yield* watching.waitFor(success);
          const startup = watching.output();
          assert.lengthOf(
            Option.getOrElse(
              pipe(startup, Str.match(/^FULL_GENERATION$/gm)),
              () => [],
            ),
            1,
            startup,
          );
          const generated = yield* project.generatedFiles;
          watching.clear();
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          yield* fs.writeFileString(
            path.join(project.root, "confect/notes.spec.ts"),
            '\nconsole.log("DECLARATION_EDITED");\n',
            { flag: "a" },
          );
          yield* watching.waitFor("DECLARATION_EDITED");
          yield* watching.waitFor(success);
          const current = watching.output();
          expect(current).not.toContain("FULL_GENERATION");
          const actual = yield* project.generatedFiles;
          expect(actual).toEqual(generated);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each(["clean", "generated"])(
      "boots the built CLI from a %s consumer without a watcher loop",
      (initial) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          if (initial === "generated") {
            const codegen = yield* project.start("codegen");
            yield* codegen.waitFor(success);
            const exitCode = yield* codegen.handle.exitCode;
            expect(exitCode).toBe(0);
          } else {
            const bindings = yield* fs.exists(
              path.join(project.root, "confect/_generated"),
            );
            expect(bindings).toBe(false);
          }
          const watching = yield* project.start("dev");
          yield* watching.waitFor(success);
          const generated = yield* fs.exists(
            path.join(project.root, "convex/notes.ts"),
          );
          expect(generated).toBe(true);
          yield* Effect.sleep("2 seconds");
          expect(Str.split(watching.output(), success)).toHaveLength(2);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
