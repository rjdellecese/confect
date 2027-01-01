import * as BundlerSpy from "./BundlerSpy";
import assert from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as FileSystem from "effect/FileSystem";
import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Path from "effect/Path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expectTypeOf } from "expect-type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import { GroupImpl } from "@confect/server";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestConsole from "effect/testing/TestConsole";
import * as Console from "effect/Console";
import * as Project from "./integration/Project";
import type { CodegenError } from "@confect/cli/CodegenError";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import * as Bundler from "@confect/cli/Bundler";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import {
  discoverLeafImplFiles,
  discoverLeafSpecFiles,
  groupPathFromRelativeModulePath,
  implPathForSpec,
  isLeafSpecPath,
  specImportPathFromGenerated,
  specPathForImpl,
  toLeafModule,
  validateImpl,
  validateImplFiles,
  loadSpec,
} from "@confect/cli/LeafModule";
import type { LeafModule, LoadedLeafModule } from "@confect/cli/LeafModule";

const fixtureConfect = `${import.meta.dirname}/../../server/test/mock-backend/fixtures/confect`;

const emptyLeafBundle = (
  entry: string,
  spec = GroupSpec.make(),
): Bundler.Bundled => {
  if (pipe(entry, String.endsWith(".spec.ts"))) {
    return {
      module: { default: spec },
      metafile: { inputs: {}, outputs: {} },
    };
  }
  const specPath =
    pipe(entry, String.slice(0, -".impl.ts".length)) + ".spec.ts";
  return {
    module: {
      default: GroupImpl.make(GroupSpec.make()).pipe(GroupImpl.finalize),
    },
    metafile: {
      inputs: {
        [entry]: {
          bytes: 0,
          imports: [{ path: specPath, kind: "import-statement" }],
        },
        [specPath]: { bytes: 0, imports: [] },
      },
      outputs: {},
    },
  };
};

const LeafModuleLayer = Layer.mergeAll(
  NodePath.layer,
  NodeFileSystem.layer,
  Layer.succeed(
    ConfectDirectory,
    ConfectDirectory.of({ get: Effect.succeed(fixtureConfect) }),
  ),
);

const WritableLeafModuleLayer = Layer.effect(
  ConfectDirectory,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({
      directory: path.dirname(fixtureConfect),
      prefix: "leaf-",
    });
    yield* fs.copy(fixtureConfect, directory);
    yield* Project.link(directory);
    return ConfectDirectory.of({ get: Effect.succeed(directory) });
  }),
).pipe(Layer.provideMerge(Project.layer));

const withTempFiles = Effect.fnUntraced(function* <A, E, R>(
  files: ReadonlyArray<{
    readonly relativePath: string;
    readonly contents: string;
  }>,
  use: Effect.Effect<A, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* ConfectDirectory.get;
  for (const { relativePath, contents } of files) {
    const file = path.join(directory, relativePath);
    yield* Effect.acquireRelease(fs.writeFileString(file, contents), () =>
      fs.remove(file).pipe(Effect.orDie),
    );
  }
  return yield* use;
}, Effect.scoped);

const withTempFile = <A, E, R>(
  relativePath: string,
  contents: string,
  use: Effect.Effect<A, E, R>,
) => withTempFiles([{ relativePath, contents }], use);

/**
 * Materializes a temporary `groups/<stem>.spec.ts` + `groups/<stem>.impl.ts`
 * pair and yields the {@link LeafModule} for the spec to `use`. The spec
 * re-exports `./notes.spec`'s GroupSpec by default so impl contents that
 * reference `notes` continue to typecheck against the real notes GroupSpec.
 */
const withTempLeaf = Effect.fnUntraced(function* (
  stem: string,
  implContents: string,
  use: (
    leaf: LoadedLeafModule,
  ) => Effect.Effect<
    void,
    CodegenError,
    ConfectDirectory | Path.Path | FileSystem.FileSystem
  >,
  specContents = `export { default } from "./notes.spec";\n`,
) {
  const leaf = yield* toLeafModule(`groups/${stem}.spec.ts`);
  yield* withTempFiles(
    [
      { relativePath: `groups/${stem}.spec.ts`, contents: specContents },
      { relativePath: `groups/${stem}.impl.ts`, contents: implContents },
    ],
    loadSpec(leaf).pipe(Effect.flatMap(use)),
  );
});

const PLATFORMS = [
  { name: "posix", pathLayer: NodePath.layerPosix, sep: "/" },
  { name: "win32", pathLayer: NodePath.layerWin32, sep: "\\" },
] as const;

export default Test.root("LeafModule")(function* () {
  yield* Test.fn(
    "requires a loaded leaf rather than an arbitrary leaf/spec pair",
  )(() => {
    expectTypeOf(validateImpl).parameters.toEqualTypeOf<[LoadedLeafModule]>();
    expectTypeOf<LeafModule>().not.toExtend<LoadedLeafModule>();
    expectTypeOf<
      LeafModule & { readonly spec: GroupSpec.AnyWithProps }
    >().not.toExtend<LoadedLeafModule>();
  });

  yield* Test.fn("isLeafSpecPath detects spec module suffixes")(() => {
    Assert.strictEquals(isLeafSpecPath("notes.spec.ts"), true);
    Assert.strictEquals(isLeafSpecPath("notes.impl.ts"), false);
  });

  for (const { name, pathLayer, sep } of PLATFORMS) {
    const p = (...segments: ReadonlyArray<string>) => Array.join(segments, sep);

    yield* Test.suite({
      label: `LeafModule paths, discovered as ${name}`,
      shared: pathLayer,
    })(function* () {
      yield* Test.test(
        "groupPathFromRelativeModulePath maps nested spec files",
      )(function* () {
        const actual = yield* groupPathFromRelativeModulePath(
          p("notesAndRandom", "notes.spec.ts"),
        );
        Assert.equals(actual, {
          pathSegments: ["notesAndRandom", "notes"],
          groupPathDot: "notesAndRandom.notes",
        });
      });

      yield* Test.test(
        "specPathForImpl maps impl paths to sibling spec paths, keeping the platform separator",
      )(function* () {
        const actual2 = yield* specPathForImpl(
          p("notesAndRandom", "notes.impl.ts"),
        );
        Assert.strictEquals(actual2, p("notesAndRandom", "notes.spec.ts"));
      });

      yield* Test.test(
        "implPathForSpec maps spec paths to sibling impl paths, keeping the platform separator",
      )(function* () {
        const actual3 = yield* implPathForSpec(
          p("notesAndRandom", "notes.spec.ts"),
        );
        Assert.strictEquals(actual3, p("notesAndRandom", "notes.impl.ts"));
      });

      yield* Test.test(
        "specImportPathFromGenerated builds a POSIX specifier, not a filesystem path",
      )(function* () {
        const actual4 = yield* specImportPathFromGenerated(
          p("notesAndRandom", "notes.spec.ts"),
        );
        Assert.strictEquals(actual4, "../notesAndRandom/notes.spec");
      });
    });
  }

  yield* Test.suite({ label: "loadSpec", shared: WritableLeafModuleLayer })(
    function* () {
      for (const { option, runtime, name, reason } of [
        {
          option: "yes",
          runtime: "Convex",
          name: "list",
          reason: "InvalidOption",
        },
        { option: true, runtime: "Node", name: "list", reason: "NodeRuntime" },
        {
          option: true,
          runtime: "Convex",
          name: "experimental_reuseContext",
          reason: "ReservedFunctionName",
        },
      ]) {
        yield* Test.test(`rejects invalid context reuse: ${reason}`)(
          function* () {
            const child = Object.assign(
              GroupSpec.make().addFunction(
                FunctionSpec.publicQuery({ name, returns: () => Schema.Null }),
              ),
              {
                experimental_reuseContext: option,
                runtime,
              },
            );
            const spec = GroupSpec.addGroupsAt(GroupSpec.make(), { child });
            yield* BundlerSpy.observeBundle(() =>
              Effect.succeed({
                module: { default: spec },
                metafile: { inputs: {}, outputs: {} },
              }),
            );
            const leaf = yield* toLeafModule("groups/reuse.spec.ts");
            const result = yield* Effect.result(loadSpec(leaf));
            Assert.ok(result._tag === "Failure");
            Assert.hasTag(result.failure, "InvalidContextReuseError");
            Assert.propertyEquals(result.failure, "reason", reason);
            Assert.propertyEquals(
              result.failure,
              "specPath",
              leaf.relativePath,
            );
            Assert.propertyEquals(
              result.failure,
              "groupPath",
              "groups.reuse.child",
            );
          },
        );
      }

      yield* Test.test(
        "warns only for opted-in action-only groups without evaluating schemas",
      )(function* () {
        const returns = Spy.make<() => typeof Schema.Null>(() => Schema.Null);
        const action = FunctionSpec.publicAction({ name: "run", returns });
        const query = FunctionSpec.publicQuery({ name: "list", returns });
        const actions = GroupSpec.make({
          experimental_reuseContext: true,
        }).addFunction(action);
        const spec = GroupSpec.addGroupsAt(GroupSpec.make(), {
          actions,
          mixed: actions.addFunction(query),
          disabled: GroupSpec.make().addFunction(action),
          empty: GroupSpec.make({ experimental_reuseContext: true }),
        });
        const console = yield* TestConsole.make;
        yield* BundlerSpy.observeBundle(() =>
          Effect.succeed({
            module: { default: spec },
            metafile: { inputs: {}, outputs: {} },
          }),
        );
        const leaf = yield* toLeafModule("groups/reuse.spec.ts");
        const loaded = yield* loadSpec(leaf).pipe(
          Effect.provideService(Console.Console, console),
        );
        Assert.strictEquals(loaded.spec, spec);
        const lines = yield* console.logLines;
        const warnings = Array.filter(
          lines,
          (line) => typeof line === "string" && String.includes("⚠")(line),
        );
        Assert.strictEquals(warnings.length, 1);
        Assert.isString(warnings[0]);
        Assert.includes(warnings[0], "groups.reuse.actions");
        Assert.strictEquals(Spy.calls(returns).length, 0);
      });
      yield* Test.test(
        "pairs the validated spec with its leaf without forcing schemas or mutating inputs",
      )(function* () {
        const schema = Spy.make<() => typeof Schema.Null>(() => Schema.Null);
        const args = Spy.make<() => Record<never, never>>(() => ({}));
        const spec = GroupSpec.makeNode().addFunction(
          FunctionSpec.publicNodeAction({
            name: "get",
            args,
            returns: schema,
            error: schema,
          }),
        );
        const leaf = yield* toLeafModule("groups/lazy.spec.ts");
        yield* BundlerSpy.observeBundle(() =>
          Effect.succeed({
            module: { default: spec },
            metafile: { inputs: {}, outputs: {} },
          }),
        );
        const loaded = yield* loadSpec(leaf);
        assert.partialDeepStrictEqual(loaded, leaf);
        Assert.strictEquals(loaded.spec, spec);
        Assert.strictEquals(loaded.spec.runtime, "Node");
        Assert.strictEquals(loaded.pathSegments, leaf.pathSegments);
        Assert.notStrictEquals<LeafModule>(loaded, leaf);
        Assert.strictEquals("runtime" in leaf, false);
        Assert.strictEquals("runtime" in loaded, false);
        Assert.strictEquals("spec" in leaf, false);
        Assert.strictEquals(spec.name, "");
        Assert.strictEquals(Spy.calls(schema).length, 0);
        Assert.strictEquals(Spy.calls(args).length, 0);
      });

      yield* Test.test(
        "rejects equivalent middleware options with a spec-scoped codegen error",
      )(function* () {
        const leaf = yield* toLeafModule("groups/_duplicateOptions.spec.ts");
        const result = yield* Effect.result(
          withTempFile(
            leaf.relativePath,
            `import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Schema from "effect/Schema";
class Policy extends MiddlewareSpec.MiddlewareSpec()("Policy", {
  options: () => Schema.Struct({ roles: Schema.Array(Schema.String) }),
  functionTypes: { query: true, mutation: false, action: false },
}) {}
export default GroupSpec.make().middleware(Policy, { roles: ["Internal"] }).addFunction(
  FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }).middleware(Policy, { roles: ["Internal"] }),
);`,
            loadSpec(leaf),
          ),
        );
        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "InvalidMiddlewareAttachmentError");
        Assert.strictEquals(result.failure.specPath, leaf.relativePath);
        Assert.match(
          result.failure.message,
          /Policy.*equivalent options.*function "get"/,
        );
      });

      yield* Test.test(
        "accepts non-equivalent options for the same middleware key",
      )(function* () {
        const leaf = yield* toLeafModule("groups/middlewareOptions.spec.ts");
        yield* loadSpec(leaf);
      });

      yield* Test.test("keeps schema and equivalence exceptions as defects")(
        function* () {
          for (const options of [
            '() => { throw new Error("schema bug"); }',
            '() => Schema.String.pipe(Schema.overrideToEquivalence(() => () => { throw new Error("equivalence bug"); }))',
          ]) {
            const leaf = yield* toLeafModule("groups/_brokenOptions.spec.ts");
            const exit = yield* Effect.exit(
              withTempFile(
                leaf.relativePath,
                `import { GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Schema from "effect/Schema";
class Policy extends MiddlewareSpec.MiddlewareSpec()("Policy", {
  options: ${options},
  functionTypes: { query: true, mutation: false, action: false },
}) {}
export default GroupSpec.make().middleware(Policy, "first").middleware(Policy, "second");`,
                loadSpec(leaf),
              ),
            );
            Assert.strictEquals(Exit.hasDies(exit), true);
            Assert.equals(Exit.findErrorOption(exit), Option.none());
          }
        },
      );

      // A `makeNode()` spec validates regardless of its location—runtime is
      // declared by the spec, not the directory (no `confect/node/` requirement).
      yield* Test.test("accepts a valid node leaf spec at a non-`node/` path")(
        function* () {
          const leaf = yield* toLeafModule("typedErrorsNode.spec.ts");
          const groupSpec = yield* loadSpec(leaf);
          Assert.strictEquals(groupSpec.spec.runtime, "Node");
        },
      );

      yield* Test.test("rejects a spec without a GroupSpec default export")(
        function* () {
          const leaf = yield* toLeafModule("groups/_invalid.spec.ts");
          const result = yield* Effect.result(
            withTempFile(
              "groups/_invalid.spec.ts",
              "export default {};\n",
              loadSpec(leaf),
            ),
          );

          Assert.ok(result._tag === "Failure");
          Assert.strictEquals(
            result.failure._tag,
            "SpecMissingDefaultGroupSpecError",
          );
        },
      );

      yield* Test.test("rejects a spec with a syntax error")(function* () {
        const leaf = yield* toLeafModule("groups/_brokenSyntax.spec.ts");
        const result = yield* Effect.result(
          withTempFile(
            "groups/_brokenSyntax.spec.ts",
            "export default GroupSpec.make(\n",
            loadSpec(leaf),
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "BundleFailedError");
        Assert.greaterThan(result.failure.errors.length, 0);
      });

      // `groups/notes.spec.ts` uses `notesTable.Doc` from the generated table wrapper,
      // which binds `confect/tables/notes.ts`. Both must stay free of
      // `@confect/server` so the spec (and thus `_generated/refs.ts`) can ship
      // to the client.
      yield* Test.test(
        "accepts a spec that uses `notesTable.Doc` from `_generated/tables/`",
      )(function* () {
        const leaf = yield* toLeafModule("groups/notes.spec.ts");
        yield* loadSpec(leaf);
      });

      yield* Test.test(
        "rejects a spec that reaches `@confect/server` through `tables/`",
      )(function* () {
        const leaf = yield* toLeafModule("groups/_leakyTable.spec.ts");
        const result = yield* Effect.result(
          withTempFiles(
            [
              {
                relativePath: "tables/_leaky.ts",
                contents: `import { Table } from "@confect/server";\nexport default Table.make(() => {\n  throw new Error("unreachable");\n});\n`,
              },
              {
                relativePath: "_generated/tables/_leaky.ts",
                contents: `import _leakyTable from "../../tables/_leaky";\nexport default _leakyTable("_leaky");\n`,
              },
              {
                relativePath: "groups/_leakyTable.spec.ts",
                contents: `import { FunctionSpec, GroupSpec } from "@confect/core";\nimport _leakyTable from "../_generated/tables/_leaky";\nexport default GroupSpec.make().addFunction(FunctionSpec.publicQuery({ name: "get", returns: () => _leakyTable.Doc }));\n`,
              },
            ],
            loadSpec(leaf),
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "SpecImportsServerError");
        Assert.strictEquals(
          result.failure.specPath,
          "groups/_leakyTable.spec.ts",
        );
        assert.deepStrictEqual(result.failure.importerPaths, [
          "tables/_leaky.ts",
        ]);
      });

      yield* Test.test("rejects a spec that value-imports `@confect/server`")(
        function* () {
          const leaf = yield* toLeafModule("groups/_leaky.spec.ts");
          const result = yield* Effect.result(
            withTempFile(
              "groups/_leaky.spec.ts",
              `import { MiddlewareImpl } from "@confect/server";\nexport { default } from "./notes.spec";\nexport const leaked = MiddlewareImpl;\n`,
              loadSpec(leaf),
            ),
          );

          Assert.ok(result._tag === "Failure");
          Assert.ok(result.failure._tag === "SpecImportsServerError");
          assert.deepStrictEqual(result.failure.importerPaths, [
            "groups/_leaky.spec.ts",
          ]);
        },
      );

      // The case the reserved `middleware/` directory creates: codegen never
      // validates those modules as leaves, so the only thing that catches a
      // middleware implementation co-located with its declaration is walking the
      // group spec's transitive imports.
      yield* Test.test(
        "rejects a spec reaching a `middleware/` module that value-imports `@confect/server`",
      )(function* () {
        const leaf = yield* toLeafModule("groups/_leakyViaMiddleware.spec.ts");
        const result = yield* Effect.result(
          withTempFiles(
            [
              {
                relativePath: "middleware/_Leaky.spec.ts",
                contents: `import { MiddlewareImpl } from "@confect/server";\nexport const leaked = MiddlewareImpl;\n`,
              },
              {
                relativePath: "groups/_leakyViaMiddleware.spec.ts",
                contents: `import { leaked } from "../middleware/_Leaky.spec";\nexport { default } from "./notes.spec";\nexport const used = leaked;\n`,
              },
            ],
            loadSpec(leaf),
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "SpecImportsServerError");
        Assert.strictEquals(
          result.failure.specPath,
          "groups/_leakyViaMiddleware.spec.ts",
        );
        assert.deepStrictEqual(result.failure.importerPaths, [
          "middleware/_Leaky.spec.ts",
        ]);
      });

      // esbuild erases `import type` before it produces the metafile, so type-only
      // imports of server modules cost the client nothing and stay legal.
      yield* Test.test(
        "accepts a spec whose `@confect/server` import is type-only",
      )(function* () {
        const leaf = yield* toLeafModule("groups/_typeOnly.spec.ts");
        yield* withTempFile(
          "groups/_typeOnly.spec.ts",
          `import type * as MiddlewareImpl from "@confect/server/MiddlewareImpl";\nexport { default } from "./notes.spec";\nexport type Make = typeof MiddlewareImpl.make;\n`,
          loadSpec(leaf),
        );
      });
    },
  );

  yield* Test.suite({ label: "refs import graph", shared: LeafModuleLayer })(
    function* () {
      yield* Test.test(
        "does not value-import `@confect/server` through generated tables",
      )(function* () {
        const path = yield* Path.Path;
        const refsPath = path.join(fixtureConfect, "_generated", "refs.ts");
        const bundled = yield* Bundler.bundle(refsPath);
        assert.deepStrictEqual(
          Bundler.importersOfPackage(bundled, "@confect/server", () => true),
          [],
        );
      });
    },
  );

  // Discovery returns paths joined with the host separator, so these compare by
  // path segment rather than against POSIX literals—a substring check for
  // "middleware/" is vacuously true on Windows and asserts nothing there.
  yield* Test.suite({ label: "discovery", shared: LeafModuleLayer })(
    function* () {
      yield* Test.test(
        "returns parsed impl paths and discards non-impl files at discovery",
      )(function* () {
        const path = yield* Path.Path;
        const files = [
          "notes.impl.ts",
          "notes.spec.ts",
          "notes.impl.tsx",
          path.join("_generated", "notes.impl.ts"),
          path.join("groups", "nested.impl.ts"),
        ];
        const services = yield* Layer.build(
          FileSystem.layerNoop({
            readDirectory: () => Effect.succeed(files),
          }),
        );
        const implFiles = yield* discoverLeafImplFiles.pipe(
          Effect.provideContext(services),
        );
        Assert.equals(implFiles, [
          "notes.impl.ts",
          path.join("groups", "nested.impl.ts"),
        ]);
        expectTypeOf(implFiles).toEqualTypeOf<Array<ImplModulePath>>();
        Assert.strictEquals(files.length, 5);
      });

      yield* Test.test("excludes `middleware/` from leaf spec discovery")(
        function* () {
          const path = yield* Path.Path;
          const specFiles = yield* discoverLeafSpecFiles;

          // The fixtures do have middleware specs there—they must not be
          // discovered as groups.
          assert.deepStrictEqual(
            Array.filter(specFiles, (file) =>
              Array.contains(String.split(file, path.sep), "middleware"),
            ),
            [],
          );
          // A group whose *name* starts with "middleware" is still discovered.
          Assert.contains(
            specFiles,
            Array.join(["groups", "middleware.spec.ts"], path.sep),
          );
        },
      );

      yield* Test.test("excludes `middleware/` from leaf impl discovery")(
        function* () {
          const path = yield* Path.Path;
          const implFiles = yield* discoverLeafImplFiles;

          assert.deepStrictEqual(
            Array.filter(implFiles, (file) =>
              Array.contains(String.split(file, path.sep), "middleware"),
            ),
            [],
          );
          Assert.contains(
            implFiles,
            Array.join(["groups", "middleware.impl.ts"], path.sep),
          );
        },
      );
    },
  );

  yield* Test.suite({ label: "validateImpl", shared: WritableLeafModuleLayer })(
    function* () {
      yield* Test.test(
        "reuses a supplied validated spec without bundling it again",
      )(function* () {
        const path = yield* Path.Path;
        const leaf = yield* toLeafModule("groups/notes.spec.ts");
        const loaded = yield* loadSpec(leaf);
        const bundle = yield* BundlerSpy.observeBundle();
        yield* validateImpl(loaded);
        const directory = yield* ConfectDirectory.get;
        Assert.equals(
          Array.map(Spy.args(bundle), ([entry]) => entry),
          [path.resolve(directory, "groups/notes.impl.ts")],
        );
      });

      yield* Test.test("checks function completeness against the loaded spec")(
        function* () {
          const leaf = yield* toLeafModule("groups/notes.spec.ts");
          const groupSpec = (yield* loadSpec(leaf)).spec.addFunction(
            FunctionSpec.publicQuery({
              name: "missing",
              returns: () => Schema.Null,
            }),
          );
          const original = Bundler.bundle;
          yield* BundlerSpy.observeBundle((entry) =>
            pipe(entry, String.endsWith(".spec.ts"))
              ? Effect.succeed({
                  module: { default: groupSpec },
                  metafile: { inputs: {}, outputs: {} },
                })
              : original(entry),
          );
          const actual5 = yield* loadSpec(leaf);
          const result = yield* Effect.result(validateImpl(actual5));
          Assert.ok(result._tag === "Failure");
          Assert.hasTag(result.failure, "ImplMissingFunctionsError");
          Assert.equals(result.failure.missingFunctionNames, ["missing"]);
        },
      );

      yield* Test.test(
        "checks middleware completeness against the loaded spec",
      )(function* () {
        class Required extends MiddlewareSpec.MiddlewareSpec<Required>()(
          "Required",
          {
            functionTypes: { query: true, mutation: true, action: true },
          },
        ) {}
        const leaf = yield* toLeafModule("groups/notes.spec.ts");
        const groupSpec = (yield* loadSpec(leaf)).spec.middleware(Required);
        const original = Bundler.bundle;
        yield* BundlerSpy.observeBundle((entry) =>
          pipe(entry, String.endsWith(".spec.ts"))
            ? Effect.succeed({
                module: { default: groupSpec },
                metafile: { inputs: {}, outputs: {} },
              })
            : original(entry),
        );
        const actual6 = yield* loadSpec(leaf);
        const result = yield* Effect.result(validateImpl(actual6));
        Assert.ok(result._tag === "Failure");
        Assert.hasTag(result.failure, "ImplMissingMiddlewareError");
        Assert.equals(result.failure.missingMiddlewareKeys, ["Required"]);
      });

      yield* Test.test("accepts a leaf impl that imports a CJS package")(
        function* () {
          const leaf = yield* toLeafModule("groups/cjsImporter.spec.ts");
          const actual8 = yield* loadSpec(leaf);
          yield* validateImpl(actual8);
        },
      );

      yield* Test.test(
        "rejects impl that does not directly import the sibling spec",
      )(function* () {
        const result = yield* Effect.result(
          withTempLeaf(
            "_mismatch",
            // Imports `./notes.spec` instead of its sibling `./_mismatch.spec`.
            `import notesSpec from "./notes.spec";
import * as Layer from "effect/Layer";
void notesSpec;
export default Layer.empty;
`,
            validateImpl,
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.strictEquals(result.failure._tag, "ImplMissingSpecImportError");
      });

      yield* Test.test("rejects impl whose sibling spec import is shadowed")(
        function* () {
          const result = yield* Effect.result(
            withTempLeaf(
              "_shadowed",
              `import _shadowedSpec from "./_shadowed.spec";
import * as Layer from "effect/Layer";
const _shadowedSpec = "node:path";
void _shadowedSpec;
export default Layer.empty;
`,
              validateImpl,
            ),
          );

          Assert.ok(result._tag === "Failure");
          Assert.strictEquals(
            result.failure._tag,
            "ImplMissingSpecImportError",
          );
        },
      );

      yield* Test.test("rejects impl without a layer default export")(
        function* () {
          const result = yield* Effect.result(
            withTempLeaf(
              "_notLayer",
              `import _notLayerSpec from "./_notLayer.spec";
export default _notLayerSpec;
`,
              validateImpl,
            ),
          );

          Assert.ok(result._tag === "Failure");
          Assert.strictEquals(
            result.failure._tag,
            "ImplMissingDefaultLayerError",
          );
        },
      );

      yield* Test.test("rejects impl with a syntax error")(function* () {
        const result = yield* Effect.result(
          withTempLeaf(
            "_brokenSyntax",
            `import _brokenSyntaxSpec from "./_brokenSyntax.spec";
export default GroupImpl.make(
`,
            validateImpl,
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "BundleFailedError");
        Assert.greaterThan(result.failure.errors.length, 0);
      });

      yield* Test.test(
        "reports an impl's build error ahead of validation errors in earlier impls",
      )(function* () {
        const early = Array.map(Array.range(0, 4), (index) => `_early${index}`);
        const result = yield* Effect.result(
          withTempFiles(
            [
              ...Array.flatMap([...early, "_late"], (stem) => [
                {
                  relativePath: `groups/${stem}.spec.ts`,
                  contents: `export { default } from "./notes.spec";\n`,
                },
              ]),
              ...Array.map(early, (stem) => ({
                relativePath: `groups/${stem}.impl.ts`,
                contents: `import spec from "./${stem}.spec";
export default spec;
`,
              })),
              {
                relativePath: "groups/_late.impl.ts",
                contents: `import spec from "./_late.spec";
export default GroupImpl.make(
`,
              },
            ],
            validateImplFiles(
              Array.map([...early, "_late"], (stem) =>
                ImplModulePath.make(`groups/${stem}.impl.ts`),
              ),
            ),
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.hasTag(result.failure, "BundleFailedError");
        Assert.strictEquals(result.failure.errors.length, 1);
        assert.partialDeepStrictEqual(result.failure.errors, [
          {
            location: { file: "_late.impl.ts" },
          },
        ]);
      });

      yield* Test.test(
        "rejects impl whose default export is not piped through GroupImpl.finalize",
      )(function* () {
        const result = yield* Effect.result(
          withTempLeaf(
            "_unfinalized",
            `import { FunctionImpl, GroupImpl } from "../_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import notesTable from "../_generated/tables/notes";
import { DatabaseReader, DatabaseWriter } from "../_generated/services";
import _unfinalizedSpec from "./_unfinalized.spec";

const insert = FunctionImpl.make(_unfinalizedSpec, "insert", ({ text }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    return yield* writer.table(notesTable).insert({ text });
  }).pipe(Effect.orDie),
);

const list = FunctionImpl.make(_unfinalizedSpec, "list", () =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader
      .table(notesTable)
      .index("by_creation_time", "desc")
      .collect();
  }).pipe(Effect.orDie),
);

const delete_ = FunctionImpl.make(_unfinalizedSpec, "delete_", ({ noteId }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    yield* writer.table(notesTable).delete(noteId);
    return null;
  }).pipe(Effect.orDie),
);

const getFirst = FunctionImpl.make(_unfinalizedSpec, "getFirst", () =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader.table(notesTable).index("by_creation_time").first();
  }).pipe(Effect.orDie),
);

const internalGetFirst = FunctionImpl.make(_unfinalizedSpec, "internalGetFirst", () =>
  Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader.table(notesTable).index("by_creation_time").first();
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(_unfinalizedSpec).pipe(
  Layer.provide(insert),
  Layer.provide(list),
  Layer.provide(delete_),
  Layer.provide(getFirst),
  Layer.provide(internalGetFirst),
);
`,
            validateImpl,
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.strictEquals(result.failure._tag, "ImplNotFinalizedError");
      });

      yield* Test.test(
        "rejects impl that does not provide every function declared by its spec",
      )(function* () {
        const result = yield* Effect.result(
          withTempLeaf(
            "_incomplete",
            `import { FunctionImpl, GroupImpl } from "../_generated/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import notesTable from "../_generated/tables/notes";
import { DatabaseWriter } from "../_generated/services";
import _incompleteSpec from "./_incomplete.spec";

const insert = FunctionImpl.make(_incompleteSpec, "insert", ({ text }) =>
  Effect.gen(function* () {
    const writer = yield* DatabaseWriter;
    return yield* writer.table(notesTable).insert({ text });
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(_incompleteSpec).pipe(
  Layer.provide(insert),
  // Cast away the remaining FunctionImpl requirements so the file
  // compiles even though only "insert" is implemented; the CLI must
  // still catch this at runtime.
  (layer) => layer as unknown as Layer.Layer<unknown, never, never>,
  GroupImpl.finalize as unknown as (
    layer: Layer.Layer<unknown, never, never>,
  ) => Layer.Layer<unknown, never, never>,
);
`,
            validateImpl,
          ),
        );

        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "ImplMissingFunctionsError");
        // The reported group path is the impl/spec leaf's own filesystem
        // location, which points at the file that is missing functions.
        Assert.strictEquals(result.failure.groupPath, "groups._incomplete");
        Assert.equals(
          [...result.failure.missingFunctionNames].sort(),
          ["delete_", "getFirst", "internalGetFirst", "list"].sort(),
        );
      });
    },
  );

  yield* Test.suite({
    label: "validateImplFiles",
    shared: Layer.mergeAll(
      NodePath.layer,
      FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
      Layer.succeed(ConfectDirectory, { get: Effect.succeed("/confect") }),
    ),
  })(function* () {
    yield* Test.test(
      "validates every supplied impl and reuses each loaded leaf",
    )(function* () {
      const path = yield* Path.Path;
      const groupSpec = GroupSpec.make();
      const bundle = yield* BundlerSpy.observeBundle((entry) =>
        Effect.succeed(emptyLeafBundle(entry, groupSpec)),
      );
      const paths = [
        ImplModulePath.make("nested/notes.impl.ts"),
        ImplModulePath.make("node/tasks.impl.ts"),
      ];
      const actual9 = yield* validateImplFiles(paths);
      Assert.isUndefined(actual9);
      Assert.equals(paths, ["nested/notes.impl.ts", "node/tasks.impl.ts"]);
      Assert.equals(
        Array.map(
          Array.filter(Spy.args(bundle), ([entry]) =>
            pipe(entry, String.endsWith(".spec.ts")),
          ),
          ([entry]) => entry,
        ),
        [
          path.resolve("/confect", "nested", "notes.spec.ts"),
          path.resolve("/confect", "node", "tasks.spec.ts"),
        ],
      );
      Assert.equals(
        Array.map(
          Array.filter(Spy.args(bundle), ([entry]) =>
            pipe(entry, String.endsWith(".impl.ts")),
          ),
          ([entry]) => entry,
        ),
        [
          path.resolve("/confect", "nested", "notes.impl.ts"),
          path.resolve("/confect", "node", "tasks.impl.ts"),
        ],
      );
      Assert.strictEquals(Spy.calls(bundle).length, 4);
      yield* validateImplFiles([]);
      Assert.strictEquals(Spy.calls(bundle).length, 4);
    });

    yield* Test.test("bounds independent validations to four")(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let active = 0;
      let maximum = 0;
      const bundle = yield* BundlerSpy.observeBundle((entry) =>
        Effect.gen(function* () {
          active++;
          maximum = Math.max(maximum, active);
          if (active === 4) {
            yield* Deferred.succeed(started, undefined);
          }
          yield* Deferred.await(release);
          yield* Effect.yieldNow;
          active--;
          return emptyLeafBundle(entry);
        }),
      );
      const fiber = yield* validateImplFiles(
        Array.map(Array.range(0, 8), (index) =>
          ImplModulePath.make(`group${index}.impl.ts`),
        ),
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      yield* Effect.yieldNow;
      Assert.strictEquals(active, 4);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(fiber);
      Assert.strictEquals(maximum, 4);
      Assert.strictEquals(
        Array.filter(Spy.args(bundle), ([entry]) =>
          pipe(entry, String.endsWith(".spec.ts")),
        ).length,
        9,
      );
      Assert.strictEquals(
        Array.filter(Spy.args(bundle), ([entry]) =>
          pipe(entry, String.endsWith(".impl.ts")),
        ).length,
        9,
      );
    });

    for (const missing of ["spec", "impl"] as const) {
      yield* Test.test(`reports a missing sibling ${missing} before bundling`)(
        function* () {
          const path = yield* Path.Path;
          const services2 = yield* Layer.build(
            FileSystem.layerNoop({
              exists: (file) =>
                Effect.succeed(!pipe(file, String.endsWith(`.${missing}.ts`))),
            }),
          );
          const result = yield* validateImplFiles([
            ImplModulePath.make("nested/notes.impl.ts"),
          ]).pipe(Effect.provideContext(services2), Effect.result);
          Assert.ok(result._tag === "Failure");
          if (missing === "spec") {
            Assert.hasTag(result.failure, "MissingSpecFileError");
            Assert.propertyEquals(
              result.failure,
              "implPath",
              "nested/notes.impl.ts",
            );
            Assert.propertyEquals(
              result.failure,
              "expectedSpecPath",
              path.join("nested", "notes.spec.ts"),
            );
          } else {
            Assert.hasTag(result.failure, "MissingImplFileError");
            Assert.propertyEquals(
              result.failure,
              "specPath",
              path.join("nested", "notes.spec.ts"),
            );
            Assert.propertyEquals(
              result.failure,
              "expectedImplPath",
              "nested/notes.impl.ts",
            );
          }
        },
      );
    }
  });
});
