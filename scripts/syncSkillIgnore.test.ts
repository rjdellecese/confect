import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Assert, Test } from "effect/testing";
import { shouldSyncSkillIgnore } from "./manageSkills";
import {
  installedDirectoryName,
  syncSkillIgnore,
  updateManagedBlock,
  vendoredSkillDirectories,
} from "./syncSkillIgnore";

const Json = Schema.fromJsonString(Schema.Unknown);

export default Test.root("syncSkillIgnore")(function* () {
  yield* Test.test("derives sorted installed directories from the lock")(
    function* () {
      const lock = Schema.encodeResult(Json)({
        version: 1,
        skills: {
          zed: {},
          "Convex Best Practices": {},
          effect: {},
        },
      }).pipe(Result.getOrThrow);

      const directories = yield* vendoredSkillDirectories(lock);
      Assert.equals(directories, ["convex-best-practices", "effect", "zed"]);
      Assert.strictEquals(
        installedDirectoryName("../Unsafe Skill"),
        "unsafe-skill",
      );
    },
  );

  yield* Test.test(
    "rejects malformed, unsupported, and colliding lock entries",
  )(function* () {
    const malformed = yield* vendoredSkillDirectories("{").pipe(Effect.flip);
    Assert.match(malformed.message, /Could not parse skills-lock\.json/u);

    const unsupported = yield* vendoredSkillDirectories(
      '{"version":2,"skills":{}}',
    ).pipe(Effect.flip);
    Assert.match(unsupported.message, /Unsupported skills-lock\.json version/u);

    const collision = yield* vendoredSkillDirectories(
      Schema.encodeResult(Json)({
        version: 1,
        skills: { "same skill": {}, "same-skill": {} },
      }).pipe(Result.getOrThrow),
    ).pipe(Effect.flip);
    Assert.match(collision.message, /same installed directory/u);
  });

  yield* Test.test("replaces only the managed ignore block")(function* () {
    const current = Array.join(
      [
        "dist/",
        "# skills-lock:start",
        ".agents/skills/old/",
        "# skills-lock:end",
        "coverage/",
        "",
      ],
      "\n",
    );
    const block = Array.join(
      [
        "# skills-lock:start",
        "# Generated",
        ".agents/skills/effect/",
        "# skills-lock:end",
      ],
      "\n",
    );

    const updatedIgnore = yield* updateManagedBlock(current, block);
    Assert.strictEquals(
      updatedIgnore,
      Array.join(["dist/", block, "coverage/", ""], "\n"),
    );
  });

  yield* Test.suite({ label: "syncSkillIgnore", shared: NodeServices.layer })(
    function* () {
      yield* Test.test("writes generated output and detects later drift")(
        function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const cwd = yield* fs.makeTempDirectoryScoped({
            prefix: "confect-skill-ignore-",
          });
          const lockPath = path.join(cwd, "skills-lock.json");
          const ignorePath = path.join(cwd, ".ignore");
          yield* fs.writeFileString(
            lockPath,
            Schema.encodeResult(Json)({
              version: 1,
              skills: { effect: {} },
            }).pipe(Result.getOrThrow),
          );
          yield* fs.writeFileString(ignorePath, "dist/\n");

          yield* syncSkillIgnore({ cwd });
          const generatedIgnore = yield* fs.readFileString(ignorePath);
          Assert.match(
            generatedIgnore,
            /dist\/\n\n# skills-lock:start\n[\s\S]*\.agents\/skills\/effect\/\n# skills-lock:end\n/u,
          );
          yield* syncSkillIgnore({ check: true, cwd });

          yield* fs.writeFileString(
            lockPath,
            Schema.encodeResult(Json)({
              version: 1,
              skills: { effect: {}, etest: {} },
            }).pipe(Result.getOrThrow),
          );
          const drift = yield* syncSkillIgnore({ check: true, cwd }).pipe(
            Effect.flip,
          );
          Assert.match(drift.message, /pnpm skills:sync-ignore/u);
        },
      );
    },
  );

  yield* Test.fn("recognizes every mutating skills command alias")(() => {
    for (const command of [
      "add",
      "a",
      "install",
      "i",
      "remove",
      "rm",
      "r",
      "update",
      "upgrade",
      "experimental_install",
      "experimental_sync",
    ]) {
      Assert.isTrue(shouldSyncSkillIgnore(command));
    }
    Assert.isFalse(shouldSyncSkillIgnore("list"));
    Assert.isFalse(shouldSyncSkillIgnore(undefined));
  });
});
