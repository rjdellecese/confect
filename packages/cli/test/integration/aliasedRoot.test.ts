import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Project from "./Project";

const success = "Generated files are up-to-date";

const shortName = (root: string) =>
  Effect.flatMap(ChildProcessSpawner, (spawner) =>
    spawner.string(
      ChildProcess.make("cmd.exe", [
        "/d",
        "/c",
        `for %I in (${root}) do @echo %~sI`,
      ]),
    ),
  ).pipe(Effect.map(String.trim));

const symlinked = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "alias-" });
  const alias = path.join(directory, "project");
  yield* fs.symlink(root, alias);
  return alias;
});

const aliasOf = (root: string) =>
  process.platform === "win32" ? shortName(root) : symlinked(root);

layer(Project.layer, { excludeTestServices: true, concurrent: true })(
  "confect run from an aliased project root",
  (it) => {
    it.effect(
      "reports build errors relative to the project",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const alias = yield* aliasOf(project.root);
          expect(alias).not.toBe(project.root);
          yield* project.write("confect/http.ts", "export default ;");
          const once = yield* project.start("codegen", alias);
          const exitCode = yield* once.handle.exitCode;
          yield* once.closed;
          expect(exitCode).toBe(1);
          expect(once.output()).toContain(" http.ts:1:");
          expect(once.output()).not.toContain("../");
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "regenerates after a save",
      () =>
        Effect.gen(function* () {
          const project = yield* Project.make;
          const alias = yield* aliasOf(project.root);
          expect(alias).not.toBe(project.root);
          const watching = yield* project.start("dev", alias);
          yield* watching.waitFor(success);
          yield* project.write("confect/notes.impl.ts", Project.emptyImpl);
          yield* watching.waitFor("does not implement every function");
          yield* project.write("confect/notes.impl.ts", Project.impl);
          yield* watching.waitFor(success);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
