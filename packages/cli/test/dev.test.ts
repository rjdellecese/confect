import * as EsbuildSpy from "./EsbuildSpy";
import { Assert, Spy, Test, TestServices } from "effect/testing";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as TestConsole from "effect/testing/TestConsole";
import * as esbuild from "esbuild";
import * as InProcessDev from "./integration/InProcessDev";
import * as Project from "./integration/Project";

const captureOutput = Effect.gen(function* () {
  const console = yield* TestConsole.make;
  const ready = yield* Queue.unbounded<void>();
  const errors = yield* Queue.unbounded<string>();
  let readyCount = 0;
  const buildErrors: Array<string> = [];
  return {
    console: {
      ...console,
      log: (...args: ReadonlyArray<unknown>) => {
        if (
          Array.some(
            args,
            (arg) =>
              typeof arg === "string" &&
              pipe(arg, String.includes("Generated files are up-to-date")),
          )
        ) {
          readyCount++;
          Queue.offerUnsafe(ready, undefined);
        }
      },
      error: (...args: ReadonlyArray<unknown>) => {
        for (const arg of args) {
          if (typeof arg === "string") {
            if (pipe(arg, String.includes("Build errors"))) {
              buildErrors.push(arg);
            }
            Queue.offerUnsafe(errors, arg);
          }
        }
      },
    },
    ready: Queue.take(ready),
    readyCount: () => readyCount,
    buildErrors: () => buildErrors,
    waitForError: (message: string) =>
      Queue.take(errors).pipe(
        Effect.repeat({ until: String.includes(message) }),
      ),
  };
});

export default Test.root("dev")(function* () {
  yield* Test.suite({
    label: "dev dependency watcher resources",
    shared: Project.layer,
    layer: TestServices.live,
  })(function* () {
    for (const { kind, message } of [
      { kind: "syntax", message: "Unexpected" },
      { kind: "unlocated", message: "unlocated watcher failure" },
    ]) {
      yield* Test.test({
        label: `reports ${kind} build errors before recovering from a helper edit`,
        timeout: 25_000,
      })(
        Effect.gen(function* () {
          const project = yield* Project.make;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const helper = path.join(project.root, "confect/name.ts");
          const replacement = path.join(project.root, "name.next.ts");
          const output = yield* captureOutput;
          let broken = false;
          if (kind === "unlocated") {
            yield* EsbuildSpy.observeContext((options) =>
              esbuild.context({
                ...options,
                plugins: [
                  ...(options.plugins ?? []),
                  {
                    name: "unlocated-watcher-error",
                    setup(build) {
                      build.onStart(() =>
                        broken ? { errors: [{ text: message }] } : undefined,
                      );
                    },
                  },
                ],
              }),
            );
          }
          yield* project.write(
            "confect/name.ts",
            'export const name = "list";',
          );
          yield* project.write(
            "confect/notes.spec.ts",
            `import { name } from "./name";\n${pipe(Project.spec, String.replace('name: "list"', "name"))}`,
          );
          yield* project
            .provide(InProcessDev.run)
            .pipe(
              Effect.provideService(Console.Console, output.console),
              Effect.forkScoped,
            );
          yield* output.ready;
          broken = true;
          yield* fs.writeFileString(
            replacement,
            kind === "syntax"
              ? "export const name = ;"
              : 'export const name = "pending";',
          );
          yield* Project.rename(replacement, helper);
          const diagnostic = yield* output.waitForError("Build errors");
          Assert.includes(diagnostic, message);
          Assert.strictEquals(output.readyCount(), 1);
          broken = false;
          yield* fs.writeFileString(replacement, 'export const name = "list";');
          yield* Project.rename(replacement, helper);
          yield* output.ready;
          Assert.strictEquals(output.readyCount(), 2);
        }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
      );
    }

    yield* Test.test({
      label:
        "reports a save's build error once when generation fails on it too",
      timeout: 25_000,
    })(
      Effect.gen(function* () {
        const project = yield* Project.make;
        const output = yield* captureOutput;
        const failedBuilds = yield* Queue.unbounded<void>();

        yield* EsbuildSpy.observeBuild((options) =>
          esbuild.build(options).catch((error: unknown) => {
            Queue.offerUnsafe(failedBuilds, undefined);
            throw error;
          }),
        );

        yield* project
          .provide(InProcessDev.run)
          .pipe(
            Effect.provideService(Console.Console, output.console),
            Effect.forkScoped,
          );
        yield* output.ready;
        yield* project.write(
          "confect/notes.spec.ts",
          `${Project.spec}\nexport const broken = ;\n`,
        );
        yield* Queue.take(failedBuilds);
        yield* project.write("confect/notes.spec.ts", Project.spec);
        yield* output.ready;
        Assert.strictEquals(output.buildErrors().length, 1);
        Assert.includes(output.buildErrors()[0], 'Unexpected ";"');
      }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
    );

    for (const failureKind of ["operation", "metadata"] as const) {
      yield* Test.test({
        label: `does not report readiness after a watcher ${failureKind} failure and recovers on edit`,
        timeout: 30_000,
      })(function* () {
        const project = yield* Project.make;
        const output = yield* captureOutput;
        const message =
          failureKind === "operation"
            ? "watcher service unavailable"
            : "esbuild completed without metafile";
        let broken = true;

        yield* EsbuildSpy.observeContext((options) =>
          esbuild
            .context({
              ...options,
              plugins: [
                {
                  name: "inject-watcher-failure",
                  setup(build) {
                    build.onEnd((built) => {
                      if (broken && failureKind === "metadata") {
                        built.metafile = undefined;
                      }
                    });
                  },
                },
                ...(options.plugins ?? []),
              ],
            })
            .then((actual) => ({
              ...actual,
              rebuild: () =>
                broken && failureKind === "operation"
                  ? Promise.reject(new Error(message))
                  : actual.rebuild(),
            })),
        );

        yield* project
          .provide(InProcessDev.run)
          .pipe(
            Effect.provideService(Console.Console, output.console),
            Effect.forkScoped,
          );
        yield* output.waitForError(message).pipe(Effect.timeout("15 seconds"));
        Assert.strictEquals(output.readyCount(), 0);
        broken = false;
        yield* project.write(
          "confect/notes.spec.ts",
          `${Project.spec}\n// recovered watcher\n`,
        );
        yield* output.ready.pipe(Effect.timeout("15 seconds"));
        Assert.strictEquals(output.readyCount(), 1);
      });
    }

    for (const dependency of ["confect/name.ts", "name.ts"]) {
      yield* Test.test({
        label: `reconciles a startup edit to ${dependency} before reporting readiness`,
        timeout: 30_000,
      })(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* Project.make;
        const importPath = pipe(dependency, String.startsWith("confect/"))
          ? "./name"
          : "../name";
        yield* project.write(dependency, 'export const name = "first";\n');
        yield* project.write(
          "confect/notes.spec.ts",
          `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { name } from "${importPath}";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({ name, returns: () => Schema.Null }));
`,
        );
        yield* project.write(
          "confect/notes.impl.ts",
          `import { FunctionImpl, GroupImpl } from "./_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import notesSpec from "./notes.spec";
import { name } from "${importPath}";
export default GroupImpl.make(notesSpec).pipe(Layer.provide(FunctionImpl.make(notesSpec, name, () => Effect.succeed(null))), GroupImpl.finalize);
`,
        );
        const output = yield* captureOutput;
        const actual4 = yield* Effect.context();
        const runPromise = Effect.runPromiseWith(actual4);

        let edited = false;
        yield* EsbuildSpy.observeContext((options) =>
          esbuild.context({
            ...options,
            plugins: [
              ...(options.plugins ?? []),
              {
                name: "edit-before-first-watch-snapshot",
                setup(build) {
                  build.onStart(() => {
                    if (edited) {
                      return;
                    }
                    edited = true;
                    return runPromise(
                      project.write(
                        dependency,
                        'export const name = "second";\n',
                      ),
                    );
                  });
                },
              },
            ],
          }),
        );

        yield* project
          .provide(InProcessDev.run)
          .pipe(
            Effect.provideService(Console.Console, output.console),
            Effect.forkScoped,
          );
        yield* output.ready.pipe(Effect.timeout("15 seconds"));
        Assert.strictEquals(edited, true);
        const generated = yield* fs.readFileString(
          path.join(project.root, "convex/notes.ts"),
        );
        Assert.includes(generated, "export const second =");
        Assert.notIncludes(generated, "export const first =");
      });
    }

    for (const groups of [1, 8]) {
      yield* Test.test({
        label: `uses a bounded number of build contexts for ${groups} groups`,
        timeout: 30_000,
      })(function* () {
        const path = yield* Path.Path;
        const project = yield* Project.make;
        const names = [
          "notes",
          ...globalThis.Array.from(
            { length: groups - 1 },
            (_, i) => `other${i}`,
          ),
        ];
        yield* Effect.forEach(
          names.slice(1),
          (name) =>
            Effect.all(
              [
                project.write(`confect/${name}.spec.ts`, Project.spec),
                project.write(`confect/${name}.impl.ts`, Project.implFor(name)),
              ],
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        );
        const output = yield* captureOutput;
        const unseen = new Set([
          ...Array.flatMap(names, (name) => [
            `${name}.spec.ts`,
            `${name}.impl.ts`,
          ]),
          path.join("tables", "notes.ts"),
        ]);
        const ready = yield* Deferred.make<void>();
        const context = yield* EsbuildSpy.observeContext((options) =>
          esbuild.context({
            ...options,
            plugins: [
              ...(options.plugins ?? []),
              {
                name: "observe-watcher-graphs",
                setup(build) {
                  build.onEnd((result) => {
                    for (const input of Record.keys(
                      result.metafile?.inputs ?? {},
                    )) {
                      unseen.delete(
                        path.relative(
                          path.join(project.root, "confect"),
                          path.resolve(
                            build.initialOptions.absWorkingDir ?? ".",
                            input,
                          ),
                        ),
                      );
                    }
                    if (unseen.size === 0) {
                      Deferred.doneUnsafe(ready, Effect.void);
                    }
                  });
                },
              },
            ],
          }),
        );

        yield* project
          .provide(InProcessDev.run)
          .pipe(
            Effect.provideService(Console.Console, output.console),
            Effect.forkScoped,
          );
        yield* Deferred.await(ready).pipe(Effect.timeout("15 seconds"));
        Assert.lessThanOrEqualTo(Spy.args(context).length, 4);
        yield* output.ready.pipe(Effect.timeout("15 seconds"));
      });
    }
  });
});
