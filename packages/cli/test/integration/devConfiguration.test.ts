import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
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
      "generates once when startup bindings reveal additional library dependencies",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const spec = pipe(
            Project.spec,
            String.replace(
              'import { FunctionSpec, GroupSpec } from "@confect/core";',
              'import * as FunctionSpec from "@confect/core/FunctionSpec"; import * as GroupSpec from "@confect/core/GroupSpec";',
            ),
          );
          yield* project.write(
            "confect/tables/notes.ts",
            pipe(
              Project.table,
              String.replace(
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
              String.replace(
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
              pipe(startup, String.match(/^FULL_GENERATION$/gm)),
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
          expect(String.split(watching.output(), success)).toHaveLength(2);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
