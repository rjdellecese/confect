import { Assert, Test, TestServices } from "effect/testing";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const success = "Generated files are up-to-date";

export default Test.root("devOutputs")(function* () {
  yield* Test.suite({
    label: "confect dev",
    shared: Project.layer,
    layer: TestServices.live,
    concurrency: 5,
  })(function* () {
    yield* Test.test({
      label:
        "does not invalidate Convex schema for ordinary source edits or full generation",
      timeout: process.platform === "win32" ? 60_000 : 30_000,
    })(function* () {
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
        ["confect/notes.impl.ts", `${Project.impl}\n// implementation edit\n`],
        ["confect/notes.spec.ts", `${Project.spec}\n// specification edit\n`],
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
        Assert.strictEquals(
          Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          1000,
        );
      }
    });

    for (const { file, broken, repaired, error } of [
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
    ]) {
      yield* Test.test({
        label: `invalidates unchanged generated files after recovering ${file}`,
        timeout: 30_000,
      })(function* () {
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
        Assert.strictEquals(
          Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          1000,
        );
        yield* project.write(file, repaired);
        yield* watching.waitFor(success);
        const actual = yield* project.generatedFiles;
        Assert.equals(actual, before);
        Assert.greaterThan(
          Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          1000,
        );
        yield* fs.utimes(schema, timestamp, timestamp);
        yield* project.write(
          file,
          `${repaired}\n// ordinary edit after recovery\n`,
        );
        yield* watching.waitFor(success);
        Assert.strictEquals(
          Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          1000,
        );
      });
    }

    yield* Test.test({
      label: "preserves optional outputs that are not owned by Confect",
      timeout: 30_000,
    })(function* () {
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
        Assert.strictEquals(contents2, contents);
      }
    });

    for (const { source, output, contents } of [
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
    ]) {
      yield* Test.test({
        label: `retries removal of ${output} after impl validation recovers`,
        timeout: 30_000,
      })(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* Project.make;
        yield* project.write(`confect/${source}`, contents);
        const watching = yield* InProcessDev.start(project);
        yield* watching.waitFor(success);
        const generated = path.join(project.root, "convex", output);
        const before = yield* fs.exists(generated);
        Assert.strictEquals(before, true);
        yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
        yield* watching.waitFor("does not implement every function");
        yield* Project.remove(path.join(project.root, "confect", source));
        yield* watching.waitFor("does not implement every function");
        yield* project.write("confect/notes.impl.ts", Project.impl);
        yield* watching.waitFor(success);
        const after = yield* fs.exists(generated);
        Assert.strictEquals(after, false);
      });
    }

    yield* Test.test({
      label:
        "regenerates the server builders and every registry when root dependencies appear and disappear",
      timeout: 30_000,
    })(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* Project.make;
      yield* project.write("confect/other.spec.ts", Project.spec);
      yield* project.write("confect/other.impl.ts", Project.implFor("other"));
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
        Assert.notIncludes(withoutRootDependencies[file], "rootDependencies");
      }

      yield* project.write("confect/dependencies.ts", Project.rootDependencies);
      yield* watching.waitFor(success);
      const withRootDependencies = yield* project.generatedFiles;
      const changed = Array.filter(
        Record.keys(withRootDependencies),
        (file) => withRootDependencies[file] !== withoutRootDependencies[file],
      );
      Assert.equals(
        Array.sort(changed, String.Order),
        Array.sort(bound, String.Order),
      );
      Assert.includes(
        withRootDependencies[server],
        'import type rootDependencies from "../dependencies";',
      );
      for (const registry of registries) {
        Assert.includes(
          withRootDependencies[registry],
          'import rootDependencies from "../../dependencies";',
        );
        Assert.includes(
          withRootDependencies[registry],
          "groupLayer, { all: rootDependencies });",
        );
      }
      const convexFile = yield* fs.exists(
        path.join(project.root, "convex/dependencies.ts"),
      );
      Assert.strictEquals(convexFile, false);

      const timestamp = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
      yield* Effect.forEach(
        bound,
        (file) =>
          fs.utimes(path.join(project.root, file), timestamp, timestamp),
        { concurrency: 1 },
      );
      yield* project.write(
        "confect/dependencies.ts",
        pipe(Project.rootDependencies, String.replace('"hello"', '"goodbye"')),
      );
      yield* watching.waitFor(success);
      for (const file of bound) {
        const modified = (yield* fs.stat(path.join(project.root, file))).mtime;
        Assert.strictEquals(Option.getOrThrow(modified).getTime(), 1000);
      }
      const afterEdit = yield* project.generatedFiles;
      Assert.equals(afterEdit, withRootDependencies);

      yield* Project.remove(path.join(project.root, "confect/dependencies.ts"));
      yield* watching.waitFor(success);
      const restored = yield* project.generatedFiles;
      Assert.equals(restored, withoutRootDependencies);
    });

    yield* Test.test({
      label:
        "regenerates the server builders and the registries of that type when root dependencies for one function type appear and disappear",
      timeout: 30_000,
    })(function* () {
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
      Assert.equals(
        changedFrom(withoutRootDependencies, withQuery),
        Array.sort([server, registry], String.Order),
      );
      Assert.includes(
        withQuery[server],
        "FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; }>();",
      );
      Assert.includes(
        withQuery[registry],
        'import queryDependencies from "../../dependencies.query";',
      );
      Assert.includes(
        withQuery[registry],
        "groupLayer, { query: queryDependencies });",
      );

      watching.clear();
      yield* project.write(
        "confect/dependencies.nodeAction.ts",
        Project.nodeActionDependencies,
      );
      yield* watching.waitFor(success);
      const withNodeAction = yield* project.generatedFiles;
      Assert.equals(changedFrom(withQuery, withNodeAction), [server]);
      Assert.includes(
        withNodeAction[server],
        'import type nodeActionDependencies from "../dependencies.nodeAction";',
      );
      Assert.notIncludes(withNodeAction[registry], "nodeAction");
      for (const file of [
        "dependencies.query.ts",
        "dependencies.nodeAction.ts",
      ]) {
        const convexFile = yield* fs.exists(
          path.join(project.root, "convex", file),
        );
        Assert.strictEquals(convexFile, false);
      }

      watching.clear();
      yield* Project.remove(
        path.join(project.root, "confect/dependencies.nodeAction.ts"),
      );
      yield* watching.waitFor(success);
      const withoutNodeAction = yield* project.generatedFiles;
      Assert.equals(withoutNodeAction, withQuery);

      watching.clear();
      yield* Project.remove(
        path.join(project.root, "confect/dependencies.query.ts"),
      );
      yield* watching.waitFor(success);
      const restored = yield* project.generatedFiles;
      Assert.equals(restored, withoutRootDependencies);
    });

    yield* Test.test({
      label:
        "removes optional output and the last group when their entry points disappear",
      timeout: 30_000,
    })(function* () {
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
      Assert.strictEquals(actual4, true);
      yield* Project.remove(path.join(project.root, "confect/auth.ts"));
      yield* watching.waitFor(success);
      const actual5 = yield* fs.exists(
        path.join(project.root, "convex/auth.config.ts"),
      );
      Assert.strictEquals(actual5, false);
      yield* Project.remove(path.join(project.root, "confect/notes.impl.ts"));
      yield* Project.remove(path.join(project.root, "confect/notes.spec.ts"));
      yield* Project.remove(path.join(project.root, "confect/tables"), {
        recursive: true,
      });
      yield* watching.waitFor(success);
      const actual6 = yield* fs.exists(
        path.join(project.root, "convex/notes.ts"),
      );
      Assert.strictEquals(actual6, false);
    });
  });
});
