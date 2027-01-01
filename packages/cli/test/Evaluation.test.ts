import { Assert, Spy, Test, TestServices } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Array from "effect/Array";
import { fork, onNextFork } from "./ChildProcessSpy";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fork spy retains the native module's types for subprocess lifecycle assertions.
import * as ChildProcess from "node:child_process";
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

const expectWorkersExited = () => {
  const workers = Spy.calls(fork);
  Assert.greaterThan(workers.length, 0);
  for (const { result } of workers) {
    Assert.ok(Result.isSuccess(result));
    Assert.strictEquals(
      result.success.exitCode !== null || result.success.signalCode !== null,
      true,
    );
  }
};

export default Test.root("Evaluation")(function* () {
  yield* Test.suite({
    label: "Evaluation",
    shared: Project.layer,
    layer: TestServices.live,
  })(function* () {
    const setup = Effect.gen(function* () {
      const project = yield* Project.make;
      Spy.clear(fork);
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

    for (const level of ["Debug", "Info"] as const) {
      yield* Test.test({
        label: `honors ${level} logging inside the child evaluator`,
        timeout: 30_000,
      })(function* () {
        const project = yield* setup;
        yield* project.write("convex/stale.ts", "export {};\n");

        const closed = yield* Deferred.make<void>();
        const output: Array<string> = [];
        yield* onNextFork((filename, options) => {
          const child = ChildProcess.fork(filename, {
            ...options,
            serialization: "advanced",
            stdio: ["ignore", "pipe", "pipe", "ipc"],
          });
          Assert.ok(child.stdout);
          Assert.ok(child.stderr);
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
        Assert.strictEquals(Result.isSuccess(result), true);
        const text = Array.join(output, "");
        Assert.strictEquals(
          pipe(text, String.includes("Removing group 'stale.ts'")),
          level === "Debug",
        );
        expectWorkersExited();
      });
    }

    yield* Test.test({
      label:
        "roundtrips incremental snapshots and disposes failed declaration updates",
      timeout: 30_000,
    })(function* () {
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
      Assert.strictEquals(
        Schema.is(GenerationSnapshot.GenerationSnapshot)(next),
        true,
      );
      Assert.equals(
        Array.map([...GenerationSnapshot.functionPaths(next)], (fn) => fn.name),
        ["latest"],
      );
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
      Assert.ok(failed._tag === "Failure");
      Assert.includes(failed.failure.diagnostic, "GroupSpec");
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
      Assert.equals(
        Array.map(
          [...GenerationSnapshot.functionPaths(repaired)],
          (fn) => fn.name,
        ),
        ["list"],
      );
      expectWorkersExited();
    });

    yield* Test.test(
      "does not start an evaluator when no previous generated spec exists",
    )(function* () {
      const project = yield* setup;
      const previous = yield* project.provide(
        Evaluation.loadPreviousFunctionPaths,
      );
      Assert.strictEquals(HashSet.size(previous), 0);
      Assert.strictEquals(Spy.calls(fork).length, 0);
    });

    yield* Test.test({
      label: "returns branded metadata without retaining an evaluation worker",
      timeout: 30_000,
    })(function* () {
      const project = yield* setup;
      const first = yield* project.provide(Evaluation.generate);
      Assert.strictEquals(Schema.is(FunctionPaths)(first), true);
      Assert.strictEquals(HashSet.size(first), 1);
      expectWorkersExited();
      const previous = yield* project.provide(
        Evaluation.loadPreviousFunctionPaths,
      );
      Assert.strictEquals(Equal.equals(previous, first), true);
      expectWorkersExited();
      const second = yield* project.provide(Evaluation.generate);
      Assert.strictEquals(Equal.equals(second, first), true);
      expectWorkersExited();
    });

    yield* Test.test({
      label: "isolates successive imports and disposes failed evaluations",
      timeout: 30_000,
    })(function* () {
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
      Assert.includes(failed.diagnostic, "does not implement every function");
      expectWorkersExited();
      yield* fixture.write(fixture.valid);
      yield* fixture.validate;
      expectWorkersExited();
    });

    yield* Test.test({
      label: "recovers after a user module exits its evaluator",
      timeout: 30_000,
    })(function* () {
      const fixture = yield* validationFixture;
      yield* fixture.write(`${fixture.valid}\nprocess.exit(23);\n`);
      const failed = yield* fixture.validate.pipe(Effect.flip);
      Assert.includes(failed.diagnostic, "23");
      expectWorkersExited();
      yield* fixture.write(fixture.valid);
      yield* fixture.validate;
      expectWorkersExited();
    });

    yield* Test.test({
      label: "terminates a worker when its request is interrupted",
      timeout: 15_000,
    })(function* () {
      const project = yield* setup;
      const started = yield* Deferred.make<void>();

      yield* onNextFork((...args) => {
        const child = ChildProcess.fork(...args);
        Deferred.doneUnsafe(started, Effect.void);
        return child;
      });
      const fiber = yield* project
        .provide(Evaluation.generate)
        .pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      expectWorkersExited();
    });

    yield* Test.test({
      label: "terminates an evaluator stuck in synchronous user code",
      timeout: 30_000,
    })(function* () {
      const fixture = yield* validationFixture;
      yield* fixture.write(
        `${fixture.valid}\nprocess.stdout.write("EVALUATION_BLOCKED");\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);\n`,
      );
      const blocked = yield* Deferred.make<void>();

      yield* onNextFork((filename, options) => {
        const child = ChildProcess.fork(filename, {
          ...options,
          serialization: "advanced",
          stdio: ["ignore", "pipe", "inherit", "ipc"],
        });
        Assert.ok(child.stdout);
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
    });

    yield* Test.test(
      "recognizes EvaluationError by its runtime marker across module copies",
    )(function* () {
      const copy =
        yield* RuntimeMarker.reimport<typeof Evaluation>("Evaluation");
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
    });

    for (const { name, effect, expected } of [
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
    ]) {
      yield* Test.test(`reports ${name} as an EvaluationError`)(function* () {
        const error = yield* effect.pipe(
          Evaluation.catchAsEvaluationError,
          Effect.flip,
        );
        Assert.strictEquals(Evaluation.EvaluationError.is(error), true);
        Assert.includes(error.diagnostic, expected);
      });
    }

    yield* Test.fn("renders a codegen failure through its renderer")(() => {
      const error = MissingImplFileError.make({
        specPath: "notes.spec.ts",
        expectedImplPath: "notes.impl.ts",
      });
      Assert.strictEquals(
        error.pipe(Cause.fail, Evaluation.renderCause),
        renderCodegenError(error),
      );
    });

    yield* Test.fn(
      "renders an evaluation failure as its worker's diagnostic alone",
    )(() => {
      Assert.strictEquals(
        Evaluation.EvaluationError.make({
          diagnostic: "boom",
          bundleFailed: false,
        }).pipe(Cause.fail, Evaluation.renderCause),
        "boom",
      );
    });

    yield* Test.fn("renders a platform failure as one line")(() => {
      const error = PlatformError.systemError({
        _tag: "PermissionDenied",
        module: "FileSystem",
        method: "writeFile",
        pathOrDescriptor: "/project/convex/schema.ts",
        cause: new Error("EACCES: permission denied"),
      });
      Assert.strictEquals(
        error.pipe(Cause.fail, Evaluation.renderCause),
        `${Ansi.red("✘")} PermissionDenied: FileSystem.writeFile (/project/convex/schema.ts)`,
      );
    });

    yield* Test.fn("renders any other failure as its full cause")(() => {
      const cause = Cause.fail({ _tag: "PlatformError", message: "denied" });
      Assert.strictEquals(Evaluation.renderCause(cause), Cause.pretty(cause));
    });
  });
});
