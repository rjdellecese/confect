import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { Assert, Test } from "effect/testing";
import config from "../oxlint.config";
import effectPolicy from "../tsconfig.effect.json" with { type: "json" };

const require = createRequire(import.meta.url);
const tsgoManifest = pathToFileURL(
  require.resolve("@effect/tsgo/package.json"),
);

export default Test.root("effectLint")(function* () {
  yield* Test.test(
    "enables every installed Effect rule except the explicit policy opt-outs",
  )(function* () {
    const disabledRules: ReadonlyArray<string> = [
      "effecttsgo/api-stability-leak",
      "effecttsgo/missing-pipeable-signature",
      "effecttsgo/unstable-api-usage",
    ];
    const schema: unknown = require(
      fileURLToPath(new URL("oxlint-schema.json", tsgoManifest)),
    );
    const declared = yield* Schema.decodeUnknownEffect(
      Schema.Struct({
        definitions: Schema.Struct({
          DummyRuleMap: Schema.Struct({
            properties: Schema.Record(Schema.String, Schema.Unknown),
          }),
        }),
      }),
    )(schema);
    const effectRules = Array.filter(
      Record.keys(declared.definitions.DummyRuleMap.properties),
      String.startsWith("effecttsgo/"),
    );
    Assert.greaterThan(effectRules.length, 0);
    const configuredRules: Readonly<Record<string, unknown>> = config.rules;
    for (const rule of effectRules) {
      Assert.strictEquals(
        configuredRules[rule],
        Array.contains(disabledRules, rule) ? "off" : "error",
        rule,
      );
    }
    for (const override of config.overrides) {
      const rules: Readonly<Record<string, unknown>> = override.rules;
      for (const rule of Array.filter(effectRules, (name) => name in rules)) {
        Assert.strictEquals(
          rules[rule],
          Array.contains(disabledRules, rule) ? "off" : "error",
          rule,
        );
      }
    }
  });

  yield* Test.fn(
    "disables compiler diagnostics without per-export unstable API grants",
  )(() => {
    for (const plugin of effectPolicy.compilerOptions.plugins) {
      Assert.isFalse(plugin.diagnostics);
      Assert.notHasProperty(plugin, "allowedUnstableApis");
    }
  });

  yield* Test.fn(
    "requires brands on schema classes but not on errors, which carry runtime markers",
  )(() => {
    for (const plugin of effectPolicy.compilerOptions.plugins) {
      Assert.equals(plugin.brandedSchemaClasses, [
        "Class",
        "TaggedClass",
        "Opaque",
      ]);
    }
  });

  yield* Test.suite({ label: "effectLint", shared: NodeServices.layer })(
    function* () {
      yield* Test.test("allows unstable APIs without per-export grants")(
        function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner;
          const repository = path.resolve(import.meta.dirname, "..");
          const directory = yield* fs.makeTempDirectoryScoped({
            directory: repository,
            prefix: "effect-policy-",
          });
          const fixture = path.join(directory, "probe.ts");
          const tsconfig = yield* Schema.encodeEffect(
            Schema.fromJsonString(Schema.Unknown),
          )({
            extends: path.join(repository, "tsconfig.effect.json"),
            compilerOptions: {
              module: "ESNext",
              moduleResolution: "Bundler",
              target: "ESNext",
              skipLibCheck: true,
            },
            files: ["probe.ts"],
          });
          yield* fs.writeFileString(
            path.join(directory, "tsconfig.json"),
            tsconfig,
          );
          yield* fs.writeFileString(
            fixture,
            `import * as HttpClientRequest from "effect/http/HttpClientRequest";
void HttpClientRequest.get("https://example.com");
void HttpClientRequest.put("https://example.com");
`,
          );
          const child = yield* spawner.spawn(
            ChildProcess.make(process.execPath, [
              fileURLToPath(new URL("dist/effect-tsgo.cjs", tsgoManifest)),
              "--tsrs-lint",
              "oxlint",
              "--config",
              path.join(repository, "oxlint.config.ts"),
              "--format",
              "json",
              fixture,
            ]),
          );
          const output = yield* child.stdout.pipe(
            Stream.decodeText(),
            Stream.mkString,
          );
          const exitCode = yield* child.exitCode;
          const report = yield* Schema.decodeEffect(
            Schema.fromJsonString(
              Schema.Struct({
                diagnostics: Schema.Array(
                  Schema.Struct({
                    code: Schema.String,
                    message: Schema.String,
                  }),
                ),
              }),
            ),
          )(output);
          Assert.strictEquals<number>(exitCode, 0);
          Assert.strictEquals(report.diagnostics.length, 0);
        },
      );
    },
  );
});
