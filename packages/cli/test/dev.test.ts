import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import { assert, expect, layer } from "@effect/vitest";
import { vi } from "vitest";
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

vi.mock("esbuild", (importOriginal) =>
  importOriginal<typeof esbuild>().then((original) => ({
    ...original,
    context: vi.fn<typeof original.context>(original.context),
    build: vi.fn<typeof original.build>(original.build),
  })),
);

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

layer(Project.layer, { excludeTestServices: true })(
  "dev dependency watcher resources",
  (it) => {
    it.effect.each([
      { kind: "syntax", message: "Unexpected" },
      { kind: "unlocated", message: "unlocated watcher failure" },
    ])(
      "reports $kind build errors before recovering from a helper edit",
      ({ kind, message }) =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const helper = path.join(project.root, "confect/name.ts");
          const replacement = path.join(project.root, "name.next.ts");
          const output = yield* captureOutput;
          let broken = false;
          if (kind === "unlocated") {
            const context = vi.mocked(esbuild.context);
            const original = context.getMockImplementation();
            assert(original);
            context.mockImplementation((options) =>
              original({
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
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => context.mockImplementation(original)),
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
          expect(diagnostic).toContain(message);
          expect(output.readyCount()).toBe(1);
          broken = false;
          yield* fs.writeFileString(replacement, 'export const name = "list";');
          yield* Project.rename(replacement, helper);
          yield* output.ready;
          expect(output.readyCount()).toBe(2);
        }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
      { timeout: 25_000 },
    );

    it.effect(
      "reports a save's build error once when generation fails on it too",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const output = yield* captureOutput;
          const failedBuilds = yield* Queue.unbounded<void>();
          const build = vi.mocked(esbuild.build);
          const original = build.getMockImplementation();
          assert(original);
          build.mockImplementation((options) =>
            original(options).catch((error: unknown) => {
              Queue.offerUnsafe(failedBuilds, undefined);
              throw error;
            }),
          );
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => build.mockImplementation(original)),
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
          expect(output.buildErrors()).toHaveLength(1);
          expect(output.buildErrors()[0]).toContain('Unexpected ";"');
        }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
      { timeout: 25_000 },
    );

    it.effect.each(["operation", "metadata"] as const)(
      "does not report readiness after a watcher %s failure and recovers on edit",
      (failureKind) =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const output = yield* captureOutput;
          const message =
            failureKind === "operation"
              ? "watcher service unavailable"
              : "esbuild completed without metafile";
          let broken = true;
          const context = vi.mocked(esbuild.context);
          const original = context.getMockImplementation();
          assert(original);
          context.mockImplementation((options) =>
            original({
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
            }).then((actual) => ({
              ...actual,
              rebuild: () =>
                broken && failureKind === "operation"
                  ? Promise.reject(new Error(message))
                  : actual.rebuild(),
            })),
          );
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => context.mockImplementation(original)),
          );
          yield* project
            .provide(InProcessDev.run)
            .pipe(
              Effect.provideService(Console.Console, output.console),
              Effect.forkScoped,
            );
          yield* output
            .waitForError(message)
            .pipe(Effect.timeout("15 seconds"));
          expect(output.readyCount()).toBe(0);
          broken = false;
          yield* project.write(
            "confect/notes.spec.ts",
            `${Project.spec}\n// recovered watcher\n`,
          );
          yield* output.ready.pipe(Effect.timeout("15 seconds"));
          expect(output.readyCount()).toBe(1);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each(["confect/name.ts", "name.ts"])(
      "reconciles a startup edit to %s before reporting readiness",
      (dependency) =>
        Effect.gen(function* () {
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
          const context = vi.mocked(esbuild.context);
          const original = context.getMockImplementation();
          assert(original);
          let edited = false;
          context.mockImplementation((options) =>
            original({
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
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => context.mockImplementation(original)),
          );
          yield* project
            .provide(InProcessDev.run)
            .pipe(
              Effect.provideService(Console.Console, output.console),
              Effect.forkScoped,
            );
          yield* output.ready.pipe(Effect.timeout("15 seconds"));
          expect(edited).toBe(true);
          const generated = yield* fs.readFileString(
            path.join(project.root, "convex/notes.ts"),
          );
          expect(generated).toContain("export const second =");
          expect(generated).not.toContain("export const first =");
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect.each([1, 8])(
      "uses a bounded number of build contexts for %i groups",
      (groups) =>
        Effect.gen(function* () {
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
                  project.write(
                    `confect/${name}.impl.ts`,
                    Project.implFor(name),
                  ),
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
          const original = vi.mocked(esbuild.context).getMockImplementation();
          assert(original);
          const context = vi.mocked(esbuild.context);
          context.mockClear();
          context.mockImplementation((options) =>
            original({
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
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => context.mockImplementation(original)),
          );
          yield* project
            .provide(InProcessDev.run)
            .pipe(
              Effect.provideService(Console.Console, output.console),
              Effect.forkScoped,
            );
          yield* Deferred.await(ready).pipe(Effect.timeout("15 seconds"));
          expect(context.mock.calls.length).toBeLessThanOrEqual(4);
          yield* output.ready.pipe(Effect.timeout("15 seconds"));
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
