import { Assert, Test } from "effect/testing";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PackageSelfReference from "@confect/cli/PackageSelfReference";

export default Test.root("PackageSelfReference")(function* () {
  yield* Test.suite({
    label: "PackageSelfReference",
    shared: NodeServices.layer,
  })(function* () {
    yield* Test.test(
      "matches the nearest exported name and stops at a nested package boundary",
    )(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(path.join(root, "nested"));
      yield* fs.makeDirectory(path.join(root, "boundary"));
      yield* fs.writeFileString(
        path.join(root, "package.json"),
        '{"name":"@fixture/backend.v1","exports":{"./*":"./*.ts"}}',
      );
      yield* fs.writeFileString(
        path.join(root, "boundary/package.json"),
        '{"name":"@fixture/nested"}',
      );
      const found = yield* PackageSelfReference.discover(
        path.join(root, "nested"),
      );
      Assert.ok(found._tag === "Some");
      Assert.strictEquals(found.value, "@fixture/backend.v1");
      Assert.strictEquals(
        PackageSelfReference.pattern(found.value).test("@fixture/backend.v1"),
        true,
      );
      Assert.strictEquals(
        PackageSelfReference.pattern(found.value).test(
          "@fixture/backend.v1/leaf",
        ),
        true,
      );
      Assert.strictEquals(
        PackageSelfReference.pattern(found.value).test("@fixture/backendXv1"),
        false,
      );
      Assert.strictEquals(
        PackageSelfReference.pattern(found.value).test(
          "@fixture/backend.v1-extra",
        ),
        false,
      );
      const actual = yield* PackageSelfReference.discover(
        path.join(root, "boundary"),
      );
      Assert.equals(actual, Option.none());
    });

    for (const metadata of [
      "{}",
      '{"name":"fixture"}',
      '{"exports":{}}',
      '{"name":"fixture","exports":null}',
      '{"name":"","exports":{}}',
    ]) {
      yield* Test.test(`does not invent a self-reference for ${metadata}`)(
        function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped();
          yield* fs.writeFileString(path.join(root, "package.json"), metadata);
          const actual2 = yield* PackageSelfReference.discover(root);
          Assert.equals(actual2, Option.none());
        },
      );
    }

    for (const metadata of ["{", '{"name":42,"exports":{}}']) {
      yield* Test.test(
        `reports malformed nearest package metadata instead of falling through: ${metadata}`,
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(path.join(root, "package.json"), metadata);
        const actual3 = yield* Effect.flip(PackageSelfReference.discover(root));
        Assert.hasTag(actual3, "BundlerError");
      });
    }
  });
});
