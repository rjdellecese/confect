import { Assert, Test } from "effect/testing";
import * as Predicate from "effect/Predicate";
import * as Array from "effect/Array";
import * as Project from "./integration/Project";
import * as Bundler from "@confect/cli/Bundler";
import * as CodegenError from "@confect/cli/CodegenError";
import * as TableModule from "@confect/cli/TableModule";
import { codegenHandler } from "@confect/cli/confect/codegen";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Tracer from "effect/Tracer";

const makeRecordingTracer = () => {
  const spans: Array<Tracer.Span> = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  return { spans, tracer };
};

const makeProject = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;
  const project = yield* Project.make;
  yield* project.write(
    "convex/convex.config.ts",
    'import { defineApp } from "convex/server";\nexport default defineApp();\n',
  );
  return {
    confect: path.join(project.root, "confect"),
    convex: path.join(project.root, "convex"),
    provide: project.provide,
  };
});

export default Test.root("EffectTracing")(function* () {
  yield* Test.suite({ label: "CLI operation tracing", shared: Project.layer })(
    function* () {
      yield* Test.test(
        "captures each table path once per execution without reading it eagerly",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { confect, provide } = yield* makeProject();
        yield* fs.writeFileString(
          path.join(confect, "table.ts"),
          'import { Table } from "@confect/core";\nimport * as Schema from "effect/Schema";\nexport default Table.make(() => Schema.Struct({}));\n',
        );
        yield* fs.writeFileString(
          path.join(confect, "invalid.ts"),
          "export default {};\n",
        );
        const reads = MutableRef.make(0);
        const relativePath = MutableRef.make("table.ts");
        const table: TableModule.TableModule = {
          tableName: "notes",
          get relativePath() {
            MutableRef.increment(reads);
            return MutableRef.get(relativePath);
          },
        };
        const validate = provide(TableModule.validate([table]));
        Assert.strictEquals(MutableRef.get(reads), 0);
        yield* validate;
        Assert.strictEquals(MutableRef.get(reads), 1);

        MutableRef.set(relativePath, "invalid.ts");
        const error = yield* Effect.flip(validate);
        Assert.ok(error._tag === "InvalidTableDefaultExportError");
        Assert.strictEquals(error.tablePath, "invalid.ts");
        Assert.strictEquals(MutableRef.get(reads), 2);
      });

      yield* Test.test(
        "creates a fresh operation hierarchy for each codegen execution",
      )(function* () {
        const { provide } = yield* makeProject();
        const { spans, tracer } = makeRecordingTracer();
        const pass = provide(codegenHandler).pipe(
          Effect.provideService(Tracer.Tracer, tracer),
        );

        Assert.equals(spans, []);
        const first = yield* Project.writtenFiles(pass);
        const second = yield* Project.writtenFiles(pass);
        Assert.notEquals(first, []);
        Assert.equals(second, []);

        const passes = Array.filter(
          spans,
          (span) => span.name === "Cli.codegen",
        );
        Assert.strictEquals(passes.length, 2);
        Assert.notStrictEquals(passes[0], passes[1]);
        for (const name of [
          "LeafModule.loadSpec",
          "LeafModule.validateImpl",
          "ConvexConfig.discoverInstalledComponents",
        ]) {
          const operations = Array.filter(spans, (span) => span.name === name);
          Assert.strictEquals(operations.length, 2);
          for (const operation of operations) {
            Assert.contains(passes, Option.getOrUndefined(operation.parent));
          }
        }
        const bundles = Array.filter(
          spans,
          (span) => span.name === "Bundler.bundle",
        );
        Assert.greaterThan(bundles.length, 0);
        for (const bundle of bundles) {
          const parent = Option.getOrUndefined(bundle.parent);
          Assert.ok(parent?._tag === "Span");
          Assert.contains(
            [
              "Cli.codegen",
              "LeafModule.loadSpec",
              "LeafModule.validateImpl",
              "ConvexConfig.discoverInstalledComponents",
            ],
            parent.name,
          );
        }
        for (const span of spans) {
          Assert.ok(span.status._tag === "Ended");
          Assert.strictEquals(Exit.isSuccess(span.status.exit), true);
        }
      });

      for (const { kind, name } of [
        { kind: "spec", name: "LeafModule.loadSpec" },
        { kind: "impl", name: "LeafModule.validateImpl" },
        { kind: "config", name: "ConvexConfig.discoverInstalledComponents" },
      ] as const) {
        yield* Test.test(
          `retains a failed ${kind} operation when the caller recovers`,
        )(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { confect, convex, provide } = yield* makeProject();
          const file =
            kind === "config"
              ? path.join(convex, "convex.config.ts")
              : path.join(confect, `notes.${kind}.ts`);
          yield* fs.writeFileString(file, "export default {};\n");
          const { spans, tracer } = makeRecordingTracer();

          const result = yield* provide(codegenHandler).pipe(
            Effect.flip,
            Effect.provideService(Tracer.Tracer, tracer),
          );

          Assert.strictEquals(CodegenError.isCodegenError(result), true);
          for (const operationName of ["Cli.codegen", name]) {
            const span = Option.getOrUndefined(
              Array.findFirst(
                spans,
                (candidate) => candidate.name === operationName,
              ),
            );
            Assert.ok(span !== undefined);
            Assert.ok(span.status._tag === "Ended");
            Assert.strictEquals(Exit.isFailure(span.status.exit), true);
          }
        });
      }

      yield* Test.test(
        "defers bundling until execution and closes failure spans",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped();
        const entry = path.join(directory, "entry.ts");
        const { spans, tracer } = makeRecordingTracer();
        const bundle = Bundler.bundle(entry).pipe(
          Effect.provideService(Tracer.Tracer, tracer),
        );

        Assert.equals(spans, []);
        yield* fs.writeFileString(entry, "export default 42;\n");
        const { module } = yield* bundle;
        Assert.ok(Predicate.hasProperty(module, "default"));
        Assert.strictEquals(module.default, 42);
        yield* fs.remove(entry);
        const actual = yield* Effect.exit(bundle);
        Assert.strictEquals(Exit.isFailure(actual), true);
        const bundles = Array.filter(
          spans,
          (span) => span.name === "Bundler.bundle",
        );
        Assert.strictEquals(bundles.length, 2);
        Assert.ok(bundles[0]?.status._tag === "Ended");
        Assert.ok(bundles[1]?.status._tag === "Ended");
        Assert.strictEquals(Exit.isSuccess(bundles[0].status.exit), true);
        Assert.strictEquals(Exit.isFailure(bundles[1].status.exit), true);
      });
    },
  );
});
