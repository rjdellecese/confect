import { Assert, Test } from "effect/testing";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Layer from "effect/Layer";

const TestLayer = Layer.mergeAll(NodePath.layer, NodeFileSystem.layer);

export default Test.root("importIsolation")(function* () {
  yield* Test.suite({ label: "import isolation", layer: TestLayer })(
    function* () {
      yield* Test.test("group registry imports only its leaf impl")(
        function* () {
          const path = yield* Path.Path;
          const fs = yield* FileSystem.FileSystem;
          const fixtureRoot = path.join(
            import.meta.dirname,
            "mock-backend/fixtures/confect/_generated/registeredFunctions/groups/notes.ts",
          );
          const contents = yield* fs.readFileString(fixtureRoot);
          Assert.includes(contents, "groups/notes.impl");
          Assert.notIncludes(contents, "groups/random.impl");
          Assert.notIncludes(contents, "impl.ts");
        },
      );

      yield* Test.test(
        "group registry never imports an aggregate schema, api or spec at runtime",
      )(function* () {
        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;
        const registry = path.join(
          import.meta.dirname,
          "mock-backend/fixtures/confect/_generated/registeredFunctions/groups/notes.ts",
        );
        const contents = yield* fs.readFileString(registry);
        Assert.notMatch(
          contents,
          /^import (?!type\b).* from "[^"]*\/(schema|convexSchema|api|nodeApi|spec)";$/m,
        );
        // The group's own leaf spec is referenced type-only, so it is erased
        // at transpile time (and the project-wide assembled spec is not used).
        Assert.includes(
          contents,
          'typeof import("../../../groups/notes.spec")["default"]',
        );
      });
    },
  );
});
