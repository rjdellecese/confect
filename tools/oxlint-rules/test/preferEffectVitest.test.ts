import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import confectPlugin from "../src/index";
import { LintResults, lintFixtures } from "./lintFixtures";

const fixtures = [
  {
    name: "rewrites a named test import",
    code: 'import { test as check } from "vitest";',
    output: 'import { test as check } from "@effect/vitest";',
    reported: 1,
  },
  {
    name: "rewrites a bare import",
    code: 'import "vitest";',
    output: 'import "@effect/vitest";',
    reported: 1,
  },
  {
    name: "allows imports from @effect/vitest",
    code: 'import { test } from "@effect/vitest";',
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
    name: "allows importing only vi from vitest",
    code: 'import { vi } from "vitest";',
    reported: 0,
  },
  {
    name: "reports mixed imports without changing them",
    code: 'import { describe, vi } from "vitest";',
    reported: 1,
  },
  {
    name: "rewrites a namespace import",
    code: 'import * as Vitest from "vitest";',
    output: 'import * as Vitest from "@effect/vitest";',
    reported: 1,
  },
];

layer(lintFixtures("prefer-effect-vitest", fixtures, ["lint", "fix"]))(
  "prefer-effect-vitest",
  (scoped) => {
    scoped.effect.each(fixtures)("$name", ({ name, code, output, reported }) =>
      Effect.gen(function* () {
        const results = yield* LintResults;
        const [before, fixed] = results[name];
        expect(before.messages).toHaveLength(reported);
        for (const message of before.messages) {
          expect(message).toContain('"@effect/vitest"');
        }
        expect(fixed.text).toBe(output ?? code);
        expect(fixed.messages).toEqual(
          output === undefined ? before.messages : [],
        );
      }),
    );
  },
);

describe("plugin", () => {
  it("registers the rule under the confect namespace", () => {
    expect(confectPlugin.meta.name).toBe("confect");
    expect(Record.keys(confectPlugin.rules)).toEqual([
      "effect-module-import-name",
      "no-schema-codec-wrappers",
      "prefer-effect-vitest",
      "prefer-test-each",
      "require-query-stream-experimental",
    ]);
  });
});
