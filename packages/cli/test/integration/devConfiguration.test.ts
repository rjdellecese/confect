import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { assert, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Bundler from "../../src/Bundler";
import * as Project from "./Project";

const success = "Generated files are up-to-date";

const component = "packages/notes/lib/backend";
const componentSource = "packages/notes/lib/confect";
const componentConfig = (
  name: string,
) => `import { defineComponent } from "convex/server";
import child from "./child/convex.config.js";
const component = defineComponent("${name}");
component.use(child, { name: "journal" });
export default component;
`;

const componentProject = Effect.gen(function* () {
  const project = yield* Project.make;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(path.join(project.root, component, "child"), {
    recursive: true,
  });
  yield* fs.makeDirectory(path.join(project.root, componentSource, "tables"), {
    recursive: true,
  });
  yield* project.write("packages/notes/package.json", '{"type":"module"}');
  yield* project.write(
    "packages/notes/convex.json",
    '{"functions":"lib/backend"}',
  );
  yield* project.write(
    `${component}/convex.config.ts`,
    componentConfig("notes"),
  );
  yield* project.write(
    `${component}/child/convex.config.ts`,
    'import { defineComponent } from "convex/server"; export default defineComponent("audit");',
  );
  yield* project.write(
    `${component}/child/native.ts`,
    "export const untouched = true;",
  );
  yield* project.write(
    `${component}/native.ts`,
    "export const untouched = true;",
  );
  yield* project.write(`${componentSource}/tables/notes.ts`, Project.table);
  yield* project.write(
    `${componentSource}/http.ts`,
    'import { httpRouter } from "convex/server"; export default httpRouter();',
  );
  yield* project.write(`${componentSource}/notes.spec.ts`, Project.spec);
  yield* project.write(
    `${componentSource}/notes.impl.ts`,
    `import { FunctionImpl, GroupImpl } from "./_generated/server.js";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import spec from "./notes.spec.js";
const list = FunctionImpl.make(spec, "list", () => Effect.succeed([]));
export default GroupImpl.make(spec).pipe(Layer.provide(list), GroupImpl.finalize);`,
  );
  yield* project.write(
    "convex/convex.config.ts",
    `import { defineApp } from "convex/server";
import notes from "../${component}/convex.config.js";
const app = defineApp();
app.use(notes, { name: "left" });
app.use(notes, { name: "right" });
export default app;`,
  );
  const read = (file: string) =>
    fs.readFileString(path.join(project.root, file));
  const generated = (file: string) =>
    read(`${componentSource}/_generated/${file}.ts`);
  return { ...project, read, generated };
});

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "confect dev startup",
  (it) => {
    it.effect(
      "keeps deployment validators and unrelated implementations out of component bundles",
      () =>
        Effect.gen(function* () {
          const project = yield* componentProject;
          const path = yield* Path.Path;
          yield* project.write(
            `${componentSource}/other.spec.ts`,
            Project.spec,
          );
          yield* project.write(
            `${componentSource}/other.impl.ts`,
            Project.implFor("other"),
          );
          yield* project.write(
            `${componentSource}/tables/notes.ts`,
            `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
export const reads = { fields: 0 };
export default Table.make(() => {
  reads.fields++;
  return Schema.Struct({ text: Schema.String });
});
`,
          );
          const codegen = yield* project.start("codegen", project.root, [
            "--component-dir",
            component,
          ]);
          yield* codegen.closed;
          const exit = yield* codegen.handle.exitCode;
          assert.strictEqual(exit, 0, codegen.output());
          const source = path.join(project.root, componentSource);
          for (const entry of [
            "./_generated/contract",
            "./_generated/refs",
            "../backend/notes",
          ]) {
            yield* project.write(
              `${componentSource}/probe.ts`,
              `import * as entry from "${entry}";
export { reads } from "./tables/notes";
export { entry };
`,
            );
            const bundle = yield* Bundler.bundle(path.join(source, "probe.ts"));
            assert(Predicate.isObject(bundle.module));
            expect(bundle.module.reads).toEqual({ fields: 0 });
            const inputs = Record.keys(bundle.metafile.inputs);
            for (const excluded of [
              "other.impl.ts",
              "_generated/schema.ts",
              "_generated/convexSchema.ts",
            ]) {
              expect(inputs).not.toContain(path.join(source, excluded));
            }
            if (entry === "../backend/notes") {
              expect(inputs).toContain(path.join(source, "notes.impl.ts"));
              expect(inputs).not.toContain(path.join(source, "other.spec.ts"));
            } else {
              expect(inputs).not.toContain(path.join(source, "notes.impl.ts"));
            }
          }
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "bootstraps a component from its package or functions directory without touching the host",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* componentProject;
          for (const target of ["packages/notes", component]) {
            const codegen = yield* project.start("codegen", project.root, [
              "--component-dir",
              target,
            ]);
            yield* codegen.closed;
            const exit = yield* codegen.handle.exitCode;
            assert.strictEqual(exit, 0, codegen.output());
            const host = yield* fs.exists(
              path.join(project.root, "confect/_generated"),
            );
            expect(host).toBe(false);
            const entry = yield* project.read(`${component}/notes.ts`);
            const http = yield* project.read(`${component}/http.ts`);
            expect(http).toContain(
              "export default HttpRouter.forComponent(http);",
            );
            expect(entry).toContain(
              'from "../confect/_generated/registeredFunctions/notes.js"',
            );
            const registry = yield* project.generated(
              "registeredFunctions/notes",
            );
            expect(registry).toContain(
              'buildForComponent<typeof import("../../notes.spec.js")["default"]>("definition:notes", tableNames, groupLayer)',
            );
            const contract = yield* project.generated("contract");
            expect(contract).toContain('Component.contract("notes", spec)');
            expect(contract).not.toContain(".impl");
            const components = yield* project.generated("components");
            expect(components).toContain(
              'ComponentApi<"journal">, "definition:notes", "journal">',
            );
            const services = yield* project.generated("services");
            expect(services).not.toContain("Auth");
            expect(services).toContain('Storage_.scoped<"definition:notes">()');
            const id = yield* project.generated("id");
            expect(id).toContain(
              'GenericId.GenericId(tableName, "definition:notes")',
            );
            const refs = yield* project.generated("refs");
            expect(refs).toContain("Refs.component(spec)");
            for (const file of ["native.ts", "child/native.ts"]) {
              const contents = yield* project.read(`${component}/${file}`);
              expect(contents).toBe("export const untouched = true;");
            }
          }
          const host = yield* project.start("codegen");
          yield* host.closed;
          const code = yield* host.handle.exitCode;
          assert.strictEqual(code, 0, host.output());
          const registry = yield* project.read(
            "confect/_generated/components.ts",
          );
          expect(registry).toContain('ComponentApi<"left">, "app", "left">');
          expect(registry).toContain('ComponentApi<"right">, "app", "right">');
          expect(registry).not.toContain("journal");
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "watches the selected component and regenerates scoped bindings on definition edits",
      () =>
        Effect.gen(function* () {
          const project = yield* componentProject;
          const watching = yield* project.start("dev", project.root, [
            "--component-dir",
            component,
          ]);
          yield* watching.waitFor(success);
          yield* project.write(
            `${component}/convex.config.ts`,
            componentConfig("renamed"),
          );
          yield* watching.waitFor("contract.ts");
          yield* watching.waitFor(success);
          const table = yield* project.generated("tables/notes");
          expect(table).toContain('notesTable("notes", "definition:renamed")');
          const registry = yield* project.generated(
            "registeredFunctions/notes",
          );
          expect(registry).toContain('"definition:renamed"');
          const before = yield* project.read(`${component}/notes.ts`);
          expect(before).not.toContain("experimental_reuseContext");
          yield* project.write(
            `${componentSource}/notes.spec.ts`,
            String.replace(
              Project.spec,
              "GroupSpec.make()",
              "GroupSpec.make({ experimental_reuseContext: true })",
            ) + '\nconsole.log("edited spec");',
          );
          yield* watching.waitFor("edited spec");
          yield* watching.waitFor(success);
          const updated = yield* project.generated("registeredFunctions/notes");
          expect(updated).toBe(registry);
          const after = yield* project.read(`${component}/notes.ts`);
          expect(after).toContain(
            "export const experimental_reuseContext = true;",
          );
        }).pipe(Effect.scoped),
      { timeout: 45_000 },
    );

    it.effect(
      "refuses an app target and preserves colliding user modules",
      () =>
        Effect.gen(function* () {
          const project = yield* componentProject;
          const invalid = yield* project.start("codegen", project.root, [
            "--component-dir",
            "convex",
          ]);
          yield* invalid.closed;
          const exit = yield* invalid.handle.exitCode;
          expect(exit).not.toBe(0);
          expect(invalid.output()).toContain("defineComponent");
          const userFile = `${component}/notes.ts`;
          yield* project.write(userFile, "export const mine = true;");
          const collision = yield* project.start("codegen", project.root, [
            "--component-dir",
            component,
          ]);
          yield* collision.closed;
          const code = yield* collision.handle.exitCode;
          expect(code).not.toBe(0);
          expect(collision.output()).toContain("Refusing to overwrite");
          const contents = yield* project.read(userFile);
          expect(contents).toBe("export const mine = true;");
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
