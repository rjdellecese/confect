import { removePathIfExists, writeFileString } from "@confect/cli/utils";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const cycles = Number(process.env.CLI_MUTATION_PROBE_CYCLES ?? "1500");

const count = (tally: Record<string, number>, key: string) => {
  tally[key] = (tally[key] ?? 0) + 1;
};

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "CLI mutation probe (temporary, not for merge)",
  (it) => {
    it.effect.each([1, 2, 3])(
      "counts refused CLI mutations of a generated file esbuild watches (%i)",
      (consumer) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("Generated files are up-to-date");
          const wrapper = path.join(
            project.root,
            "confect/_generated/tables/probe.ts",
          );
          const directory = path.join(project.root, "confect/_generated/probe");
          const nested = path.join(directory, "value.ts");
          yield* fs.writeFileString(wrapper, "export default 0;\n");
          yield* fs.makeDirectory(directory);
          yield* fs.writeFileString(nested, "export default 0;\n");
          yield* project.write(
            "confect/notes.impl.ts",
            `import probe from "./_generated/tables/probe";\nimport nested from "./_generated/probe/value";\n${Project.impl}\nexport const seen = [probe, nested];\n`,
          );
          yield* watching.waitFor("Generated files are up-to-date");
          const removeFile: Record<string, number> = {};
          const overwrite: Record<string, number> = {};
          const create: Record<string, number> = {};
          const removeDirectory: Record<string, number> = {};
          const settle = <A>(
            tally: Record<string, number>,
            change: Effect.Effect<A, unknown, FileSystem.FileSystem>,
          ) =>
            Effect.gen(function* () {
              let attempts = 0;
              while (true) {
                attempts++;
                const result = yield* change.pipe(Effect.result);
                if (result._tag === "Success") {
                  break;
                }
                const failure = result.failure as {
                  readonly reason?: { readonly _tag?: string };
                };
                count(
                  tally,
                  `${attempts === 1 ? "first" : "retry"}:${failure.reason?._tag ?? String(result.failure)}`,
                );
                if (attempts > 100) {
                  count(tally, "exhausted");
                  break;
                }
                yield* Effect.sleep("10 millis");
              }
            });
          for (let cycle = 1; cycle <= cycles; cycle++) {
            yield* settle(
              overwrite,
              writeFileString(wrapper, `export default ${cycle};\n`),
            );
            yield* Effect.sleep(yield* Random.nextIntBetween(0, 120));
            yield* settle(removeFile, removePathIfExists(wrapper));
            yield* settle(
              create,
              writeFileString(wrapper, `export default -${cycle};\n`),
            );
            yield* settle(
              overwrite,
              writeFileString(nested, `export default ${cycle};\n`),
            );
            yield* Effect.sleep(yield* Random.nextIntBetween(0, 60));
            yield* settle(
              removeDirectory,
              fs.remove(directory, { recursive: true }),
            );
            yield* settle(
              create,
              fs
                .makeDirectory(directory)
                .pipe(
                  Effect.andThen(
                    writeFileString(nested, `export default -${cycle};\n`),
                  ),
                ),
            );
          }
          process.stderr.write(
            `CLI_MUTATION_PROBE platform=${process.platform} consumer=${consumer} cycles=${cycles} removeFile=${JSON.stringify(removeFile)} overwrite=${JSON.stringify(overwrite)} create=${JSON.stringify(create)} removeDirectory=${JSON.stringify(removeDirectory)}\n`,
          );
        }).pipe(Effect.scoped),
      { timeout: 1_500_000 },
    );
  },
);
