import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Project from "./Project";
import * as InProcessDev from "./InProcessDev";

const cycles = Number(process.env.REMOVAL_PROBE_CYCLES ?? "1500");

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "removal probe (temporary, not for merge)",
  (it) => {
    it.effect.each([1, 2, 3])(
      "counts refusals when deleting a watched input (%i)",
      (consumer) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          const shared = path.join(project.root, "shared.ts");
          yield* project.write("shared.ts", "export const version = 0;\n");
          yield* project.write(
            "confect/notes.impl.ts",
            `import { version } from "../shared";\n${Project.impl}\nexport const seen = version;\n`,
          );
          const watching = yield* InProcessDev.start(project);
          yield* watching.waitFor("Generated files are up-to-date");
          let refusedFirstAttempt = 0;
          let exhausted = 0;
          let maxAttempts = 1;
          const tags: Record<string, number> = {};
          for (let cycle = 1; cycle <= cycles; cycle++) {
            yield* project.write(
              "shared.ts",
              `export const version = ${cycle};\n`,
            );
            yield* Effect.sleep(yield* Random.nextIntBetween(0, 120));
            let attempts = 0;
            while (true) {
              attempts++;
              const result = yield* fs.remove(shared).pipe(Effect.result);
              if (result._tag === "Success") {
                break;
              }
              const tag = result.failure.reason._tag;
              if (tag !== "Busy" && tag !== "PermissionDenied") {
                return yield* result.failure;
              }
              tags[tag] = (tags[tag] ?? 0) + 1;
              if (attempts === 1) {
                refusedFirstAttempt++;
              }
              if (attempts > 100) {
                exhausted++;
                break;
              }
              yield* Effect.sleep("10 millis");
            }
            maxAttempts = Math.max(maxAttempts, attempts);
          }
          process.stderr.write(
            `REMOVAL_PROBE platform=${process.platform} consumer=${consumer} cycles=${cycles} refusedFirstAttempt=${refusedFirstAttempt} exhaustedRetryBudget=${exhausted} maxAttempts=${maxAttempts} tags=${JSON.stringify(tags)}\n`,
          );
        }).pipe(Effect.scoped),
      { timeout: 900_000 },
    );
  },
);
