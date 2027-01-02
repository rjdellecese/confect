import { Assert, Test } from "effect/testing";
import * as Number from "effect/Number";
import { expectTypeOf } from "expect-type";
import * as Layer from "effect/Layer";
import * as Array from "effect/Array";
import * as EntryPoint from "@confect/cli/EntryPoint";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import { SpecModulePath } from "@confect/cli/SpecModulePath";
import { TableModulePath } from "@confect/cli/TableModulePath";
import * as Option from "effect/Option";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import { ConvexDirectory } from "@confect/cli/ConvexDirectory";

export default Test.root("EntryPoint")(function* () {
  yield* Test.fn(
    "refines optional entries without including spec, impl, table, or config entries",
  )(() => {
    const entries: Array<EntryPoint.Kind> = [
      EntryPoint.Kind.Http({ relativePath: "http.ts" }),
      EntryPoint.Kind.Crons({ relativePath: "crons.ts" }),
      EntryPoint.Kind.Auth({ relativePath: "auth.ts" }),
      EntryPoint.Kind.RootDependencies({ relativePath: "dependencies.ts" }),
      EntryPoint.Kind.Spec({
        relativePath: SpecModulePath.make("notes.spec.ts"),
      }),
      EntryPoint.Kind.Impl({
        relativePath: ImplModulePath.make("notes.impl.ts"),
      }),
      EntryPoint.Kind.Table({
        relativePath: TableModulePath.make("tables/notes.ts"),
      }),
      EntryPoint.Kind.Config(),
    ];
    const optional = Array.filter(entries, EntryPoint.isOptional);
    Assert.equals(
      Array.map(optional, (entry) => entry._tag),
      ["Http", "Crons", "Auth"],
    );
    expectTypeOf(optional).toEqualTypeOf<
      Array<
        Extract<EntryPoint.Kind, { readonly _tag: EntryPoint.OptionalFile }>
      >
    >();
  });

  yield* Test.suite({ label: "runtime services", shared: NodePath.layer })(
    function* () {
      yield* Test.test(
        "discovers typed entries with logical and canonical paths",
      )(function* () {
        const path = yield* Path.Path;
        const confect = path.resolve("/project/confect");
        const convex = path.resolve("/project/convex");
        const files = [
          "notes.spec.ts",
          "notes.impl.ts",
          path.join("tables", "notes.ts"),
          "helper.ts",
        ];
        const existing = HashSet.make(
          path.join(confect, "http.ts"),
          path.join(confect, "dependencies.ts"),
          path.join(confect, "dependencies.nodeAction.ts"),
          path.join(confect, "notes.spec.ts"),
          path.join(confect, "notes.impl.ts"),
          path.join(confect, "tables"),
          path.join(confect, "tables", "notes.ts"),
          path.join(convex, "convex.config.ts"),
        );
        const services = yield* Layer.build(
          FileSystem.layerNoop({
            exists: (file) => existing.pipe(HashSet.has(file), Effect.succeed),
            readDirectory: (directory) =>
              Effect.succeed(
                directory === path.join(confect, "tables")
                  ? ["notes.ts"]
                  : files,
              ),
            realPath: (file) =>
              Effect.succeed(path.resolve("/canonical", path.basename(file))),
          }),
        );
        const entries = yield* EntryPoint.discover.pipe(
          Effect.provideService(ConfectDirectory, {
            get: Effect.succeed(confect),
          }),
          Effect.provideService(ConvexDirectory, {
            get: Effect.succeed(convex),
          }),
          Effect.provideContext(services),
        );
        Assert.equals(
          Array.map(entries, (entry) => entry._tag),
          [
            "Http",
            "RootDependencies",
            "RootDependencies",
            "Config",
            "Spec",
            "Impl",
            "Table",
          ],
        );
        Assert.equals(
          Array.map(entries, (entry) => entry.absolutePath),
          [
            path.join(confect, "http.ts"),
            path.join(confect, "dependencies.ts"),
            path.join(confect, "dependencies.nodeAction.ts"),
            path.join(convex, "convex.config.ts"),
            path.join(confect, "notes.spec.ts"),
            path.join(confect, "notes.impl.ts"),
            path.join(confect, "tables", "notes.ts"),
          ],
        );
        for (const entry of entries) {
          Assert.strictEquals(
            entry.inputPath,
            path.resolve("/canonical", path.basename(entry.absolutePath)),
          );
        }
        Assert.equals(files, [
          "notes.spec.ts",
          "notes.impl.ts",
          path.join("tables", "notes.ts"),
          "helper.ts",
        ]);
      });
      for (const { reason, failedScan } of Array.flatMap(
        ["NotFound", "PermissionDenied"] as const,
        (cause) =>
          Array.map([1, 2, 3], (scan) => ({ reason: cause, failedScan: scan })),
      )) {
        yield* Test.test(
          `restarts discovery when scan ${failedScan} is refused with ${reason} without dropping surviving entries`,
        )(function* () {
          const path = yield* Path.Path;
          const confect = path.resolve("/project/confect");
          const convex = path.resolve("/project/convex");
          const tables = path.join(confect, "tables");
          const scans = yield* Ref.make(0);
          const removed = yield* Ref.make(false);
          const services2 = yield* Layer.build(
            FileSystem.layerNoop({
              exists: (file) =>
                Ref.get(removed).pipe(
                  Effect.map((gone) =>
                    file === tables || file === path.join(tables, "notes.ts")
                      ? !gone
                      : file === path.join(confect, "notes.spec.ts") ||
                        file === path.join(confect, "notes.impl.ts"),
                  ),
                ),
              readDirectory: (directory) =>
                Effect.gen(function* () {
                  const scan = yield* Ref.updateAndGet(scans, Number.increment);
                  if (scan === failedScan) {
                    yield* Ref.set(removed, true);
                    return yield* PlatformError.systemError({
                      _tag: reason,
                      module: "FileSystem",
                      method: "readDirectory",
                      pathOrDescriptor: directory,
                    });
                  }
                  return directory === tables
                    ? ["notes.ts"]
                    : ["notes.spec.ts", "notes.impl.ts"];
                }),
              realPath: Effect.succeed,
            }),
          );
          const discovering = yield* EntryPoint.discover.pipe(
            Effect.provideService(ConfectDirectory, {
              get: Effect.succeed(confect),
            }),
            Effect.provideService(ConvexDirectory, {
              get: Effect.succeed(convex),
            }),
            Effect.provideContext(services2),
            Effect.forkScoped,
          );
          yield* TestClock.adjust("10 millis");
          const entries = yield* Fiber.join(discovering);
          Assert.equals(
            Array.map(entries, (entry) => entry._tag),
            ["Spec", "Impl"],
          );
          Assert.equals(
            Array.map(entries, (entry) => entry.absolutePath),
            [
              path.join(confect, "notes.spec.ts"),
              path.join(confect, "notes.impl.ts"),
            ],
          );
          const current = yield* Ref.get(scans);
          Assert.strictEquals(current, failedScan + 2);
        });
      }
      for (const { reason, attempts } of [
        { reason: "NotFound" as const, attempts: 101 },
        { reason: "PermissionDenied" as const, attempts: 101 },
        { reason: "BadResource" as const, attempts: 1 },
      ]) {
        yield* Test.test(
          `preserves ${reason} discovery errors after ${attempts} attempts`,
        )(function* () {
          const path = yield* Path.Path;
          const confect = path.resolve("/project/confect");
          const scans = yield* Ref.make(0);
          const error = PlatformError.systemError({
            _tag: reason,
            module: "FileSystem",
            method: "readDirectory",
            pathOrDescriptor: confect,
          });
          const services3 = yield* Layer.build(
            FileSystem.layerNoop({
              exists: () => Effect.succeed(false),
              readDirectory: () =>
                Ref.update(scans, Number.increment).pipe(
                  Effect.andThen(Effect.fail(error)),
                ),
            }),
          );
          const discovering = yield* EntryPoint.discover.pipe(
            Effect.provideService(ConfectDirectory, {
              get: Effect.succeed(confect),
            }),
            Effect.provideService(ConvexDirectory, {
              get: Effect.succeed(path.resolve("/project/convex")),
            }),
            Effect.provideContext(services3),
            Effect.result,
            Effect.forkScoped,
          );
          yield* TestClock.adjust("2 seconds");
          const result = yield* Fiber.join(discovering);
          Assert.equals(result, Result.fail(error));
          const current2 = yield* Ref.get(scans);
          Assert.strictEquals(current2, attempts);
        });
      }
    },
  );

  for (const relativePath of [
    "notes.impl.ts",
    "groups/notes.impl.ts",
    String.raw`groups\notes.impl.ts`,
  ]) {
    yield* Test.fn(`parses ${relativePath} into an implementation entry`)(
      () => {
        const parsed = EntryPoint.parse(relativePath);
        Assert.ok(parsed._tag === "Some");
        Assert.equals(
          parsed.value,
          EntryPoint.Kind.Impl({
            relativePath: ImplModulePath.make(relativePath),
          }),
        );
      },
    );
  }

  for (const relativePath of [
    "tables/notes.impl.ts",
    String.raw`tables\notes.impl.ts`,
  ]) {
    yield* Test.fn(
      `classifies ${relativePath} as a table rather than an implementation`,
    )(() => {
      Assert.equals(
        EntryPoint.parse(relativePath),
        Option.some(
          EntryPoint.Kind.Table({
            relativePath: TableModulePath.make(relativePath),
          }),
        ),
      );
    });
  }

  for (const relativePath of [
    "dependencies.query.ts",
    "dependencies.mutation.ts",
    "dependencies.action.ts",
    "dependencies.nodeAction.ts",
  ] as const) {
    yield* Test.fn(
      `parses only the top-level ${relativePath} into a root dependencies entry`,
    )(() => {
      Assert.equals(
        EntryPoint.parse(relativePath),
        Option.some(EntryPoint.Kind.RootDependencies({ relativePath })),
      );
      Assert.equals(EntryPoint.parse(`groups/${relativePath}`), Option.none());
    });
  }

  yield* Test.fn(
    "does not parse an unknown function type or another casing into a root dependencies entry",
  )(() => {
    Assert.equals(EntryPoint.parse("dependencies.http.ts"), Option.none());
    Assert.equals(
      EntryPoint.parse("dependencies.nodeaction.ts"),
      Option.none(),
    );
    Assert.equals(
      EntryPoint.parse("dependencies.query.spec.ts"),
      Option.some(
        EntryPoint.Kind.Spec({
          relativePath: SpecModulePath.make("dependencies.query.spec.ts"),
        }),
      ),
    );
  });

  yield* Test.fn(
    "parses only the top-level dependencies.ts into the root dependencies entry",
  )(() => {
    Assert.equals(
      EntryPoint.parse("dependencies.ts"),
      Option.some(
        EntryPoint.Kind.RootDependencies({ relativePath: "dependencies.ts" }),
      ),
    );
    Assert.equals(EntryPoint.parse("groups/dependencies.ts"), Option.none());
    Assert.equals(
      EntryPoint.parse(String.raw`groups\dependencies.ts`),
      Option.none(),
    );
    Assert.equals(
      EntryPoint.parse("dependencies.spec.ts"),
      Option.some(
        EntryPoint.Kind.Spec({
          relativePath: SpecModulePath.make("dependencies.spec.ts"),
        }),
      ),
    );
  });

  yield* Test.fn("keeps unrelated files out of the entry-point domain")(() => {
    Assert.equals(EntryPoint.parse("helpers.ts"), Option.none());
    Assert.equals(EntryPoint.parse("notes.impl.js"), Option.none());
  });

  for (const relativePath of [
    "notes.spec.ts",
    "groups/notes.spec.ts",
    String.raw`groups\notes.spec.ts`,
  ]) {
    yield* Test.fn(
      `uses the same parsed spec path for entry and declaration ${relativePath}`,
    )(() => {
      const entry = EntryPoint.Kind.Spec({
        relativePath: SpecModulePath.make(relativePath),
      });
      Assert.equals(EntryPoint.parse(relativePath), Option.some(entry));
      Assert.equals(
        Schema.decodeOption(EntryPoint.Declaration)(entry),
        Option.some(entry),
      );
    });
  }

  for (const relativePath of [
    "tables/notes.ts",
    String.raw`tables\nested\notes.ts`,
    "tables/notes.spec.ts",
  ]) {
    yield* Test.fn(
      `uses the same parsed table path for entry and declaration ${relativePath}`,
    )(() => {
      const entry = EntryPoint.Kind.Table({
        relativePath: TableModulePath.make(relativePath),
      });
      Assert.equals(EntryPoint.parse(relativePath), Option.some(entry));
      Assert.equals(
        Schema.decodeOption(EntryPoint.Declaration)(entry),
        Option.some(entry),
      );
    });
  }

  for (const [_tag, relativePath] of [
    ["Spec", ".spec.ts"],
    ["Spec", "groups/.spec.ts"],
    ["Spec", "../notes.spec.ts"],
    ["Spec", "/notes.spec.ts"],
    ["Spec", "groups//notes.spec.ts"],
    ["Table", "notes.ts"],
    ["Table", "tables/.ts"],
    ["Table", "tables/../notes.ts"],
    ["Table", "tables//notes.ts"],
    ["Table", "/tables/notes.ts"],
  ] as const) {
    yield* Test.fn(
      `rejects malformed ${_tag} declaration ${relativePath} at both boundaries`,
    )(() => {
      Assert.equals(EntryPoint.parse(relativePath), Option.none());
      Assert.equals(
        Schema.decodeOption(EntryPoint.Declaration)({
          _tag,
          relativePath,
        }),
        Option.none(),
      );
    });
  }

  yield* Test.fn("shares declaration brands with entry-point kinds")(() => {
    expectTypeOf<EntryPoint.Declaration>().toEqualTypeOf<
      Extract<EntryPoint.Kind, { readonly _tag: "Spec" | "Table" }>
    >();
  });

  for (const { name, pathLayer, sep } of [
    { name: "posix", pathLayer: NodePath.layerPosix, sep: "/" },
    { name: "win32", pathLayer: NodePath.layerWin32, sep: "\\" },
  ] as const) {
    yield* Test.suite({
      label: `runtime services (${name})`,
      shared: pathLayer,
    })(function* () {
      yield* Test.test(`plans declarations immutably with ${name} paths`)(
        function* () {
          const path = yield* Path.Path;
          const spec = EntryPoint.Kind.Spec({
            relativePath: SpecModulePath.make(`groups${sep}notes.spec.ts`),
          });
          const table = EntryPoint.Kind.Table({
            relativePath: TableModulePath.make(
              `tables${sep}groups${sep}notes.ts`,
            ),
          });
          const anotherTable = EntryPoint.Kind.Table({
            relativePath: TableModulePath.make(`tables${sep}users.ts`),
          });
          const declarations = [spec, table, spec, anotherTable] as const;
          const impl = ImplModulePath.make(`groups${sep}notes.impl.ts`);
          const anotherImpl = ImplModulePath.make("other.impl.ts");
          const affectedImpls = [impl, anotherImpl, impl] as const;
          const planned = EntryPoint.planDeclarations(
            declarations,
            affectedImpls,
            path,
          );
          Assert.equals(planned.tables, [
            { relativePath: table.relativePath, tableName: "notes" },
            { relativePath: anotherTable.relativePath, tableName: "users" },
          ]);
          Assert.strictEquals(planned.paths.length, 2);
          Assert.containsAll(planned.paths, [impl, anotherImpl]);
          Assert.equals(
            EntryPoint.planDeclarations(declarations, affectedImpls, path),
            planned,
          );
          Assert.equals(declarations, [spec, table, spec, anotherTable]);
          Assert.equals(affectedImpls, [impl, anotherImpl, impl]);
          Assert.equals(EntryPoint.planDeclarations([spec], [], path), {
            tables: [],
            paths: [impl],
          });
          Assert.equals(EntryPoint.planDeclarations([table], [], path), {
            tables: [{ relativePath: table.relativePath, tableName: "notes" }],
            paths: [],
          });
          expectTypeOf(planned.paths).toEqualTypeOf<
            ReadonlyArray<ImplModulePath>
          >();
        },
      );
    });
  }
});
