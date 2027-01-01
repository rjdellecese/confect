import { createRequire } from "node:module";
import { Assert, Test, TestSnapshot } from "effect/testing";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const entries = [
  "server.ts",
  "services.ts",
  "docs.ts",
  "refs.ts",
  "schema.ts",
  "spec.ts",
  "tableNames.ts",
];

class DeclarationEmit extends Context.Service<
  DeclarationEmit,
  Readonly<Record<string, string>>
>()("@confect/server/test/mock-backend/declarationEmit.test/DeclarationEmit") {}

/**
 * Drives the Effect-enabled `tsrs` over a generated project and reads its
 * declarations. Launching the CLI with Node avoids platform-specific shell
 * shims and uses the same compiler as the package builds.
 */
const emitDeclarations = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner;

  const packageRoot = path.resolve(import.meta.dirname, "../..");
  const generated = path.resolve(
    import.meta.dirname,
    "fixtures/confect/_generated",
  );

  const workDir = yield* fs.makeTempDirectoryScoped();
  const outDir = path.join(workDir, "out");
  const configPath = path.join(workDir, "tsconfig.json");

  const config = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown),
  )({
    extends: path.join(packageRoot, "tsconfig.json"),
    compilerOptions: {
      noEmit: false,
      emitDeclarationOnly: true,
      declaration: true,
      declarationMap: false,
      sourceMap: false,
      rootDir: packageRoot,
      outDir,
      // Oxlint owns Effect diagnostics; declaration emit should report only
      // TypeScript diagnostics on the stream asserted below.
      plugins: [{ name: "@effect/language-service", diagnostics: false }],
    },
    files: Array.map(entries, (entry) => path.join(generated, entry)),
  });

  yield* fs.writeFileString(configPath, config);

  const effectTsgo = path.dirname(
    createRequire(import.meta.url).resolve("@effect/tsgo/package.json"),
  );

  const compiler = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [
      path.join(effectTsgo, "dist", "effect-tsgo.cjs"),
      "tsrs",
      "--project",
      configPath,
      "--pretty",
      "false",
    ]),
  );

  const diagnostics = yield* compiler.all.pipe(
    Stream.decodeText(),
    Stream.mkString,
  );
  const exitCode = yield* compiler.exitCode;
  Assert.strictEquals(exitCode, 0, diagnostics);
  Assert.strictEquals(diagnostics, "");

  const declarationPath = (entry: string) =>
    path.join(
      outDir,
      path.relative(
        packageRoot,
        path.join(generated, String.replace(/\.ts$/, ".d.ts")(entry)),
      ),
    );

  return yield* Effect.forEach(
    entries,
    (entry) =>
      fs
        .readFileString(declarationPath(entry))
        .pipe(Effect.map((declaration) => [entry, declaration] as const)),
    { concurrency: 1 },
  ).pipe(Effect.map(Record.fromEntries));
});

const TestLayer = emitDeclarations.pipe(
  Layer.effect(DeclarationEmit),
  Layer.provide(NodeServices.layer),
);

export default Test.root("declarationEmit")(function* () {
  yield* Test.suite({
    label: "declaration emit",
    shared: TestLayer,
    timeout: "120 seconds",
  })(function* () {
    yield* Test.test("emits the bound server builders and literal table names")(
      function* () {
        const declarations = yield* DeclarationEmit;
        Assert.includes(
          declarations["server.ts"],
          "declare const FunctionImpl:",
        );
        Assert.includes(
          declarations["server.ts"],
          "declare const MiddlewareImpl:",
        );
        Assert.includes(
          declarations["tableNames.ts"],
          'readonly ["commitLog", "events", "notes", "parcels", "tags", "users"]',
        );
      },
    );
    yield* Test.test("services.d.ts prints public types by name")(function* () {
      const declarations = yield* DeclarationEmit;
      yield* TestSnapshot.check(declarations["services.ts"], {
        file: "services.d.ts.snap",
      });
    });

    yield* Test.test(
      "docs.d.ts emits non-object (union) document types without error",
    )(function* () {
      const declarations = yield* DeclarationEmit;
      Assert.includes(
        declarations["docs.ts"],
        'export type EventsDoc = Document.Document<typeof schemaDefinition, "events">;',
      );
    });

    for (const entry of ["refs.ts", "schema.ts", "spec.ts"]) {
      yield* Test.test(`${entry} emits a declaration without TS7056`)(
        function* () {
          const declarations = yield* DeclarationEmit;
          yield* TestSnapshot.check(declarations[entry], {
            file: String.replace(/\.ts$/, ".d.ts.snap")(entry),
          });
        },
      );
    }
  });
});
