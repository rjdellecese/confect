import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Assert, Test } from "effect/testing";
import { clean } from "./clean";

export default Test.root({ label: "clean", shared: NodeServices.layer })(
  function* () {
    yield* Test.test(
      "removes files and nested directories and tolerates missing targets",
    )(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped();
      const nested = path.join(directory, "nested");
      const file = path.join(directory, "file.txt");
      const kept = path.join(directory, "kept.txt");
      const missing = path.join(directory, "missing");
      yield* fs.makeDirectory(nested);
      yield* fs.writeFileString(path.join(nested, "child.txt"), "child");
      yield* fs.writeFileString(file, "file");
      yield* fs.writeFileString(kept, "kept");
      const targets = [nested, file, missing];
      yield* clean(targets);
      Assert.equals(targets, [nested, file, missing]);
      const nestedExists = yield* fs.exists(nested);
      Assert.isFalse(nestedExists);
      const fileExists = yield* fs.exists(file);
      Assert.isFalse(fileExists);
      const missingExists = yield* fs.exists(missing);
      Assert.isFalse(missingExists);
      const keptText = yield* fs.readFileString(kept);
      Assert.strictEquals(keptText, "kept");
      yield* clean([]);
    });
  },
);
