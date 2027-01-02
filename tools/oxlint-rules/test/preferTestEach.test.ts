import * as Array from "effect/Array";
import { Assert, Test } from "effect/testing";
import { LintResults, lintFixtures } from "./lintFixtures.ts";

const prefix = 'import { Test } from "effect/testing";\n';
const suite = (body: string) =>
  prefix + `export default Test.root("cases")(function* () { ${body} });`;

const fixable = [
  {
    name: "effect primitive row",
    code: 'for (const row of ["a", "b"] as const) { Test.test(`case ${row}`)(run(row)); }',
    output:
      'for (const row of ["a", "b"] as const) { yield* Test.test(`case ${row}`)(run(row)); }',
  },
  {
    name: "live object row",
    code: 'for (const row of [{ name: "one", value: 1 }]) { Test.test({ label: `case ${row.name}`, layer: TestServices.live })(run(row.value)); }',
    output:
      'for (const row of [{ name: "one", value: 1 }]) { yield* Test.test({ label: `case ${row.name}`, layer: TestServices.live })(run(row.value)); }',
  },
  {
    name: "Effect tuple stays whole",
    code: "for (const row of [[1, 2], [3, 4]]) Test.test(`case ${row[0]}`)(run(row[0], row[1]));",
    output:
      "for (const row of [[1, 2], [3, 4]]) yield* Test.test(`case ${row[0]}`)(run(row[0], row[1]));",
  },
  {
    name: "plain primitive",
    code: "for (const row of [1, 2]) Test.fn(`case ${row}`)(() => run(row));",
    output:
      "for (const row of [1, 2]) yield* Test.fn(`case ${row}`)(() => run(row));",
  },
  {
    name: "async callback and timeout",
    code: 'for (const row of [1]) Test.fn({ label: "case", timeout: 1000 })(async () => { await run(row); });',
    output:
      'for (const row of [1]) yield* Test.fn({ label: "case", timeout: 1000 })(async () => { await run(row); });',
  },
  {
    name: "parenthesized object return",
    code: 'for (const row of [1]) Test.test("case")(Effect.sync(() => ({ value: row })));',
    output:
      'for (const row of [1]) yield* Test.test("case")(Effect.sync(() => ({ value: row })));',
  },
  {
    name: "callback header comments",
    code: 'for (const row of [1]) Test.fn("case")((/* parameter */) /* arrow */ => run(row));',
    output:
      'for (const row of [1]) yield* Test.fn("case")((/* parameter */) /* arrow */ => run(row));',
  },
  {
    name: "preserves body and data comments",
    code: 'for (const row of [/* data */ 1]) Test.test("case")(function* () { /* body */ yield* run(row); });',
    output:
      'for (const row of [/* data */ 1]) yield* Test.test("case")(function* () { /* body */ yield* run(row); });',
  },
  {
    name: "nested suite generator",
    code: "yield* Test.suite(function* () { for (const x of xs) Test.fn(x)(run); });",
    output:
      "yield* Test.suite(function* () { for (const x of xs) yield* Test.fn(x)(run); });",
  },
];
const reported = [
  {
    name: "renamed effect import",
    code: 'import { Test as check } from "effect/testing"; for (const x of xs) check.test(x)(run(x));',
  },
  {
    name: "namespace effect import",
    code: 'import * as Testing from "effect/testing"; for (const x of xs) Testing.Test.fn(x)(run);',
  },
  {
    name: "plain test alias",
    code: 'import { fn as check } from "effect/testing/Test"; for (const x of xs) check(x)(run);',
  },
  {
    name: "const method alias",
    code:
      prefix + "const check = Test.test; for (const x of xs) check(x)(run(x));",
  },
  {
    name: "layer scoped test",
    code: suite(
      'yield* Test.suite({ label: "suite", shared: Service })(function* () { for (const x of xs) Test.test(x)(run(x)); });',
    ),
  },
  {
    name: "nested scoped layer",
    code: suite(
      "yield* Test.suite({ shared: Service })(function* () { yield* Test.suite({ layer: Other })(function* () { for (const x of xs) Test.test(x)(run(x)); }); });",
    ),
  },
  {
    name: "forEach registration",
    code: suite("xs.forEach((x) => { Test.test(x)(run(x)); });"),
  },
  {
    name: "expression forEach",
    code: suite("xs.forEach((x) => Test.fn(x)(run));"),
  },
  {
    name: "modifier",
    code:
      prefix +
      "for (const x of xs) Test.test({ label: x, ignore: true })(run(x));",
  },
];
const ignored = [
  {
    name: "arbitrary effect member",
    code: "const Test = service; for (const x of xs) Test.test(x)(run(x));",
  },
  {
    name: "unbound globals",
    code: "for (const x of xs) Test.fn(x)(run);",
  },
  {
    name: "shadowed import",
    code:
      prefix + "function f(Test) { for (const x of xs) Test.test(x)(run(x)); }",
  },
  {
    name: "shadowed namespace",
    code: 'import * as Testing from "effect/testing"; function f(Testing) { for (const x of xs) Testing.Test.test(x)(run(x)); }',
  },
  {
    name: "unrelated layer callback",
    code: "function layer() {} layer(Service)((Test) => { for (const x of xs) Test.test(x)(run(x)); });",
  },
  {
    name: "plain test has no Effect methods",
    code: prefix + "for (const x of xs) Test.fn.effect(x)(run);",
  },
  {
    name: "runtime assertions",
    code: suite(
      'yield* Test.test("case")(function* () { for (const x of xs) Assert.strictEquals(x, 1); });',
    ),
  },
  {
    name: "runtime forEach",
    code: suite(
      'yield* Test.fn("case")(() => xs.forEach(x => Assert.strictEquals(x, 1)));',
    ),
  },
  {
    name: "nested helper is not registration",
    code: suite(
      "for (const x of xs) { const helper = () => Test.test(x)(run(x)); }",
    ),
  },
  {
    name: "existing each",
    code: suite("for (const x of xs) yield* Test.test(x)(run(x));"),
  },
  {
    name: "registration inside a running test",
    code: suite(
      'yield* Test.fn("outer")(() => { for (const x of xs) Test.fn(x)(run); });',
    ),
  },
  {
    name: "registration inside an each test",
    code: suite(
      "for (const row of rows) yield* Test.test(row)(function* () { for (const x of xs) Test.test(x)(run(x)); });",
    ),
  },
  {
    name: "registration inside an Effect test body",
    code: suite(
      'yield* Test.test("outer")(Effect.sync(() => { for (const x of xs) Test.fn(x)(run); }));',
    ),
  },
  {
    name: "reassigned alias",
    code:
      prefix +
      "let check = Test.fn; check = other; for (const x of xs) check(x)(run);",
  },
  {
    name: "type-only import",
    code: 'import type { Test } from "effect/testing"; for (const x of xs) Test.test(x)(run(x));',
  },
  {
    name: "array of specs",
    code:
      prefix + "export default Test.root(xs.map(x => Test.test(x)(run(x))));",
  },
  {
    name: "stored spec",
    code: suite(
      "for (const x of xs) { const spec = Test.fn(x)(run); yield* spec; }",
    ),
  },
];
const reportOnly = [
  {
    name: "setup",
    code: 'for (const x of [1]) { setup(x); Test.test("case")(run(x)); }',
  },
  {
    name: "let loop binding",
    code: 'for (let x of [1]) Test.test("case")(run(x));',
  },
  {
    name: "var live closure",
    code: 'for (var x of [1]) Test.test("case")(run(x));',
  },
  {
    name: "external live binding",
    code: 'let x; for (x of [1]) Test.test("case")(run(x));',
  },
  {
    name: "continue",
    code: 'for (const x of [1]) { if (skip(x)) continue; Test.test("case")(run(x)); }',
  },
  {
    name: "conditional test",
    code: 'for (const x of [1]) { if (x) Test.test("case")(run(x)); }',
  },
  {
    name: "context callback",
    code: 'for (const x of [1]) Test.test("case")(function* () { const ctx = yield* Context; yield* run(x, ctx); });',
  },
  {
    name: "plain tuple spreading",
    code: 'for (const x of [[1, 2]]) Test.fn("case")(() => run(...x));',
  },
  {
    name: "nontrivial title",
    code: "for (const x of [1]) Test.test(makeTitle(x))(run(x));",
  },
  {
    name: "Set iterable",
    code: 'for (const x of new Set([1])) Test.test("case")(run(x));',
  },
  {
    name: "unknown iterable",
    code: 'for (const x of cases) Test.test("case")(run(x));',
  },
  {
    name: "mutable data expression",
    code: 'for (const x of [createCase()]) Test.test("case")(run(x));',
  },
  {
    name: "callback expression",
    code: 'for (const x of [1]) Test.test("case")(makeTest(x));',
  },
  {
    name: "callback binding conflict",
    code: 'for (const x of [1]) Test.test("case")(function* () { const x = 2; yield* run(x); });',
  },
  {
    name: "header comment",
    code: 'for (const /* keep me */ x of [1]) Test.test("case")(run(x));',
  },
  {
    name: "registration comment",
    code: 'for (const x of [1]) { /* keep me */ Test.test("case")(run(x)); }',
  },
  {
    name: "dynamic timeout",
    code: 'for (const x of [1]) Test.test({ label: "case", timeout: timeout(x) })(run(x));',
  },
  {
    name: "function expression",
    code: 'for (const x of [1]) Test.fn("case")(function() { return run(x); });',
  },
  {
    name: "dollar placeholders",
    code: 'for (const x of ["one"]) Test.test(`case $0 ${x}`)(run(x));',
  },
  {
    name: "percent placeholders",
    code: 'for (const x of ["one"]) Test.test(`case %s ${x}`)(run(x));',
  },
  {
    name: "object label adjacent suffix",
    code: 'for (const x of [{ name: "one" }]) Test.test(`case ${x.name}Suffix`)(run(x));',
  },
  {
    name: "unsupported Unicode label placeholder",
    code: 'for (const x of [{ café: "one" }]) Test.test(`case ${x.café}`)(run(x));',
  },
  {
    name: "duplicate object label property",
    code: 'for (const x of [{ name: "one", "name": { other: 1 } }]) Test.test(`case ${x.name}`)(run(x));',
  },
  {
    name: "special prototype property",
    code: 'for (const x of [{ __proto__: "one" }]) Test.test(`case ${x.__proto__}`)(run(x));',
  },
  {
    name: "destructured loop binding",
    code: 'for (const { name } of [{ name: "one" }]) Test.test(`case ${name}`)(run(name));',
  },
  {
    name: "asynchronous iteration",
    code: 'async function register() { for await (const x of [1]) Test.test("case")(run(x)); }',
  },
  {
    name: "forEach needs index",
    code: '[1].forEach((x, index) => Test.fn("case")(() => run(x, index)));',
  },
  {
    name: "two registrations",
    code: 'for (const x of [1]) { Test.test("first")(run(x)); Test.test("second")(run(x)); }',
    count: 2,
  },
];

const fixtures = [
  ...Array.map(fixable, ({ name, code }) => ({ name, code: suite(code) })),
  ...Array.map(reportOnly, ({ name, code }) => ({ name, code: prefix + code })),
  ...reported,
  ...ignored,
];

export default Test.root("preferTestEach")(function* () {
  yield* Test.suite({
    label: "prefer-test-each",
    shared: lintFixtures("prefer-test-each", fixtures, ["lint", "fix", "fix"]),
  })(function* () {
    for (const { name, output } of fixable) {
      yield* Test.test(`fixes ${name} using the real parser and fixer`)(
        function* () {
          const results = yield* LintResults;
          const [before, fixed, repeated] = results[name];
          Assert.strictEquals(before.messages.length, 1);
          Assert.equals(fixed, { text: suite(output), messages: [] });
          Assert.equals(repeated, fixed);
        },
      );
    }
    for (const { name } of reported) {
      yield* Test.test(`reports ${name}`)(function* () {
        const results = yield* LintResults;
        Assert.strictEquals(results[name][0].messages.length, 1);
      });
    }
    for (const { name } of ignored) {
      yield* Test.test(`ignores ${name}`)(function* () {
        const results = yield* LintResults;
        Assert.strictEquals(results[name][0].messages.length, 0);
      });
    }
    for (const { name, code, count } of reportOnly) {
      yield* Test.test(`leaves ${name} report-only`)(function* () {
        const results = yield* LintResults;
        const [, fixed] = results[name];
        Assert.strictEquals(fixed.text, prefix + code);
        Assert.strictEquals(fixed.messages.length, count ?? 1);
      });
    }
  });
  yield* Test.suite("Parameterized test contracts")(function* () {
    for (const row of ["one"]) {
      const spec: Test.Spec = yield* Test.fn(`primitive ${row}`)(() => {
        Assert.strictEquals(row, "one");
        Assert.propertyEquals(spec, "label", "primitive one");
      });
    }
    for (const row of [{ name: "one", value: 1 }]) {
      const spec: Test.Spec = yield* Test.fn(`object ${row.name}`)(() => {
        Assert.equals(row, { name: "one", value: 1 });
        Assert.propertyEquals(spec, "label", "object one");
      });
    }
    for (const row of [[1, 2]] as const) {
      yield* Test.fn("whole tuple")(() => {
        Assert.equals(row, [1, 2]);
      });
    }
  });
});
