import { Assert, Test, TestServices } from "effect/testing";
import { codegenHandler } from "@confect/cli/confect/codegen";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const success = "Generated files are up-to-date";

const validationGate = `
import { existsSync, watch, unlinkSync } from "node:fs";
const block = new URL("../block", import.meta.url);
if (existsSync(block)) {
  await new Promise<void>((resolve) => {
    const watcher = watch(new URL("../", import.meta.url), (_event, file) => {
      if (file === "release") { watcher.close(); resolve(); }
    });
    console.log("VALIDATION_BLOCKED");
  });
  unlinkSync(block);
}
`;

export default Test.root("devIncremental")(function* () {
  yield* Test.suite({
    label: "confect dev",
    shared: Project.layer,
    layer: TestServices.live,
    concurrency: 5,
  })(function* () {
    yield* Test.test({
      label:
        "stabilizes a newly discovered external helper without another edit",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* Project.make;
      const watching = yield* InProcessDev.start(project);
      yield* watching.waitFor(success);
      watching.clear();
      yield* fs.makeDirectory(path.join(project.root, "helpers/nested"), {
        recursive: true,
      });
      yield* project.write(
        "helpers/nested/value.ts",
        'export const value = "discovered";',
      );
      yield* project.write(
        "confect/notes.impl.ts",
        `${Project.impl}\nimport { value } from "../helpers/nested/value";\nimport { mark } from "../probe";\nmark("DISCOVERY:" + value);\n`,
      );
      yield* watching.waitFor("DISCOVERY:discovered");
      yield* watching.waitFor(success);
      const current = watching.output();
      Assert.notIncludes(current, "Performing initial sync");
      const incremental = yield* project.generatedFiles;
      yield* project.provide(codegenHandler);
      const actual2 = yield* project.generatedFiles;
      Assert.equals(actual2, incremental);
    });

    yield* Test.test({
      label: "keeps atomic spec replacements incremental",
      timeout: 30_000,
    })(function* () {
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* project.write(
        "convex/convex.config.ts",
        'import { mark } from "../probe"; import { defineApp } from "convex/server"; mark("FULL_GENERATION"); export default defineApp();\n',
      );
      const watching = yield* InProcessDev.start(project);
      yield* watching.waitFor(success);
      const generated = yield* project.generatedFiles;
      for (const revision of [1, 2]) {
        watching.clear();
        const marker = `SPEC_REPLACED:${revision}`;
        yield* project.write(
          "confect/notes.spec.ts.tmp",
          `${Project.spec}\nimport { mark } from "../probe";\nmark("${marker}");\n`,
        );
        yield* Project.rename(
          path.join(project.root, "confect/notes.spec.ts.tmp"),
          path.join(project.root, "confect/notes.spec.ts"),
        );
        yield* watching.waitFor(marker);
        yield* watching.waitFor(success);
        const current2 = watching.output();
        Assert.notIncludes(current2, "FULL_GENERATION");
        const actual3 = yield* project.generatedFiles;
        Assert.equals(actual3, generated);
      }
    });

    yield* Test.test({
      label:
        "updates only dependency-affected declarations and preserves full-generation output",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      yield* project.write(
        "confect/notes.spec.ts",
        `${Project.spec}\nimport { mark } from "../probe";\nmark("SPEC:notes");\n`,
      );
      yield* project.write(
        "confect/notes.impl.ts",
        `${pipe(Project.impl, String.replace('"list"', "Object.keys(notesSpec.functions)[0]"))}\nimport { mark } from "../probe";\nmark("IMPL:notes");\n`,
      );
      yield* project.write(
        "confect/other.spec.ts",
        `${Project.spec}\nimport { mark } from "../probe";\nmark("SPEC:other");\n`,
      );
      yield* project.write(
        "confect/other.impl.ts",
        `${Project.implFor("other")}\nimport { mark } from "../probe";\nmark("IMPL:other");\n`,
      );
      const watching = yield* InProcessDev.start(project);
      yield* watching.waitFor(success);
      watching.clear();
      yield* project.write(
        "confect/notes.spec.ts",
        `${pipe(Project.spec, String.replace('name: "list"', 'name: "latest"'))}\nimport { mark } from "../probe";\nmark("SPEC:notes");\n`,
      );
      yield* watching.waitFor("IMPL:notes");
      yield* watching.waitFor(success);
      const updated = watching.output();
      Assert.strictEquals(
        Option.getOrThrow(pipe(updated, String.match(/SPEC:notes/g))).length,
        1,
      );
      Assert.notIncludes(updated, "SPEC:other");
      Assert.notIncludes(updated, "IMPL:other");
      const incremental = yield* project.generatedFiles;
      watching.clear();
      yield* project.write(
        "confect/tables/notes.ts",
        pipe(
          Project.table,
          String.replace(
            "text: Schema.String",
            "text: Schema.String, archived: Schema.Boolean",
          ),
        ),
      );
      yield* watching.waitFor("IMPL:other");
      yield* watching.waitFor(success);
      const tableUpdate = watching.output();
      Assert.includes(tableUpdate, "IMPL:notes");
      Assert.includes(tableUpdate, "IMPL:other");
      const actual6 = yield* project.generatedFiles;
      Assert.equals(actual6, incremental);
      yield* project.provide(codegenHandler);
      const actual5 = yield* project.generatedFiles;
      Assert.equals(actual5, incremental);
    });

    yield* Test.test({
      label:
        "reconciles a declaration edit received during validation before reporting readiness",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* project.write(
        "confect/notes.impl.ts",
        Project.impl + validationGate,
      );
      const watching = yield* project.start("dev");
      yield* watching.waitFor(success);
      yield* project.write("block", "");
      yield* project.write(
        "confect/notes.spec.ts",
        `${Project.spec}\n// first declaration edit\n`,
      );
      yield* watching.waitFor("VALIDATION_BLOCKED");
      yield* project.write(
        "confect/notes.spec.ts",
        pipe(Project.spec, String.replace('name: "list"', 'name: "latest"')),
      );
      yield* project.write(
        "confect/notes.impl.ts",
        pipe(Project.impl, String.replace('"list"', '"latest"')) +
          validationGate,
      );
      yield* project.write("release", "");
      yield* watching.waitFor(success);
      const output = yield* fs.readFileString(
        path.join(project.root, "convex", "notes.ts"),
      );
      Assert.includes(output, "export const latest");
      Assert.notIncludes(output, "export const list");
      const incremental = yield* project.generatedFiles;
      yield* project.provide(codegenHandler);
      const actual8 = yield* project.generatedFiles;
      Assert.equals(actual8, incremental);
    });

    yield* Test.test({
      label: "preserves an edit received while another impl is being validated",
      timeout: 30_000,
    })(function* () {
      const project = yield* Project.make;
      const gatedImpl = Project.impl + validationGate;
      const otherImpl = `${Project.implFor("other")}\nconsole.log("SECOND:1");\n`;
      yield* project.write("confect/notes.impl.ts", gatedImpl);
      yield* project.write("confect/other.spec.ts", Project.spec);
      yield* project.write("confect/other.impl.ts", otherImpl);
      yield* project.write("confect/tables/notes.ts", "export default {};\n");
      const watching = yield* project.start("dev");
      yield* watching.waitFor("must default-export a Table");
      yield* watching.waitFor("must default-export a Table");
      yield* project.write("confect/tables/notes.ts", Project.table);
      yield* watching.waitFor(success);
      yield* project.write("block", "");
      yield* project.write(
        "confect/notes.impl.ts",
        `${gatedImpl}\n// first edit\n`,
      );
      yield* watching.waitFor("VALIDATION_BLOCKED");
      yield* project.write(
        "confect/other.impl.ts",
        pipe(otherImpl, String.replace("SECOND:1", "SECOND:2")),
      );
      yield* project.write("release", "");
      yield* watching.waitFor("SECOND:2");
      yield* watching.waitFor(success);
    });

    yield* Test.test({
      label:
        "revalidates shared dependency importers and recovers after dependency deletion",
      timeout: 45_000,
    })(function* () {
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* project.write("shared.ts", "export const version = 1;\n");
      for (const name of ["notes", "other", "unrelated"]) {
        yield* project.write(`confect/${name}.spec.ts`, Project.spec);
        yield* project.write(
          `confect/${name}.impl.ts`,
          Array.join(
            [
              name === "unrelated"
                ? "const version = 0;"
                : 'import { version } from "../shared";',
              Project.implFor(name),
              'import { mark } from "../probe";',
              `mark("EVALUATED:${name}:" + version);`,
            ],
            "\n",
          ),
        );
      }
      yield* project.write("confect/tables/notes.ts", "export default {};\n");
      const watching = yield* InProcessDev.start(project);
      yield* watching.waitFor("must default-export a Table");
      yield* watching.waitFor("must default-export a Table");
      yield* project.write("confect/tables/notes.ts", Project.table);
      yield* watching.waitFor(success);
      const initial = watching.output();
      yield* project.write("shared.ts", "export const version = 2;\n");
      yield* watching.waitFor("Dependencies may have changed");
      yield* watching.waitFor(success);
      const current3 = watching.output();
      const reload = pipe(current3, String.slice(initial.length));
      Assert.includes(reload, "EVALUATED:notes:2");
      Assert.includes(reload, "EVALUATED:other:2");
      Assert.notIncludes(reload, "EVALUATED:unrelated");
      yield* Project.remove(path.join(project.root, "shared.ts"));
      yield* watching.waitFor('Could not resolve "../shared"');
      yield* project.write("shared.ts", "export const version = 3;\n");
      yield* watching.waitFor("EVALUATED:notes:3");
      yield* watching.waitFor(success);
    });

    for (const unrelatedGroups of [1, 8]) {
      yield* Test.test({
        label: `does not reevaluate ${unrelatedGroups} unrelated impls after an impl-only edit`,
        timeout: 30_000,
      })(function* () {
        const project = yield* Project.make;
        const changedMarker = "ISSUE_771_CHANGED_IMPL";
        const unrelatedMarker = "ISSUE_771_UNRELATED_IMPL";
        const observedImpl = `${Project.impl}\nimport { mark } from "../probe";\nmark("${changedMarker}");\n`;
        yield* project.write("confect/notes.impl.ts", observedImpl);
        yield* Effect.forEach(
          globalThis.Array.from(
            { length: unrelatedGroups },
            (_, i) => `other${i}`,
          ),
          (name) =>
            Effect.all(
              [
                project.write(`confect/${name}.spec.ts`, Project.spec),
                project.write(
                  `confect/${name}.impl.ts`,
                  `${Project.implFor(name)}\nimport { mark } from "../probe";\nmark("${unrelatedMarker}");\n`,
                ),
              ],
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        );
        yield* project.write("confect/tables/notes.ts", "export default {};\n");
        const watching = yield* InProcessDev.start(project);
        yield* watching.waitFor("must default-export a Table");
        yield* watching.waitFor("must default-export a Table");
        yield* project.write("confect/tables/notes.ts", Project.table);
        yield* watching.waitFor(success);
        const initial = watching.output();
        Assert.strictEquals(
          String.split(initial, unrelatedMarker).length,
          unrelatedGroups + 1,
        );
        yield* project.write(
          "confect/notes.impl.ts",
          `${observedImpl}\n// impl-only edit\n`,
        );
        yield* watching.waitFor("Dependencies may have changed");
        yield* watching.waitFor(success);
        const current4 = watching.output();
        const reload = pipe(current4, String.slice(initial.length));
        Assert.includes(reload, changedMarker);
        Assert.strictEquals(String.split(reload, unrelatedMarker).length, 1);
      });
    }
  });
});
