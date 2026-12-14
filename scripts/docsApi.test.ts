import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterAll, assert, beforeAll, expect, test } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Option from "effect/Option";
import docsConfig from "../apps/docs/docs.json";
import { Application, Converter } from "typedoc";
import { fromMarkdown } from "mdast-util-from-markdown";
import {
  MintlifyRouter,
  MintlifyTheme,
  presentationOptions,
  normalizeCategories,
  preserveReexportCategories,
  formatDeclarationDetails,
} from "./docsApiTheme";

const fs = Effect.runSync(
  FileSystem.FileSystem.pipe(Effect.provide(NodeServices.layer)),
);
const { resolve } = Effect.runSync(
  Path.Path.pipe(Effect.provide(NodeServices.layer)),
);
const root = resolve(import.meta.dirname, "..");
const run = Effect.fnUntraced(function* (
  program: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(program, args, { cwd: root, stdin: "ignore" }),
  );
  return yield* Effect.all(
    {
      exitCode: handle.exitCode,
      stdout: handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
      stderr: handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
    },
    { concurrency: "unbounded" },
  );
}, Effect.scoped);
let directory: string;
let revision: string;
const pages = new Map<string, string>();

beforeAll(
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        directory = yield* fs.makeTempDirectory({ prefix: "confect-api-" });
        for (const pass of ["first", "second"]) {
          const result = yield* run("bun", [
            "scripts/docsApi.ts",
            "--check",
            "--out",
            `${directory}/${pass}`,
          ]);
          assert.strictEqual(result.exitCode, 0, result.stdout + result.stderr);
        }
        const head = yield* run("git", ["rev-parse", "HEAD"]);
        assert.strictEqual(head.exitCode, 0, head.stderr);
        revision = String.trim(head.stdout);
        const files = yield* fs.readDirectory(`${directory}/first`, {
          recursive: true,
        });
        for (const file of Array.filter(files, String.endsWith(".mdx"))) {
          const first = yield* fs.readFileString(`${directory}/first/${file}`);
          const second = yield* fs.readFileString(
            `${directory}/second/${file}`,
          );
          assert.strictEqual(first, second, file);
          pages.set(file, first);
        }
        const firstConfig = yield* fs.readFileString(
          `${directory}/first/docs.json`,
        );
        const secondConfig = yield* fs.readFileString(
          `${directory}/second/docs.json`,
        );
        expect(firstConfig).toBe(secondConfig);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  90_000,
);

afterAll(() =>
  Effect.runPromise(fs.remove(directory, { recursive: true, force: true })),
);

test("keeps semantic groups and members in the outline without boilerplate labels", () => {
  for (const [path, page] of pages) {
    const detailHeadings = Array.filter(
      fromMarkdown(page).children,
      (node) => node.type === "heading" && node.depth > 3,
    );
    assert.deepStrictEqual(detailHeadings, [], path);
  }
  const functions = pages.get("api/reference/core/FunctionSpec.mdx") ?? "";
  expect(functions).not.toContain("**Call Signature**");
  expect(functions).toMatch(
    /^const publicQuery: \{\n {2}<\n {4}const Name_ extends string,/m,
  );
  expect(functions).not.toMatch(
    /^\*\*(Parameters|Returns|Type Parameters)\*\*$/m,
  );
  expect(functions).toContain("**Throws**");
  expect(functions).toContain("## Combinators");
  expect(functions).toContain("### FunctionSpec.middleware()");
  expect(functions).toContain("**Middleware**");
  expect(functions).toContain("**middlewareAttachments**");
  expect(functions).not.toMatch(
    /^#{2,6} (Parameters|Returns|Type Parameters|Throws|Call Signature|Inherited from)$/m,
  );
  expect(functions).not.toMatch(/^### .*\((function|type|class|value)\)$/m);
  expect(pages.get("api/reference/server/ExecutionMetadata.mdx")).toContain(
    "**Service operations**",
  );
  expect(pages.get("api/reference/server/ExecutionMetadata.mdx")).toContain(
    "### ExecutionMetadata.getFunction",
  );
  expect(pages.get("api/reference/server/ActionRunner.mdx")).toContain(
    "### ActionRunner.runAction",
  );
  expect(pages.get("api/reference/server/QueryStream.mdx")).toContain(
    "**bytesRead**",
  );
});

test("formats detail labels without rewriting fenced examples, tables, or anchors", () => {
  const input = Array.join(
    [
      "## Models",
      "",
      "### Example",
      "",
      '<span id="parameter"></span>',
      "",
      "#### Parameters",
      "",
      "| Name | Type |",
      "| --- | --- |",
      "| value | string |",
      "",
      "````md",
      "#### Not a detail label",
      "```ts",
      "const example = '#### Keep this';",
      "```",
      "````",
      "",
      "~~~~md",
      "#### Also an example",
      "~~~~",
      "",
      "##### `value`",
      "",
      "[Linked parameter](#parameter)",
      "",
    ],
    "\n",
  );
  expect(formatDeclarationDetails(input)).toBe(
    String.replace(
      "##### `value`",
      "**`value`**",
    )(String.replace("#### Parameters", "**Parameters**")(input)),
  );
});

test("renders each titled source example once in its module, as a single TypeScript fence", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const expected: Array<{ path: string; title: string; block: string }> =
        [];
      for (const [path, page] of pages) {
        assert.notMatch(
          page,
          /^#{1,6} (?:Example|When to use|Details|Gotchas)\b/m,
          path,
        );
        const module = /^api\/reference\/(\w+)\/(\w+)\.mdx$/.exec(path);
        if (module === null) {
          continue;
        }
        const source = yield* fs.readFileString(
          resolve(root, "packages", module[1], "src", module[2] + ".ts"),
        );
        const prose = String.replaceAll(/^\s*\* ?/gm, "")(source);
        for (const [, title, block] of String.matchAll(
          /^\*\*Example\*\* (\([^\n]+\))\n\n(```ts\n[\s\S]*?\n```)/gm,
        )(prose)) {
          expected.push({ path, title: `**Example** ${title}`, block });
        }
      }
      expect(expected.length).toBeGreaterThanOrEqual(18);
      const file = resolve(directory, "source-examples.mdx");
      yield* fs.writeFileString(
        file,
        Array.join(
          Array.map(expected, ({ block }) => block),
          "\n\n",
        ),
      );
      const formatted = yield* run("pnpm", ["oxfmt", "--write", file]);
      assert.strictEqual(formatted.exitCode, 0, formatted.stderr);
      const markdown = yield* fs.readFileString(file);
      const blocks = fromMarkdown(markdown).children;
      expect(blocks).toHaveLength(expected.length);
      for (const [i, { path, title }] of expected.entries()) {
        const page = pages.get(path) ?? "";
        const sections = String.split(title)(page);
        assert.lengthOf(sections, 2, `${path}: ${title}`);
        const [example, next] = fromMarkdown(sections[1]).children;
        assert.deepInclude(
          example,
          { type: "code", lang: "ts", meta: null },
          title,
        );
        expect(blocks[i].type).toBe("code");
        if (example.type === "code" && blocks[i].type === "code") {
          assert.strictEqual(example.value, blocks[i].value, title);
        }
        assert.notStrictEqual(next?.type, "code", title);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  ));

test("indexes middleware once under Combinators and links it from Confect constructors", () => {
  const functions = pages.get("api/reference/core/FunctionSpec.mdx") ?? "";
  const combinators = String.split("## Constructors")(functions)[0];
  expect(combinators).toMatch(
    /## Combinators[\s\S]*<span id="api-middleware"><\/span>\n\n### FunctionSpec\.middleware\(\)/,
  );
  expect(
    Array.fromIterable(String.matchAll(/^### /gm)(combinators)),
  ).toHaveLength(1);
  expect(functions).not.toMatch(/^### Builder\b/m);
  expect(combinators).toContain(
    "```ts\nmiddleware<MiddlewareSpec_ extends AnyMiddlewareSpec>(\n  middlewareSpec: MiddlewareSpec_ &\n",
  );
  expect(combinators).toContain(
    "  ...options: Args<NoInfer<MiddlewareSpec_>>\n): FunctionSpec<\n",
  );
  expect(combinators).toMatch(
    /Defined in: \[packages\/core\/src\/FunctionSpec\.ts:\d+\]/,
  );
  expect(combinators).toContain("Pass its `options` value");
  expect(combinators).toContain("**Throws**");
  expect(functions).toContain(
    "See [FunctionSpec.middleware](#api-middleware).",
  );
  expect(functions).toMatch(
    /id="api-middlewareattachments"><\/span>\s*\*\*middlewareAttachments\*\*/,
  );
  expect(pages.get("api/reference/server/FunctionImpl.mdx")).toMatch(
    /^### Builder$/m,
  );
  expect(
    Array.fromIterable(
      String.matchAll(/Attaches `middlewareSpec`/g)(functions),
    ),
  ).toHaveLength(1);
  const constructors = String.split("## Models")(
    String.split("## Constructors")(functions)[1],
  )[0];
  const sections = Array.drop(String.split(/^### /m)(constructors), 1);
  expect(sections).toHaveLength(18);
  const methodLink =
    "[.middleware()](/api/reference/core/FunctionSpec#api-middleware)";
  for (const section of sections) {
    const name = String.split("\n")(section)[0];
    if (String.startsWith("convex")(name)) {
      assert.match(
        section,
        /convex\w+<typeof registeredFunction>\(\)\("name"\)/,
        name,
      );
      assert.match(
        section,
        /without\s+Effect\s+codec\s+conversion or Confect middleware/,
        name,
      );
      assert.notInclude(section, methodLink, name);
    } else {
      assert.include(section, methodLink, name);
      assert.match(
        section,
        String.includes("Paginated")(name)
          ? /returns a page with\s+cursors/
          : /`name` must be a non-reserved JavaScript identifier/,
        name,
      );
    }
  }
});

test("preserves renderer-identified semantics rather than every heading at a depth", () => {
  const service = pages.get("api/reference/server/ActionRunner.mdx") ?? "";
  expect(service).toMatch(
    /## Context[\s\S]*### ActionRunner \(type\)[\s\S]*## Running[\s\S]*### ActionRunner\.runAction[\s\S]*## Tags[\s\S]*### ActionRunner \(value\)/,
  );
  expect(service).toContain(
    "See [ActionRunner.runAction](#api-operationactionrunnerrunaction).",
  );
  expect(pages.get("api/reference/js/HttpClient.mdx")).toMatch(
    /## Layers[\s\S]*### layer\(\)[\s\S]*## Services[\s\S]*### HttpClient \(type\)[\s\S]*## Tags[\s\S]*### HttpClient \(value\)/,
  );
  expect(pages.get("api/reference/ui/Query.mdx")).toMatch(
    /## Constructors[\s\S]*### Service \(function\)[\s\S]*## Models[\s\S]*### Service \(type\)/,
  );
  const aliases = pages.get("api/reference/server/Table.mdx") ?? "";
  expect(aliases).toContain("## Constructors");
  expect(aliases).toContain("## Models");
  expect(aliases).not.toContain("## Other");
  expect(aliases).toContain(
    "Re-exports [make](/api/reference/core/Table#api-make)",
  );
});

test("retains source categories and upstream contracts on public reexports", () => {
  for (const [module, names] of [
    ["server/ExecutionMetadata", ["DeploymentMetadata", "FunctionMetadata"]],
    ["server/RequestMetadata", ["Metadata"]],
    ["server/TransactionMetadata", ["TransactionMetric", "TransactionMetrics"]],
    ["server/MutationAuth", ["SignJwtClaims", "SignJwtOptions"]],
    ["test/TestConfect", ["DeploymentJwk", "DeploymentJwks"]],
  ] as const) {
    const page = pages.get(`api/reference/${module}.mdx`);
    expect(page).toContain("## Models");
    expect(page).not.toContain("## Other");
    for (const name of names) {
      expect(page).toContain(
        `### ${name}\n\n<Badge color="gray" size="sm">\n  type\n</Badge>`,
      );
    }
  }
  expect(pages.get("api/reference/server/ExecutionMetadata.mdx")).toContain(
    "Metadata about the deployment this function is running on.",
  );
  expect(pages.get("api/reference/server/ExecutionMetadata.mdx")).toContain(
    "region: string | null",
  );
  expect(pages.get("api/reference/server/ExecutionMetadata.mdx")).toContain(
    "Reads the current function's name, component path, type, and visibility as",
  );
});

test("renders public functions, overloads, classes, types, and inferred service operations", () => {
  expect(pages.get("api/reference/server/QueryStream.mdx")).toContain(
    '### map\n\n<Badge color="gray" size="sm">\n  function\n</Badge>',
  );
  const functions = pages.get("api/reference/core/FunctionSpec.mdx");
  expect(functions).toContain("publicQuery");
  expect(functions).not.toContain("**Call Signature**");
  expect(functions).toMatch(
    /Declares a read-only query that clients can call or subscribe to in the\s+Convex runtime\./,
  );
  expect(pages.get("api/reference/core/PaginationError.mdx")).toContain(
    '<span id="api-invalidcursor"></span>',
  );
  expect(pages.has("api/reference/core/GenericId.mdx")).toBe(false);
  expect(pages.has("api/reference/core/Refs.mdx")).toBe(false);
  expect(pages.get("api/reference/server/ActionRunner.mdx")).toContain(
    "Runs a generated public or internal action ref with decoded `args`",
  );
  expect(pages.get("api/reference/server/ActionRunner.mdx")).toMatch(
    /Declared errors and\s+`SchemaError`\s+are\s+typed\s+failures;\s+unexpected\s+Convex\s+failures\s+are\s+defects\./,
  );
  expect(pages.get("api/reference/server/DatabaseReader.mdx")).toMatch(
    /Selects a bound application or system table for lookups and queries without\s+reading any documents\./,
  );
  expect(pages.get("api/reference/server/DatabaseReader.mdx")).toMatch(
    /Narrow the handle by `tableName` before using a\s+table-specific index/,
  );
  expect(pages.get("api/reference/server/Table.mdx")).toContain(
    "## System tables",
  );
  expect(pages.get("api/reference/server/Table.mdx")).toContain(
    'id="api-_storage"',
  );
  expect(pages.get("api/reference/server/Table.mdx")).toContain(
    'id="api-_scheduled_functions"',
  );
  expect(pages.get("api/reference/server/FunctionImpl.mdx")).toContain(
    "### Builder.make",
  );
  expect(pages.get("api/reference/server/MiddlewareImpl.mdx")).toContain(
    "### Builders.makeByFunctionType",
  );
  expect(pages.get("api/reference/server/HttpRouter.mdx")).toContain(
    "function make<DatabaseSchema_ extends AnyWithProps>(\n  routes: Routes<DatabaseSchema_>,\n): AppRouter;",
  );
  expect(pages.get("api/reference/server/HttpRouter.mdx")).toContain(
    "function makeComponent<",
  );
  expect(pages.get("api/reference/core/Component.mdx")).toContain(
    "function bind<",
  );
  expect(pages.get("api/reference/test/TestConfect.mdx")).toMatch(
    /function layer<DatabaseSchema_ extends AnyWithProps>\(\s*tableNames: [\s\S]*?\s*convexSchemaDefinition: [\s\S]*?\s*modules: [\s\S]*?\): Layer<TestConfect<DatabaseSchema_>>;/,
  );
  expect(pages.get("api/reference/react/index.mdx")).toContain("useMutation");
  expect(pages.get("api/reference/react/PaginatedQueryResult.mdx")).toContain(
    '<span id="api-paginatedqueryresultproto"></span>',
  );
  expect(
    pages.has(
      "api/reference/react/PaginatedQueryResult/PaginatedQueryResult.mdx",
    ),
  ).toBe(false);
  expect(pages.get("api/reference/server/VectorSearch.mdx")).toContain(
    "ranked `{ _id, _score }` matches",
  );
  expect(pages.get("api/reference/server/VectorSearch.mdx")).toContain(
    "vector: number[];",
  );
  expect(pages.get("api/reference/server/VectorSearch.mdx")).toContain(
    "_score: number",
  );
  expect(pages.get("api/reference/server/VectorSearch.mdx")).toMatch(
    /The `query`\s+supplies\s+the\s+search\s+vector/,
  );
});

test("keeps public error aliases and experimental QueryStream docs without internal pages", () => {
  const stream = pages.get("api/reference/server/QueryStream.mdx");
  expect(stream).toContain("Experimental");
  expect(stream).toContain('<span id="api-emptyinitialpageerror"></span>');
  expect(stream).toContain('<span id="api-invalidpagesizeerror"></span>');
  expect(stream).toContain('<span id="api-readbudgetexceedederror"></span>');
  expect(stream).not.toMatch(/^#{2,6} makeEffect/m);
  for (const [path, content] of pages) {
    expect(path).not.toMatch(
      /QueryStream(?!\.mdx)|\/internal\/|Registered|Registry|FunctionProvenance/,
    );
    expect(content).not.toContain("apps/example/");
    expect(content).not.toContain("test/mock-backend/fixtures/");
    expect(content).not.toContain("tools/local-backend/fixtures/");
  }
  expect(pages.get("api/reference/server/DatabaseReader.mdx")).not.toMatch(
    /^#{2,6} make/m,
  );
  expect(pages.get("api/reference/core/FunctionSpec.mdx")).not.toMatch(
    /^#{2,6} TypeId/m,
  );
});

test("all generated page links and explicit TypeDoc anchors resolve", () => {
  for (const [path, content] of pages) {
    const anchors = Array.fromIterable(
      String.matchAll(/<span id="([^"]+)"><\/span>/g)(content),
    );
    assert.strictEqual(
      new Set(Array.map(anchors, (match) => match[1])).size,
      anchors.length,
      path,
    );
    for (const anchor of anchors) {
      expect(anchor[1]).toMatch(/^api-/);
    }
    for (const match of String.matchAll(/\]\(([^)\s]+)\)/g)(content)) {
      const href = match[1];
      if (/^(?:https?:|mailto:)/.test(href)) {
        continue;
      }
      const [file, anchor] = String.split("#")(href);
      assert.isTrue(
        file === "" || String.startsWith("/api/reference/")(file),
        `${path}: ${href}`,
      );
      const target = file === "" ? path : `${String.slice(1)(file)}.mdx`;
      assert.isTrue(pages.has(target), `${path}: ${href}`);
      if (anchor !== undefined) {
        assert.include(
          pages.get(target),
          `<span id="${anchor}"></span>`,
          `${path}: ${href}`,
        );
      }
    }
  }
});

test("navigation covers every generated module and records exact source provenance", () => {
  const navigation = Option.getOrUndefined(
    Array.findFirst(
      docsConfig.navigation.tabs,
      (tab) => tab.tab === "API Reference",
    ),
  );
  expect(navigation).toBeDefined();
  const paths: Array<string> = [];
  type Page = string | { pages: ReadonlyArray<Page> };
  const visit = (items: ReadonlyArray<Page>): void => {
    for (const item of items) {
      if (typeof item === "string") {
        paths.push(`${item}.mdx`);
      } else {
        visit(item.pages);
      }
    }
  };
  if (navigation !== undefined) {
    visit(navigation.groups);
  }
  expect(Array.map(docsConfig.navigation.tabs, (tab) => tab.tab)).toEqual([
    "Guides",
    "API Reference",
  ]);
  expect(paths).not.toContain("getting-started/introduction.mdx");
  for (const path of pages.keys()) {
    if (path === "api/reference/index.mdx") {
      continue;
    }
    expect(paths).toContain(path);
  }
  expect(pages.get("api/reference/source.mdx")).toContain(revision);
  expect(pages.get("api/reference/source.mdx")).toContain("@confect/core");
});

test(
  "groups types and values by source categories, including new domain categories",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fixture = `${directory}/categories`;
        yield* fs.makeDirectory(fixture);
        yield* fs.writeFileString(
          `${fixture}/tsconfig.json`,
          '{"compilerOptions":{"strict":true,"types":[]},"include":["categories.ts"]}',
        );
        yield* fs.writeFileString(
          `${fixture}/upstream.ts`,
          `
/** The original contract description. */
export interface External { readonly id: string }
/** A more specific original category.
 * @category Specific
 */
export interface Specific { readonly value: number }
`,
        );
        yield* fs.writeFileString(
          `${fixture}/categories.ts`,
          `
/** Public contracts from another module.
 * @category Models
 */
export type { External, Specific } from "./upstream";
/** A named value.
 * @category Models
 */
export interface Widget { readonly name: string }
/** The default named value.
 * @category models
 */
export const Widget: Widget = { name: "default" };
/** Create a named value.
 * @category Constructors
 */
export const make = (name: string): Widget => ({ name });
/** Select a route.
 * @category Routing
 */
export const route = (value: Widget): string => value.name;
/** Pair two values.
 * @category Constructors
 * @typeParam Key - The key type.
 */
export const pair = <const Key extends string, Value = never>(key: Key, value: Value): [Key, Value] => [key, value];
/** The protocol name.
 * @category HTTP
 */
export const protocol = "HTTP";
/** Base contract.
 * @category Models
 */
export class Base {
  /** Existing operation.
   * @category Combinators
   */
  existing(): void {}
}
/** Builder contract.
 * @category Models
 */
export class Builder extends Base {
  /** Stored label.
   * @category Models
   */
  readonly label = "builder";
  /** Attach a new step.
   * @category Combinators
   * @returns The same builder.
   */
  attach(): this { return this; }
}
/** Implementation detail.
 * @internal
 * @category Models
 */
export const hidden = 1;
`,
        );
        const options = {
          ...presentationOptions,
          name: "Categories",
          entryPoints: [`${fixture}/categories.ts`],
          tsconfig: `${fixture}/tsconfig.json`,
          alwaysCreateEntryPointModule: true,
          plugin: ["typedoc-plugin-markdown"],
          theme: "mintlify",
          router: "mintlify",
          excludeInternal: true,
          useCodeBlocks: true,
          useHTMLAnchors: true,
          fileExtension: ".mdx",
          readme: "none",
          out: `${fixture}/output`,
        };
        const app = yield* Effect.promise(() =>
          Application.bootstrapWithPlugins(options),
        );
        app.renderer.defineTheme("mintlify", MintlifyTheme);
        app.renderer.defineRouter("mintlify", MintlifyRouter);
        app.converter.on(
          Converter.EVENT_CREATE_DECLARATION,
          preserveReexportCategories,
        );
        app.converter.on(
          Converter.EVENT_RESOLVE_END,
          ({ project }) => normalizeCategories(project),
          -50,
        );
        const project = yield* Effect.promise(() => app.convert());
        expect(project).toBeDefined();
        if (project === undefined) {
          return;
        }
        yield* Effect.promise(() => app.generateOutputs(project));
        const page = yield* fs.readFileString(
          `${fixture}/output/categories/index.mdx`,
        );
        expect(page).toContain("## Models");
        expect(page).toContain("## Constructors");
        expect(page).toContain("## Routing");
        expect(page).toContain("## Combinators");
        expect(page).toContain("### Builder.attach()");
        expect(page).toContain("### Base.existing()");
        expect(page).not.toContain("### Builder.existing()");
        expect(page).not.toContain("### Builder.label");
        expect(page).toContain("**label**");
        expect(page).not.toContain("The same builder.");
        expect(
          Array.fromIterable(String.matchAll(/Attach a new step\./g)(page)),
        ).toHaveLength(1);
        expect(page).toContain(
          '### Widget (type)\n\n<Badge color="gray" size="sm">type</Badge>',
        );
        expect(page).toContain(
          '### Widget (value)\n\n<Badge color="gray" size="sm">value</Badge>',
        );
        expect(page).toMatch(/## Models[\s\S]*### External\n/);
        expect(page).toMatch(/## Specific[\s\S]*### Specific\n/);
        expect(page).toContain("The original contract description.");
        expect(page).toContain("readonly id: string");
        expect(page).toContain(
          '### make()\n\n<Badge color="gray" size="sm">function</Badge>',
        );
        expect(page).toContain(
          "```ts-signature\nfunction pair<const Key extends string, Value = never>(\n  key: Key,\n  value: Value,\n): [Key, Value];\n```",
        );
        expect(page).not.toMatch(
          /\*\*(Parameters|Returns|Type Parameters)\*\*/,
        );
        expect(page).toContain("## HTTP");
        expect(page).not.toContain("## Http");
        expect(
          Array.fromIterable(String.matchAll(/^## Models$/gm)(page)),
        ).toHaveLength(1);
        expect(page).not.toContain("## models");
        expect(page).toMatch(/## Constructors[\s\S]*## Models/);
        expect(page).not.toContain("hidden");
        expect(page).not.toMatch(/^## (Interfaces|Variables|Functions)$/m);
      }),
    ),
  30_000,
);
