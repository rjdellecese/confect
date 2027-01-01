import * as Array from "effect/Array";
import { Assert, Test } from "effect/testing";
import { LintResults, lintFixtures } from "./lintFixtures.ts";

const fixtures = Array.map(
  [
    {
      name: "requires tags on values, types, interfaces, classes, and re-exports",
      filename: "QueryStreamFixture.ts",
      code: `
export const value = 1;
export type Value = number;
export interface Shape {}
export class Item {}
export { other } from "./Other";
export function make() { return 1; }
export default value;
`,
      missing: 7,
    },
    {
      name: "accepts canonical tags on each declaration and shared re-export clauses",
      filename: "QueryStreamFixture.ts",
      code: `
/** @experimental */
export const value = 1;
/**
 * Existing description.
 *
 * @experimental
 */
export type Value = number;
/** @experimental */
export interface Shape {}
/** @experimental */
export class Item {}
/** @experimental */
export { first, second } from "./Other";
/** @experimental */
export default value;
`,
      missing: 0,
    },
    {
      name: "rejects prose, punctuation, non-JSDoc comments, and detached tags",
      filename: "QueryStreamFixture.ts",
      code: `
/** Invalid numeric read limits. @experimental. */
export { InvalidReadLimitError } from "./Other";
/** @experimental. */
export const punctuation = 1;
/* @experimental */
export const block = 1;
// @experimental
export const line = 1;
/** @experimental */
const privateValue = 1;
export const detached = privateValue;
`,
      missing: 5,
    },
    {
      name: "does not propagate tags between same-name declarations",
      filename: "QueryStreamFixture.ts",
      code: `
/** @experimental */
export const Shape = {};
export interface Shape {}
`,
      missing: 1,
    },
    {
      name: "requires every overload signature but not its implementation",
      filename: "QueryStreamFixture.ts",
      code: `
/** @experimental */
export function make(): number;
export function make(value: number): number;
export function make(value = 0): number { return value; }
`,
      missing: 1,
    },
    {
      name: "checks namespace exports but not their members or private namespaces",
      filename: "QueryStreamFixture.ts",
      code: `
namespace Private { export const member = 1; }
/** @experimental */
export namespace Tagged { export const member = 1; }
export namespace Untagged { export const member = 1; }
`,
      missing: 1,
    },
    {
      name: "exempts default overload implementations but checks every signature",
      filename: "QueryStreamFixture.ts",
      code: `
/** @experimental */
export default function make(): number;
export default function make(value: number): number;
export default function make(value = 0): number { return value; }
`,
      missing: 1,
    },
    {
      name: "does not require tags on members or unexported helpers",
      filename: "QueryStreamFixture.ts",
      code: `
const helper = 1;
/** @experimental */
export interface Shape { value: number; }
/** @experimental */
export class Item { value = helper; method() { return this.value; } }
`,
      missing: 0,
    },
    {
      name: "checks only query-stream re-exports in the root barrel",
      filename: "index.ts",
      code: `
export * as Other from "./Other";
export const value = 1;
export * as QueryStreamCursor from "./QueryStreamCursor";
export { Shape } from "./QueryStreamFixture";
/** @experimental */
export * as QueryStream from "./QueryStream";
`,
      missing: 2,
    },
    {
      name: "ignores unrelated modules",
      filename: "Other.ts",
      code: "export const value = 1;",
      missing: 0,
    },
  ],
  (fixture) => ({
    ...fixture,
    filename: `packages/server/src/${fixture.filename}`,
  }),
);

export default Test.root("requireQueryStreamExperimental")(function* () {
  yield* Test.suite({
    label: "require-query-stream-experimental",
    shared: lintFixtures("require-query-stream-experimental", fixtures, [
      "lint",
    ]),
  })(function* () {
    for (const { name, missing } of fixtures) {
      yield* Test.test(name)(function* () {
        const results = yield* LintResults;
        Assert.strictEquals(results[name][0].messages.length, missing);
      });
    }
  });
});
