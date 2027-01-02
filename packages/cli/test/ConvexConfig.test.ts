import { Assert, Test } from "effect/testing";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { generateComponents } from "@confect/cli/confect/codegen";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import {
  discoverInstalledComponents,
  typeImportPath,
} from "@confect/cli/ConvexConfig";
import { ConvexDirectory } from "@confect/cli/ConvexDirectory";
import { ProjectRoot } from "@confect/cli/ProjectRoot";

const fixturesRoot = `${import.meta.dirname}/fixtures/components`;

const TestLayer = Layer.mergeAll(NodePath.layer, NodeFileSystem.layer);

const directoriesLayer = ({
  confectDirectory,
  convexDirectory,
  projectRoot,
}: {
  confectDirectory: string;
  convexDirectory: string;
  projectRoot: string;
}) =>
  Layer.mergeAll(
    Layer.succeed(
      ConfectDirectory,
      ConfectDirectory.of({
        get: Effect.succeed(confectDirectory),
      }),
    ),
    Layer.succeed(
      ConvexDirectory,
      ConvexDirectory.of({
        get: Effect.succeed(convexDirectory),
      }),
    ),
    Layer.succeed(
      ProjectRoot,
      ProjectRoot.of({
        get: Effect.succeed(projectRoot),
      }),
    ),
  );

export default Test.root("ConvexConfig")(function* () {
  yield* Test.suite({
    label: "discoverInstalledComponents",
    shared: TestLayer,
  })(function* () {
    yield* Test.test(
      "lists npm components by mount name, keeping bare import specifiers",
    )(function* () {
      const path = yield* Path.Path;
      const components = yield* discoverInstalledComponents(
        path.join(fixturesRoot, "bare", "convex", "convex.config.ts"),
        "convex/convex.config.ts",
      );

      Assert.equals(components, [
        {
          name: "secondPool",
          componentDefinitionPath: "@convex-dev/workpool",
        },
        {
          name: "workpool",
          componentDefinitionPath: "@convex-dev/workpool",
        },
      ]);
    });

    yield* Test.test(
      "records locally-defined components as resolved absolute directories",
    )(function* () {
      const path = yield* Path.Path;
      const components = yield* discoverInstalledComponents(
        path.join(fixturesRoot, "local", "convex", "convex.config.ts"),
        "convex/convex.config.ts",
      );

      Assert.strictEquals(components.length, 1);
      const [waitlist] = components;
      Assert.ok(waitlist !== undefined);
      Assert.strictEquals(waitlist.name, "waitlist");
      Assert.strictEquals(
        path.resolve(waitlist.componentDefinitionPath),
        path.resolve(path.join(fixturesRoot, "local", "convex", "waitlist")),
      );

      const importPath = typeImportPath(
        path,
        waitlist.componentDefinitionPath,
        path.join(fixturesRoot, "local", "confect", "_generated"),
      );
      Assert.strictEquals(importPath, "../../convex/waitlist");
    });

    yield* Test.test(
      "discovers a component whose own definition installs other components",
    )(function* () {
      const path = yield* Path.Path;
      const components = yield* discoverInstalledComponents(
        path.join(fixturesRoot, "nested", "convex", "convex.config.ts"),
        "convex/convex.config.ts",
      );

      // The workpool nested inside `test-nested` mounts on that component,
      // not on the app, so it isn't listed.
      Assert.equals(components, [
        { name: "nested", componentDefinitionPath: "test-nested" },
      ]);
    });

    yield* Test.test(
      "fails with a BuildError when the config throws on import",
    )(function* () {
      const path = yield* Path.Path;
      const result = yield* Effect.result(
        discoverInstalledComponents(
          path.join(fixturesRoot, "throwing", "convex", "convex.config.ts"),
          "convex/convex.config.ts",
        ),
      );

      Assert.ok(result._tag === "Failure");
      Assert.strictEquals(result.failure._tag, "ImportFailedError");
    });

    yield* Test.test(
      "fails with InvalidConvexConfigError when a component name is invalid",
    )(function* () {
      const path = yield* Path.Path;
      const result = yield* Effect.result(
        discoverInstalledComponents(
          path.join(fixturesRoot, "badName", "convex", "convex.config.ts"),
          "convex/convex.config.ts",
        ),
      );

      Assert.ok(result._tag === "Failure");
      Assert.ok(result.failure._tag === "InvalidConvexConfigError");
      Assert.includes(result.failure.reason, '"not a valid name"');
    });

    yield* Test.test(
      "fails with InvalidConvexConfigError when the default export is not an app definition",
    )(function* () {
      const path = yield* Path.Path;
      const result = yield* Effect.result(
        discoverInstalledComponents(
          path.join(fixturesRoot, "invalid", "convex", "convex.config.ts"),
          "convex/convex.config.ts",
        ),
      );

      Assert.ok(result._tag === "Failure");
      Assert.strictEquals(result.failure._tag, "InvalidConvexConfigError");
    });

    for (const { body, reason } of [
      {
        body: 'throw new Error("broken app");',
        reason: "exporting the app definition threw",
      },
      {
        body: "return { childComponents: false };",
        reason: "installed components could not be read",
      },
    ]) {
      yield* Test.test(`reports when ${reason}`)(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped();
        const file = path.join(directory, "convex.config.ts");
        yield* fs.writeFileString(
          file,
          `export default { _isRoot: true, export() { ${body} } };`,
        );
        const result = yield* Effect.result(
          discoverInstalledComponents(file, "convex/convex.config.ts"),
        );
        Assert.ok(
          result._tag === "Failure" &&
            result.failure._tag === "InvalidConvexConfigError",
        );
        Assert.includes(result.failure.reason, reason);
      });
    }
  });

  yield* Test.suite({ label: "generateComponents", shared: TestLayer })(
    function* () {
      yield* Test.test(
        "writes a typed registry derived from `app.use(...)` calls",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const confectDirectory = yield* fs.makeTempDirectoryScoped();
        yield* fs.makeDirectory(path.join(confectDirectory, "_generated"));

        const services = yield* Layer.build(
          directoriesLayer({
            confectDirectory,
            convexDirectory: path.join(fixturesRoot, "bare", "convex"),
            projectRoot: path.join(fixturesRoot, "bare"),
          }),
        );
        yield* generateComponents.pipe(Effect.provideContext(services));

        const contents = yield* fs.readFileString(
          path.join(confectDirectory, "_generated", "components.ts"),
        );
        Assert.strictEquals(
          contents,
          `import { componentsGeneric } from "convex/server";

/**
 * Map from installed component names to their typed \`ComponentApi\` function
 * references.
 *
 * @category models
 */
export type Components = {
  "secondPool": import("@convex-dev/workpool/_generated/component.js").ComponentApi<"secondPool">;
  "workpool": import("@convex-dev/workpool/_generated/component.js").ComponentApi<"workpool">;
};

/**
 * Function references for the components installed with \`app.use\` in
 * \`convex/convex.config.ts\`. Select a component by its installed name, then pass a
 * reference to a Convex component API or native context.
 *
 * **Details**
 *
 * The registry is available before Convex code generation. Reading a reference
 * does not invoke the component function.
 *
 * @category references
 */
export const components: Components = componentsGeneric() as any;
`,
        );
      });

      yield* Test.test(
        "writes an empty registry when there is no convex.config.ts",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const confectDirectory = yield* fs.makeTempDirectoryScoped();
        yield* fs.makeDirectory(path.join(confectDirectory, "_generated"));
        const convexDirectory = yield* fs.makeTempDirectoryScoped();

        const services2 = yield* Layer.build(
          directoriesLayer({
            confectDirectory,
            convexDirectory,
            projectRoot: path.dirname(convexDirectory),
          }),
        );
        yield* generateComponents.pipe(Effect.provideContext(services2));

        const contents = yield* fs.readFileString(
          path.join(confectDirectory, "_generated", "components.ts"),
        );
        Assert.strictEquals(
          contents,
          `import { componentsGeneric } from "convex/server";

/**
 * Map from installed component names to their typed \`ComponentApi\` function
 * references.
 *
 * @category models
 */
export type Components = {};

/**
 * Function references for the components installed with \`app.use\` in
 * \`convex/convex.config.ts\`. Select a component by its installed name, then pass a
 * reference to a Convex component API or native context.
 *
 * **Details**
 *
 * The registry is available before Convex code generation. Reading a reference
 * does not invoke the component function.
 *
 * @category references
 */
export const components: Components = componentsGeneric() as any;
`,
        );
      });
    },
  );
});
