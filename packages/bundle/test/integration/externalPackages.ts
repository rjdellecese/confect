import * as NodeModule from "node:module";
import * as Effect from "effect/Effect";
import { Path } from "effect/Path";
import * as Record from "effect/Record";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

const packageFiles = {
  "package.json": `{
    "type":"module",
    "dependencies":{
      "convex":"1.51.2","@fixture/main":"^1.0.0","shared":"^2","unused":"1",
      "required":"*","elided":"*","buffer":"^6","events":"*","server-only":"*",
      "nested":"*","mismatch":"*","isolate-only":"*","ordinary":"*",
      "workspace-pkg":"workspace:*","linked":"link:../linked","local-file":"file:./dir",
      "portal-pkg":"portal:../foo","repo":"git+https://example.invalid/repo",
      "tarball":"https://example.invalid/name.tgz"
    },
    "devDependencies":{"dev-only":"*"},
    "peerDependencies":{"peer":"~2.1.0"},
    "optionalDependencies":{"optional":"^3","absent":"*"}
  }`,
  "convex/convex.config.ts": `import { defineApp } from "convex/server"; export default defineApp();`,
  "convex/isolated.ts": `import { queryGeneric } from "convex/server";
    import "server-only";
    import value from "isolate-only";
    export const read = queryGeneric({ handler:()=>value });`,
  "convex/runtime.ts": `"use node";
    import "server-only";
    import { actionGeneric } from "convex/server";
    import { basename } from "node:path";
    import { join } from "path";
    import main from "@fixture/main/subpath";
    import nested from "nested";
    import linked from "linked";
    import local from "local-file";
    import foo from "portal-pkg";
    import repo from "repo";
    import tar from "tarball";
    import workspace from "workspace-pkg";
    import privateValue from "undeclared";
    import common from "common";
    import buffer from "buffer/";
    import events from "events";
    import "elided";
    export const run = actionGeneric({handler: async () => [
      main,nested,linked,local,foo,repo,tar,workspace,privateValue,common,buffer,events,
      basename(join("a","b")),(await import("dev-only")).default
    ]});`,
  "node_modules/.pnpm/main@1.4.0/node_modules/@fixture/main/package.json": `{
    "name":"@fixture/main","version":"1.4.0","type":"module","exports":{"./subpath":"./value.js"},
    "peerDependencies":{"peer":"*","not-declared":"*"},
    "peerDependenciesMeta":{"peer":{"optional":true}},
    "optionalDependencies":{"absent":"*"},"dependencies":{"ordinary":"*"}
  }`,
  "node_modules/.pnpm/main@1.4.0/node_modules/@fixture/main/value.js": `export default "main-bundled";`,
  "node_modules/peer/package.json": `{"name":"peer","version":"2.1.5","optionalDependencies":{"optional":"*"}}`,
  "node_modules/optional/package.json": `{"name":"optional","version":"3.2.1","peerDependencies":{"@fixture/main":"*"}}`,
  "node_modules/nested/package.json": `{"name":"nested","version":"1.0.0","type":"module","main":"index.js"}`,
  "node_modules/nested/index.js": `import value from "mismatch";import absent from "absent";import shared from "shared";export default [value,absent,shared];`,
  "node_modules/nested/node_modules/absent/package.json": `{"name":"absent","version":"2.0.0","type":"module","main":"index.js"}`,
  "node_modules/nested/node_modules/absent/index.js": `export default "nested-only";`,
  "node_modules/common/package.json": `{"name":"common","version":"1.0.0","type":"commonjs","main":"index.js"}`,
  "node_modules/common/index.js": `module.exports = require("required");`,
  "node_modules/elided/package.json": `{"name":"elided","version":"1.0.0","sideEffects":false,"main":"index.js"}`,
  "node_modules/elided/index.js": `module.exports = "elided";`,
  "node_modules/server-only/package.json": `{"name":"server-only","version":"0.0.1","type":"module","main":"index.js"}`,
  "node_modules/server-only/index.js": `throw new Error("marker-should-not-run");`,
  "node_modules/nested/node_modules/mismatch/package.json": `{"name":"mismatch","version":"2.0.0","type":"module","main":"index.js"}`,
  "node_modules/nested/node_modules/mismatch/index.js": `export default "nested-install";`,
  "node_modules/unused/package.json": `{"name":"unused"}`,
};

export const fixture = Effect.gen(function* () {
  const project = yield* ProjectFixture.make;
  const { fileSystem, writeFile, absolutePath } = project;
  const path = yield* Path;
  for (const [name, source] of Record.toEntries(packageFiles)) {
    yield* writeFile(name, source);
  }
  for (const name of [
    "shared",
    "required",
    "buffer",
    "events",
    "mismatch",
    "dev-only",
    "isolate-only",
    "ordinary",
    "undeclared",
    "not-declared",
    "workspace-pkg",
    "linked",
    "local-file",
    "portal-pkg",
    "repo",
    "tarball",
  ]) {
    yield* writeFile(
      `node_modules/${name}/package.json`,
      `{"name":"${name}","version":"1.0.0","type":"module","main":"index.js"}`,
    );
    yield* writeFile(
      `node_modules/${name}/index.js`,
      `export default "${name}-bundled";`,
    );
  }
  const convex = NodeModule.createRequire(import.meta.url).resolve(
    "convex/package.json",
  );
  yield* fileSystem.symlink(
    path.dirname(convex),
    absolutePath("node_modules/convex"),
  );
  yield* fileSystem.makeDirectory(absolutePath("node_modules/@fixture"));
  yield* fileSystem.symlink(
    absolutePath("node_modules/shared"),
    absolutePath("node_modules/nested/node_modules/shared"),
  );
  yield* fileSystem.symlink(
    absolutePath("node_modules/.pnpm/main@1.4.0/node_modules/@fixture/main"),
    absolutePath("node_modules/@fixture/main"),
  );
  return project;
});

export const cases = [
  { allowed: [], expected: [] },
  {
    allowed: [
      "@fixture/main",
      "dev-only",
      "optional",
      "absent",
      "mismatch",
      "undeclared",
      "server-only",
      "shared",
      "required",
      "convex",
    ],
    expected: [
      "@fixture/main@1.4.0",
      "dev-only@1.0.0",
      "required@1.0.0",
      "shared@1.0.0",
    ],
  },
  {
    allowed: [
      "@fixture/main",
      "peer",
      "optional",
      "ordinary",
      "mismatch",
      "absent",
    ],
    expected: ["@fixture/main@1.4.0", "optional@3.2.1", "peer@2.1.5"],
  },
  {
    allowed: ["*"],
    expected: [
      "@fixture/main@1.4.0",
      "buffer@1.0.0",
      "dev-only@1.0.0",
      "elided@1.0.0",
      "events@1.0.0",
      "nested@1.0.0",
      "optional@3.2.1",
      "peer@2.1.5",
      "required@1.0.0",
    ],
  },
];
