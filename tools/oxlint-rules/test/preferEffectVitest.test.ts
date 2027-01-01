import * as Record from "effect/Record";
import { Assert, Test } from "effect/testing";
import confectPlugin from "../src/index.ts";
import { LintResults, lintFixtures } from "./lintFixtures.ts";

const fixtures = [
  {
    name: "reports a named test import",
    code: 'import { test as check } from "vitest";',
    reported: 1,
  },
  {
    name: "reports a bare import",
    code: 'import "vitest";',
    reported: 1,
  },
  {
    name: "reports imports from @effect/vitest",
    code: 'import { test } from "@effect/vitest";',
    reported: 1,
  },
  {
    name: "allows imports from effect/testing",
    code: 'import { Assert, Test } from "effect/testing";',
    reported: 0,
  },
  {
    name: "ignores vitest subpath imports",
    code: 'import { defineConfig } from "vitest/config";',
    reported: 0,
  },
  {
    name: "ignores unrelated imports",
    code: 'import * as Effect from "effect/Effect";',
    reported: 0,
  },
  {
    name: "reports importing only vi from vitest",
    code: 'import { vi } from "vitest";',
    reported: 1,
  },
  {
    name: "reports mixed imports without changing them",
    code: 'import { describe, vi } from "vitest";',
    reported: 1,
  },
  {
    name: "reports a namespace import",
    code: 'import * as Vitest from "vitest";',
    reported: 1,
  },
  {
    name: "rewrites a type assertion import",
    code: 'import { expectTypeOf } from "vitest";',
    output: 'import { expectTypeOf } from "expect-type";',
    reported: 1,
  },
  {
    name: "rewrites a renamed type assertion import",
    code: 'import { expectTypeOf as check } from "@effect/vitest";',
    output: 'import { expectTypeOf as check } from "expect-type";',
    reported: 1,
  },
  {
    name: "does not partially rewrite a type assertion import",
    code: 'import { expectTypeOf, expect } from "vitest";',
    reported: 1,
  },
];

export default Test.root("preferEffectTesting")(function* () {
  yield* Test.suite({
    label: "prefer-effect-testing",
    shared: lintFixtures("prefer-effect-testing", fixtures, ["lint", "fix"]),
  })(function* () {
    for (const { name, code, output, reported } of fixtures) {
      yield* Test.test(name)(function* () {
        const results = yield* LintResults;
        const [before, fixed] = results[name];
        Assert.strictEquals(before.messages.length, reported);
        for (const message of before.messages) {
          Assert.includes(message, '"effect/testing"');
        }
        Assert.strictEquals(fixed.text, output ?? code);
        Assert.equals(
          fixed.messages,
          output === undefined ? before.messages : [],
        );
      });
    }
  });

  yield* Test.suite("plugin")(function* () {
    yield* Test.fn("registers the rule under the confect namespace")(() => {
      Assert.strictEquals(confectPlugin.meta.name, "confect");
      Assert.equals(Record.keys(confectPlugin.rules), [
        "effect-module-import-name",
        "no-schema-codec-wrappers",
        "prefer-effect-testing",
        "prefer-test-each",
        "require-query-stream-experimental",
      ]);
    });
  });
});
