import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { Assert } from "effect/testing";
import { createRequire } from "node:module";

const manifestPath = createRequire(import.meta.url).resolve(
  "oxlint/package.json",
);
const Manifest = Schema.fromJsonString(
  Schema.Struct({ bin: Schema.Struct({ oxlint: Schema.String }) }),
);
const Output = Schema.fromJsonString(
  Schema.Struct({
    number_of_files: Schema.Finite,
    diagnostics: Schema.Array(
      Schema.Struct({
        filename: Schema.String,
        code: Schema.String,
        message: Schema.String,
      }),
    ),
  }),
);

interface Fixture {
  readonly name: string;
  readonly code: string;
  readonly filename?: string;
}

interface Snapshot {
  readonly messages: ReadonlyArray<string>;
  readonly text: string;
}

export class LintResults extends Context.Service<
  LintResults,
  Record.ReadonlyRecord<string, ReadonlyArray<Snapshot>>
>()("confect-oxlint-rules/test/lintFixtures/LintResults") {}

export const lintFixtures = (
  rule: string,
  fixtures: ReadonlyArray<Fixture>,
  passes: ReadonlyArray<"lint" | "fix">,
) =>
  Layer.effect(
    LintResults,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const root = path.resolve(import.meta.dirname, "../../..");
      const manifest = yield* fs
        .readFileString(manifestPath)
        .pipe(Effect.flatMap(Schema.decodeEffect(Manifest)));
      const oxlint = path.resolve(
        path.dirname(manifestPath),
        manifest.bin.oxlint,
      );
      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "confect-oxlint-",
      });
      const config = path.join(directory, "config.json");
      const configText = yield* Schema.encodeEffect(
        Schema.fromJsonString(Schema.Unknown),
      )({
        jsPlugins: [path.join(root, "tools/oxlint-rules/src/index.ts")],
        categories: { correctness: "off" },
        rules: { [`confect/${rule}`]: "error" },
      });
      yield* fs.writeFileString(config, configText);
      Assert.strictEquals(
        new Set(Array.map(fixtures, ({ name }) => name)).size,
        fixtures.length,
      );
      const files = yield* Effect.forEach(
        fixtures,
        (fixture, index) =>
          Effect.gen(function* () {
            const file = path.join(
              directory,
              String(index),
              fixture.filename ?? "fixture.ts",
            );
            yield* fs.makeDirectory(path.dirname(file), { recursive: true });
            yield* fs.writeFileString(file, fixture.code);
            return file;
          }),
        { concurrency: "unbounded" },
      );

      const snapshots = yield* Effect.forEach(
        passes,
        (pass) =>
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(
                process.execPath,
                [
                  oxlint,
                  "--config",
                  config,
                  "--format",
                  "json",
                  ...(pass === "fix" ? ["--fix"] : []),
                  ...files,
                ],
                { cwd: root, stdin: "ignore" },
              ),
            );
            const result = yield* Effect.all(
              {
                status: handle.exitCode,
                stdout: handle.stdout.pipe(
                  Stream.decodeText(),
                  Stream.mkString,
                ),
                stderr: handle.stderr.pipe(
                  Stream.decodeText(),
                  Stream.mkString,
                ),
              },
              { concurrency: "unbounded" },
            );
            Assert.strictEquals(result.stderr, "");
            const output = yield* Schema.decodeEffect(Output)(result.stdout);
            Assert.strictEquals(output.number_of_files, files.length);
            Assert.strictEquals(
              result.status,
              output.diagnostics.length === 0 ? 0 : 1,
            );
            const byFile = Array.groupBy(output.diagnostics, (diagnostic) => {
              const file = path.resolve(root, diagnostic.filename);
              Assert.contains(files, file);
              Assert.strictEquals(diagnostic.code, `confect(${rule})`);
              return file;
            });
            return yield* Effect.forEach(
              files,
              (file) =>
                Effect.map(fs.readFileString(file), (text) => ({
                  messages: Array.map(
                    byFile[file] ?? [],
                    ({ message }) => message,
                  ),
                  text,
                })),
              { concurrency: "unbounded" },
            );
          }),
        { concurrency: 1 },
      );
      return Record.fromEntries(
        Array.map(fixtures, ({ name }, index) => [
          name,
          Array.map(snapshots, (pass) => pass[index]),
        ]),
      );
    }),
  ).pipe(Layer.provide(NodeServices.layer));
