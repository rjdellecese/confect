import * as RuntimeMarker from "./RuntimeMarker";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Array from "effect/Array";
import { assert, expect, layer } from "@effect/vitest";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Spy on real fork handles to verify IPC cleanup and joined subprocess termination.
import { fork } from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fork spy retains the native module's types for subprocess lifecycle assertions.
import type * as ChildProcess from "node:child_process";
import { vi } from "vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as HashSet from "effect/HashSet";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as References from "effect/References";
import * as Result from "effect/Result";
import {
  MissingImplFileError,
  renderCodegenError,
} from "@confect/cli/CodegenError";
import * as Ansi from "@confect/cli/Ansi";
import * as Evaluation from "@confect/cli/Evaluation";
import { FunctionPaths } from "@confect/cli/FunctionPaths";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import { SpecModulePath } from "@confect/cli/SpecModulePath";
import * as Project from "./integration/Project";

vi.mock("node:child_process", (importOriginal) =>
  importOriginal<typeof ChildProcess>().then((original) => ({
    ...original,
    fork: vi.fn<typeof original.fork>(original.fork),
  })),
);

const expectWorkersExited = () => {
  const workers = vi.mocked(fork).mock.results;
  expect(workers.length).toBeGreaterThan(0);
  for (const result of workers) {
    assert(result.type === "return");
    expect(
      result.value.exitCode !== null || result.value.signalCode !== null,
    ).toBe(true);
  }
};

layer(Project.layer, { excludeTestServices: true })("Evaluation", (it) => {
  const setup = Effect.gen(function* () {
    const project = yield* Project.make;
    vi.mocked(fork).mockClear();
    return project;
  });

  const validationFixture = Effect.gen(function* () {
    const project = yield* setup;
    yield* project.write(
      "confect/notes.spec.ts",
      `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({ name: "list", returns: () => Schema.Null }));
`,
    );
    const imports = `import { FunctionImpl, GroupImpl } from "@confect/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import spec from "./notes.spec";`;
    return {
      write: (body: string) =>
        project.write("confect/notes.impl.ts", `${imports}\n${body}`),
      valid:
        'export default GroupImpl.make(spec).pipe(Layer.provide(FunctionImpl.make(spec, "list", () => Effect.succeed(null))), GroupImpl.finalize);',
      validate: project.provide(
        Evaluation.validate([ImplModulePath.make("notes.impl.ts")]),
      ),
    };
  });

  it.effect.each(["Debug", "Info"] as const)(
    "honors %s logging inside the child evaluator",
    (level) =>
      Effect.gen(function* () {
        const project = yield* setup;
        yield* project.write(
          "convex/stale.ts",
          'import registeredFunctions from "../confect/_generated/registeredFunctions/stale";\n\nexport const list = registeredFunctions.list;\n',
        );
        const original = yield* Effect.promise(() =>
          vi.importActual<typeof ChildProcess>("node:child_process"),
        );
        const closed = yield* Deferred.make<void>();
        const output: Array<string> = [];
        vi.mocked(fork).mockImplementationOnce((filename) => {
          const child = original.fork(filename, {
            serialization: "advanced",
            stdio: ["ignore", "pipe", "pipe", "ipc"],
          });
          assert(child.stdout);
          assert(child.stderr);
          child.stdout.on("data", (chunk: Buffer) => {
            output.push(chunk.toString());
          });
          child.stderr.on("data", (chunk: Buffer) => {
            output.push(chunk.toString());
          });
          child.once("close", () => Deferred.doneUnsafe(closed, Effect.void));
          return child;
        });
        const result = yield* project
          .provide(Evaluation.generateSnapshot)
          .pipe(
            Effect.provideService(References.MinimumLogLevel, level),
            Effect.result,
          );
        yield* Deferred.await(closed).pipe(Effect.timeout("10 seconds"));
        expect(Result.isSuccess(result)).toBe(true);
        const text = Array.join(output, "");
        expect(pipe(text, String.includes("Removing group 'stale.ts'"))).toBe(
          level === "Debug",
        );
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "roundtrips incremental snapshots and disposes failed declaration updates",
    () =>
      Effect.gen(function* () {
        const project = yield* setup;
        const snapshot = yield* project.provide(Evaluation.generateSnapshot);
        yield* project.write(
          "confect/notes.spec.ts",
          pipe(Project.spec, String.replace('name: "list"', 'name: "latest"')),
        );
        yield* project.write(
          "confect/notes.impl.ts",
          pipe(Project.impl, String.replace('"list"', '"latest"')),
        );
        const next = yield* project.provide(
          Evaluation.updateDeclarations(
            snapshot,
            [
              {
                _tag: "Spec",
                relativePath: SpecModulePath.make("notes.spec.ts"),
              },
            ],
            [],
          ),
        );
        expect(Schema.is(GenerationSnapshot.GenerationSnapshot)(next)).toBe(
          true,
        );
        expect(
          Array.map(
            [...GenerationSnapshot.functionPaths(next)],
            (fn) => fn.name,
          ),
        ).toEqual(["latest"]);
        expectWorkersExited();
        yield* project.write("confect/notes.spec.ts", "export default {};\n");
        const failed = yield* project
          .provide(
            Evaluation.updateDeclarations(
              next,
              [
                {
                  _tag: "Spec",
                  relativePath: SpecModulePath.make("notes.spec.ts"),
                },
              ],
              [],
            ),
          )
          .pipe(Effect.result);
        assert(failed._tag === "Failure");
        expect(failed.failure.diagnostic).toContain("GroupSpec");
        expectWorkersExited();
        yield* project.write("confect/notes.spec.ts", Project.spec);
        yield* project.write("confect/notes.impl.ts", Project.impl);
        const repaired = yield* project.provide(
          Evaluation.updateDeclarations(
            next,
            [
              {
                _tag: "Spec",
                relativePath: SpecModulePath.make("notes.spec.ts"),
              },
            ],
            [],
          ),
        );
        expect(
          Array.map(
            [...GenerationSnapshot.functionPaths(repaired)],
            (fn) => fn.name,
          ),
        ).toEqual(["list"]);
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "does not start an evaluator when no previous generated spec exists",
    () =>
      Effect.gen(function* () {
        const project = yield* setup;
        const previous = yield* project.provide(
          Evaluation.loadPreviousFunctionPaths,
        );
        expect(HashSet.size(previous)).toBe(0);
        expect(vi.mocked(fork)).not.toHaveBeenCalled();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "returns branded metadata without retaining an evaluation worker",
    () =>
      Effect.gen(function* () {
        const project = yield* setup;
        const first = yield* project.provide(Evaluation.generate);
        expect(Schema.is(FunctionPaths)(first)).toBe(true);
        expect(HashSet.size(first)).toBe(1);
        expectWorkersExited();
        const previous = yield* project.provide(
          Evaluation.loadPreviousFunctionPaths,
        );
        expect(Equal.equals(previous, first)).toBe(true);
        expectWorkersExited();
        const second = yield* project.provide(Evaluation.generate);
        expect(Equal.equals(second, first)).toBe(true);
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "isolates successive imports and disposes failed evaluations",
    () =>
      Effect.gen(function* () {
        const fixture = yield* validationFixture;
        yield* fixture.write(
          `${fixture.valid}
globalThis.__confectEvaluationCount = (globalThis.__confectEvaluationCount ?? 0) + 1;
if (globalThis.__confectEvaluationCount !== 1) throw new Error("Evaluation leaked between passes");
`,
        );
        yield* fixture.validate;
        expectWorkersExited();
        yield* fixture.validate;
        expectWorkersExited();
        yield* fixture.write(
          "export default GroupImpl.make(spec).pipe(GroupImpl.finalize);",
        );
        const failed = yield* fixture.validate.pipe(Effect.flip);
        expect(failed.diagnostic).toContain(
          "does not implement every function",
        );
        expectWorkersExited();
        yield* fixture.write(fixture.valid);
        yield* fixture.validate;
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "recovers after a user module exits its evaluator",
    () =>
      Effect.gen(function* () {
        const fixture = yield* validationFixture;
        yield* fixture.write(`${fixture.valid}\nprocess.exit(23);\n`);
        const failed = yield* fixture.validate.pipe(Effect.flip);
        expect(failed.diagnostic).toContain("23");
        expectWorkersExited();
        yield* fixture.write(fixture.valid);
        yield* fixture.validate;
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "terminates a worker when its request is interrupted",
    () =>
      Effect.gen(function* () {
        const project = yield* setup;
        const started = yield* Deferred.make<void>();
        const original = yield* Effect.promise(() =>
          vi.importActual<typeof ChildProcess>("node:child_process"),
        );
        vi.mocked(fork).mockImplementationOnce((...args) => {
          const child = original.fork(...args);
          Deferred.doneUnsafe(started, Effect.void);
          return child;
        });
        const fiber = yield* project
          .provide(Evaluation.generate)
          .pipe(Effect.forkScoped);
        yield* Deferred.await(started);
        yield* Fiber.interrupt(fiber);
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 15_000 },
  );

  it.effect(
    "terminates an evaluator stuck in synchronous user code",
    () =>
      Effect.gen(function* () {
        const fixture = yield* validationFixture;
        yield* fixture.write(
          `${fixture.valid}\nprocess.stdout.write("EVALUATION_BLOCKED");\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);\n`,
        );
        const blocked = yield* Deferred.make<void>();
        const original = yield* Effect.promise(() =>
          vi.importActual<typeof ChildProcess>("node:child_process"),
        );
        vi.mocked(fork).mockImplementationOnce((filename) => {
          const child = original.fork(filename, {
            serialization: "advanced",
            stdio: ["ignore", "pipe", "inherit", "ipc"],
          });
          assert(child.stdout);
          child.stdout.on("data", (data: Buffer) => {
            if (pipe(data.toString(), String.includes("EVALUATION_BLOCKED"))) {
              Deferred.doneUnsafe(blocked, Effect.void);
            }
          });
          return child;
        });
        const fiber = yield* fixture.validate.pipe(Effect.forkScoped);
        yield* Deferred.await(blocked).pipe(Effect.timeout("10 seconds"));
        yield* Fiber.interrupt(fiber).pipe(Effect.timeout("10 seconds"));
        expectWorkersExited();
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );

  it.effect(
    "recognizes EvaluationError by its runtime marker across module copies",
    () =>
      Effect.gen(function* () {
        const copy = yield* RuntimeMarker.reimport(
          () => import("@confect/cli/Evaluation"),
        );
        yield* RuntimeMarker.verify({
          original: Evaluation.EvaluationError,
          copy: copy.EvaluationError,
          typeId: "~@confect/cli/Evaluation/EvaluationError",
          fields: { diagnostic: "boom", bundleFailed: false },
          wire: {
            _tag: "EvaluationError",
            diagnostic: "boom",
            bundleFailed: false,
          },
        });
      }),
  );

  it.effect.each([
    {
      name: "a codegen failure",
      effect: Effect.fail(
        MissingImplFileError.make({
          specPath: "notes.spec.ts",
          expectedImplPath: "notes.impl.ts",
        }),
      ),
      expected: "notes.impl.ts",
    },
    {
      name: "a defect",
      effect: Effect.sync(() => {
        throw new TypeError("impl module threw");
      }),
      expected: "TypeError: impl module threw",
    },
  ])("reports $name as an EvaluationError", ({ effect, expected }) =>
    Effect.gen(function* () {
      const error = yield* effect.pipe(
        Evaluation.catchAsEvaluationError,
        Effect.flip,
      );
      expect(Evaluation.EvaluationError.is(error)).toBe(true);
      expect(error.diagnostic).toContain(expected);
    }),
  );

  it("renders a codegen failure through its renderer", () => {
    const error = MissingImplFileError.make({
      specPath: "notes.spec.ts",
      expectedImplPath: "notes.impl.ts",
    });
    expect(Evaluation.renderCause(Cause.fail(error))).toBe(
      renderCodegenError(error),
    );
  });

  it("renders an evaluation failure as its worker's diagnostic alone", () => {
    expect(
      Evaluation.renderCause(
        Cause.fail(
          Evaluation.EvaluationError.make({
            diagnostic: "boom",
            bundleFailed: false,
          }),
        ),
      ),
    ).toBe("boom");
  });

  it("renders a platform failure as one line", () => {
    const error = PlatformError.systemError({
      _tag: "PermissionDenied",
      module: "FileSystem",
      method: "writeFile",
      pathOrDescriptor: "/project/convex/schema.ts",
      cause: new Error("EACCES: permission denied"),
    });
    expect(Evaluation.renderCause(Cause.fail(error))).toBe(
      `${Ansi.red("✘")} PermissionDenied: FileSystem.writeFile (/project/convex/schema.ts)`,
    );
  });

  it("renders any other failure as its full cause", () => {
    const cause = Cause.fail({ _tag: "PlatformError", message: "denied" });
    expect(Evaluation.renderCause(cause)).toBe(Cause.pretty(cause));
  });
});
