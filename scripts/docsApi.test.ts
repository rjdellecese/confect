import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Option from "effect/Option";
import { Assert, Test } from "effect/testing";
import docsConfig from "../apps/docs/docs.json" with { type: "json" };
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

const run = Effect.fnUntraced(function* (
  program: string,
  args: ReadonlyArray<string>,
) {
  const { resolve } = yield* Path.Path;
  const root = resolve(import.meta.dirname, "..");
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

export default Test.root({ label: "docsApi", shared: NodeServices.layer })(
  function* () {
    const docs = yield* Test.beforeAll(
      function* () {
        const fs = yield* FileSystem.FileSystem;
        const pages = new Map<string, string>();

        const directory = yield* fs.makeTempDirectoryScoped({
          prefix: "confect-api-",
        });
        for (const pass of ["first", "second"]) {
          const result = yield* run("bun", [
            "scripts/docsApi.ts",
            "--check",
            "--out",
            `${directory}/${pass}`,
          ]);
          Assert.strictEquals<number>(
            result.exitCode,
            0,
            result.stdout + result.stderr,
          );
        }
        const head = yield* run("git", ["rev-parse", "HEAD"]);
        Assert.strictEquals<number>(head.exitCode, 0, head.stderr);
        const revision = String.trim(head.stdout);
        const files = yield* fs.readDirectory(`${directory}/first`, {
          recursive: true,
        });
        for (const file of Array.filter(files, String.endsWith(".mdx"))) {
          const first = yield* fs.readFileString(`${directory}/first/${file}`);
          const second = yield* fs.readFileString(
            `${directory}/second/${file}`,
          );
          Assert.strictEquals(first, second, file);
          pages.set(file, first);
        }
        const firstConfig = yield* fs.readFileString(
          `${directory}/first/docs.json`,
        );
        const secondConfig = yield* fs.readFileString(
          `${directory}/second/docs.json`,
        );
        Assert.strictEquals(firstConfig, secondConfig);

        const getPage = (path: string) => Assert.present(pages.get(path), path);
        return { pages, getPage, directory, revision };
      },
      { timeout: 90_000 },
    );

    yield* Test.test(
      "keeps semantic groups and members in the outline without boilerplate labels",
    )(function* () {
      const { pages, getPage } = yield* docs;
      for (const [path, page] of pages) {
        const detailHeadings = Array.filter(
          fromMarkdown(page).children,
          (node) => node.type === "heading" && node.depth > 3,
        );
        Assert.equals(detailHeadings, [], path);
      }
      const functions = getPage("api/reference/core/FunctionSpec.mdx");
      Assert.notIncludes(functions, "**Call Signature**");
      Assert.match(
        functions,
        /^const publicQuery: \{\n {2}<\n {4}const Name_ extends string,/m,
      );
      Assert.notMatch(
        functions,
        /^\*\*(Parameters|Returns|Type Parameters)\*\*$/m,
      );
      Assert.includes(functions, "**Throws**");
      Assert.includes(functions, "## Combinators");
      Assert.includes(functions, "### FunctionSpec.middleware()");
      Assert.includes(functions, "**Middleware**");
      Assert.includes(functions, "**middlewareAttachments**");
      Assert.notMatch(
        functions,
        /^#{2,6} (Parameters|Returns|Type Parameters|Throws|Call Signature|Inherited from)$/m,
      );
      Assert.notMatch(functions, /^### .*\((function|type|class|value)\)$/m);
      Assert.includes(
        getPage("api/reference/server/ExecutionMetadata.mdx"),
        "**Service operations**",
      );
      Assert.includes(
        getPage("api/reference/server/ExecutionMetadata.mdx"),
        "### ExecutionMetadata.getFunction",
      );
      Assert.includes(
        getPage("api/reference/server/ActionRunner.mdx"),
        "### ActionRunner.runAction",
      );
      Assert.includes(
        getPage("api/reference/server/QueryStream.mdx"),
        "**bytesRead**",
      );
    });

    yield* Test.fn(
      "formats detail labels without rewriting fenced examples, tables, or anchors",
    )(() => {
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
      Assert.strictEquals(
        formatDeclarationDetails(input),
        String.replace(
          "##### `value`",
          "**`value`**",
        )(String.replace("#### Parameters", "**Parameters**")(input)),
      );
    });

    yield* Test.test(
      "renders each titled source example once in its module, as a single TypeScript fence",
    )(function* () {
      const { directory, pages, getPage } = yield* docs;
      const fs = yield* FileSystem.FileSystem;
      const { resolve } = yield* Path.Path;
      const root = resolve(import.meta.dirname, "..");
      const expected: Array<{ path: string; title: string; block: string }> =
        [];
      for (const [path, page] of pages) {
        Assert.notMatch(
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
      Assert.greaterThanOrEqualTo(expected.length, 18);
      const file = resolve(directory, "source-examples.mdx");
      yield* fs.writeFileString(
        file,
        Array.join(
          Array.map(expected, ({ block }) => block),
          "\n\n",
        ),
      );
      const formatted = yield* run("pnpm", ["oxfmt", "--write", file]);
      Assert.strictEquals<number>(formatted.exitCode, 0, formatted.stderr);
      const markdown = yield* fs.readFileString(file);
      const blocks = fromMarkdown(markdown).children;
      Assert.strictEquals(blocks.length, expected.length);
      for (const [i, { path, title }] of expected.entries()) {
        const page = getPage(path);
        const sections = String.split(title)(page);
        Assert.strictEquals(sections.length, 2, `${path}: ${title}`);
        const [example, next] = fromMarkdown(sections[1]).children;
        Assert.isTrue(example.type === "code", title);
        Assert.strictEquals(example.lang, "ts", title);
        Assert.isNull(example.meta, title);
        const block = blocks[i];
        Assert.isTrue(block.type === "code", title);
        Assert.strictEquals(example.value, block.value, title);
        Assert.notStrictEquals(next?.type, "code", title);
      }
    });

    yield* Test.test(
      "indexes middleware once under Combinators and links it from Confect constructors",
    )(function* () {
      const { getPage } = yield* docs;
      const functions = getPage("api/reference/core/FunctionSpec.mdx");
      const combinators = String.split("## Constructors")(functions)[0];
      Assert.match(
        combinators,
        /## Combinators[\s\S]*<span id="api-middleware"><\/span>\n\n### FunctionSpec\.middleware\(\)/,
      );
      Assert.strictEquals(
        Array.fromIterable(String.matchAll(/^### /gm)(combinators)).length,
        1,
      );
      Assert.notMatch(functions, /^### Builder\b/m);
      Assert.includes(
        combinators,
        "```ts\nmiddleware<MiddlewareSpec_ extends AnyMiddlewareSpec>(\n  middlewareSpec: MiddlewareSpec_ &\n",
      );
      Assert.includes(
        combinators,
        "  ...options: Args<NoInfer<MiddlewareSpec_>>\n): FunctionSpec<\n",
      );
      Assert.match(
        combinators,
        /Defined in: \[packages\/core\/src\/FunctionSpec\.ts:\d+\]/,
      );
      Assert.includes(combinators, "Pass its `options` value");
      Assert.includes(combinators, "**Throws**");
      Assert.includes(
        functions,
        "See [FunctionSpec.middleware](#api-middleware).",
      );
      Assert.match(
        functions,
        /id="api-middlewareattachments"><\/span>\s*\*\*middlewareAttachments\*\*/,
      );
      Assert.match(
        getPage("api/reference/server/FunctionImpl.mdx"),
        /^### Builder$/m,
      );
      Assert.strictEquals(
        Array.fromIterable(
          String.matchAll(/Attaches `middlewareSpec`/g)(functions),
        ).length,
        1,
      );
      const constructors = String.split("## Models")(
        String.split("## Constructors")(functions)[1],
      )[0];
      const sections = Array.drop(String.split(/^### /m)(constructors), 1);
      Assert.strictEquals(sections.length, 18);
      const methodLink =
        "[.middleware()](/api/reference/core/FunctionSpec#api-middleware)";
      for (const section of sections) {
        const name = String.split("\n")(section)[0];
        if (String.startsWith("convex")(name)) {
          Assert.match(
            section,
            /convex\w+<typeof registeredFunction>\(\)\("name"\)/,
            name,
          );
          Assert.match(
            section,
            /without\s+Effect\s+codec\s+conversion or Confect middleware/,
            name,
          );
          Assert.notIncludes(section, methodLink, name);
        } else {
          Assert.includes(section, methodLink, name);
          Assert.match(
            section,
            String.includes("Paginated")(name)
              ? /returns a page with\s+cursors/
              : /`name` must be a non-reserved JavaScript identifier/,
            name,
          );
        }
      }
    });

    yield* Test.test(
      "preserves renderer-identified semantics rather than every heading at a depth",
    )(function* () {
      const { getPage } = yield* docs;
      const service = getPage("api/reference/server/ActionRunner.mdx");
      Assert.match(
        service,
        /## Context[\s\S]*### ActionRunner \(type\)[\s\S]*## Running[\s\S]*### ActionRunner\.runAction[\s\S]*## Tags[\s\S]*### ActionRunner \(value\)/,
      );
      Assert.includes(
        service,
        "See [ActionRunner.runAction](#api-operationactionrunnerrunaction).",
      );
      Assert.match(
        getPage("api/reference/js/HttpClient.mdx"),
        /## Layers[\s\S]*### layer\(\)[\s\S]*## Services[\s\S]*### HttpClient \(type\)[\s\S]*## Tags[\s\S]*### HttpClient \(value\)/,
      );
      Assert.match(
        getPage("api/reference/ui/Query.mdx"),
        /## Constructors[\s\S]*### Service \(function\)[\s\S]*## Models[\s\S]*### Service \(type\)/,
      );
      const aliases = getPage("api/reference/server/Table.mdx");
      Assert.includes(aliases, "## Constructors");
      Assert.includes(aliases, "## Models");
      Assert.notIncludes(aliases, "## Other");
      Assert.includes(
        aliases,
        "Re-exports [make](/api/reference/core/Table#api-make)",
      );
    });

    yield* Test.test(
      "retains source categories and upstream contracts on public reexports",
    )(function* () {
      const { getPage } = yield* docs;
      for (const [module, names] of [
        [
          "server/ExecutionMetadata",
          ["DeploymentMetadata", "FunctionMetadata"],
        ],
        ["server/RequestMetadata", ["Metadata"]],
        [
          "server/TransactionMetadata",
          ["TransactionMetric", "TransactionMetrics"],
        ],
        ["server/MutationAuth", ["SignJwtClaims", "SignJwtOptions"]],
        ["test/TestConfect", ["DeploymentJwk", "DeploymentJwks"]],
      ] as const) {
        const page = getPage(`api/reference/${module}.mdx`);
        Assert.includes(page, "## Models");
        Assert.notIncludes(page, "## Other");
        for (const name of names) {
          Assert.includes(
            page,
            `### ${name}\n\n<Badge color="gray" size="sm">\n  type\n</Badge>`,
          );
        }
      }
      Assert.includes(
        getPage("api/reference/server/ExecutionMetadata.mdx"),
        "Metadata about the deployment this function is running on.",
      );
      Assert.includes(
        getPage("api/reference/server/ExecutionMetadata.mdx"),
        "region: string | null",
      );
      Assert.includes(
        getPage("api/reference/server/ExecutionMetadata.mdx"),
        "Reads the current function's name, component path, type, and visibility as",
      );
    });

    yield* Test.test(
      "renders public functions, overloads, classes, types, and inferred service operations",
    )(function* () {
      const { pages, getPage } = yield* docs;
      Assert.includes(
        getPage("api/reference/server/QueryStream.mdx"),
        '### map\n\n<Badge color="gray" size="sm">\n  function\n</Badge>',
      );
      const functions = getPage("api/reference/core/FunctionSpec.mdx");
      Assert.includes(functions, "publicQuery");
      Assert.notIncludes(functions, "**Call Signature**");
      Assert.match(
        functions,
        /Declares a read-only query that clients can call or subscribe to in the\s+Convex runtime\./,
      );
      Assert.includes(
        getPage("api/reference/core/PaginationError.mdx"),
        '<span id="api-invalidcursor"></span>',
      );
      Assert.isFalse(pages.has("api/reference/core/GenericId.mdx"));
      Assert.isFalse(pages.has("api/reference/core/Refs.mdx"));
      Assert.includes(
        getPage("api/reference/server/ActionRunner.mdx"),
        "Runs a generated public or internal action ref with decoded `args`",
      );
      Assert.match(
        getPage("api/reference/server/ActionRunner.mdx"),
        /Declared errors and\s+`SchemaError`\s+are\s+typed\s+failures;\s+unexpected\s+Convex\s+failures\s+are\s+defects\./,
      );
      Assert.match(
        getPage("api/reference/server/DatabaseReader.mdx"),
        /Selects a bound application or system table for lookups and queries without\s+reading any documents\./,
      );
      Assert.match(
        getPage("api/reference/server/DatabaseReader.mdx"),
        /Narrow the handle by `tableName` before using a\s+table-specific index/,
      );
      Assert.includes(
        getPage("api/reference/server/Table.mdx"),
        "## System tables",
      );
      Assert.includes(
        getPage("api/reference/server/Table.mdx"),
        'id="api-_storage"',
      );
      Assert.includes(
        getPage("api/reference/server/Table.mdx"),
        'id="api-_scheduled_functions"',
      );
      Assert.includes(
        getPage("api/reference/server/FunctionImpl.mdx"),
        "### Builder.make",
      );
      Assert.includes(
        getPage("api/reference/server/MiddlewareImpl.mdx"),
        "### Builders.makeByFunctionType",
      );
      Assert.includes(
        getPage("api/reference/server/HttpRouter.mdx"),
        "function make<DatabaseSchema_ extends AnyWithProps>(\n  routes: Routes<DatabaseSchema_>,\n): HttpRouter;",
      );
      Assert.match(
        getPage("api/reference/test/TestConfect.mdx"),
        /function layer<DatabaseSchema_ extends AnyWithProps>\(\s*tableNames: [\s\S]*?\s*convexSchemaDefinition: [\s\S]*?\s*modules: [\s\S]*?\): Layer<TestConfect<DatabaseSchema_>>;/,
      );
      Assert.includes(getPage("api/reference/react/index.mdx"), "useMutation");
      Assert.includes(
        getPage("api/reference/react/PaginatedQueryResult.mdx"),
        '<span id="api-paginatedqueryresultproto"></span>',
      );
      Assert.isFalse(
        pages.has(
          "api/reference/react/PaginatedQueryResult/PaginatedQueryResult.mdx",
        ),
      );
      Assert.includes(
        getPage("api/reference/server/VectorSearch.mdx"),
        "ranked `{ _id, _score }` matches",
      );
      Assert.includes(
        getPage("api/reference/server/VectorSearch.mdx"),
        "vector: number[];",
      );
      Assert.includes(
        getPage("api/reference/server/VectorSearch.mdx"),
        "_score: number",
      );
      Assert.match(
        getPage("api/reference/server/VectorSearch.mdx"),
        /The `query`\s+supplies\s+the\s+search\s+vector/,
      );
    });

    yield* Test.test(
      "keeps public error aliases and experimental QueryStream docs without internal pages",
    )(function* () {
      const { pages, getPage } = yield* docs;
      const stream = getPage("api/reference/server/QueryStream.mdx");
      Assert.includes(stream, "Experimental");
      Assert.includes(stream, '<span id="api-emptyinitialpageerror"></span>');
      Assert.includes(stream, '<span id="api-invalidpagesizeerror"></span>');
      Assert.includes(stream, '<span id="api-readbudgetexceedederror"></span>');
      Assert.notMatch(stream, /^#{2,6} makeEffect/m);
      for (const [path, content] of pages) {
        Assert.notMatch(
          path,
          /QueryStream(?!\.mdx)|\/internal\/|Registered|Registry|FunctionProvenance/,
        );
        Assert.notIncludes(content, "apps/example/");
        Assert.notIncludes(content, "test/mock-backend/fixtures/");
        Assert.notIncludes(content, "tools/local-backend/fixtures/");
      }
      Assert.notMatch(
        getPage("api/reference/server/DatabaseReader.mdx"),
        /^#{2,6} make/m,
      );
      Assert.notMatch(
        getPage("api/reference/core/FunctionSpec.mdx"),
        /^#{2,6} TypeId/m,
      );
    });

    yield* Test.test(
      "all generated page links and explicit TypeDoc anchors resolve",
    )(function* () {
      const { pages, getPage } = yield* docs;
      for (const [path, content] of pages) {
        const anchors = Array.fromIterable(
          String.matchAll(/<span id="([^"]+)"><\/span>/g)(content),
        );
        Assert.strictEquals(
          new Set(Array.map(anchors, (match) => match[1])).size,
          anchors.length,
          path,
        );
        for (const anchor of anchors) {
          Assert.match(anchor[1], /^api-/);
        }
        for (const match of String.matchAll(/\]\(([^)\s]+)\)/g)(content)) {
          const href = match[1];
          if (/^(?:https?:|mailto:)/.test(href)) {
            continue;
          }
          const [file, anchor] = String.split("#")(href);
          Assert.isTrue(
            file === "" || String.startsWith("/api/reference/")(file),
            `${path}: ${href}`,
          );
          const target = file === "" ? path : `${String.slice(1)(file)}.mdx`;
          Assert.isTrue(pages.has(target), `${path}: ${href}`);
          if (anchor !== undefined) {
            Assert.includes(
              getPage(target),
              `<span id="${anchor}"></span>`,
              `${path}: ${href}`,
            );
          }
        }
      }
    });

    yield* Test.test(
      "navigation covers every generated module and records exact source provenance",
    )(function* () {
      const { revision, pages, getPage } = yield* docs;
      const navigation = Option.getOrUndefined(
        Array.findFirst(
          docsConfig.navigation.tabs,
          (tab) => tab.tab === "API Reference",
        ),
      );
      Assert.defined(navigation);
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
      visit(navigation.groups);
      Assert.equals(
        Array.map(docsConfig.navigation.tabs, (tab) => tab.tab),
        ["Guides", "API Reference"],
      );
      Assert.notContains(paths, "getting-started/introduction.mdx");
      for (const path of pages.keys()) {
        if (path === "api/reference/index.mdx") {
          continue;
        }
        Assert.contains(paths, path);
      }
      Assert.includes(getPage("api/reference/source.mdx"), revision);
      Assert.includes(getPage("api/reference/source.mdx"), "@confect/core");
    });

    yield* Test.test({
      label:
        "groups types and values by source categories, including new domain categories",
      timeout: 30_000,
    })(function* () {
      const { directory } = yield* docs;
      const fs = yield* FileSystem.FileSystem;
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
      Assert.defined(project);
      yield* Effect.promise(() => app.generateOutputs(project));
      const page = yield* fs.readFileString(
        `${fixture}/output/categories/index.mdx`,
      );
      Assert.includes(page, "## Models");
      Assert.includes(page, "## Constructors");
      Assert.includes(page, "## Routing");
      Assert.includes(page, "## Combinators");
      Assert.includes(page, "### Builder.attach()");
      Assert.includes(page, "### Base.existing()");
      Assert.notIncludes(page, "### Builder.existing()");
      Assert.notIncludes(page, "### Builder.label");
      Assert.includes(page, "**label**");
      Assert.notIncludes(page, "The same builder.");
      Assert.strictEquals(
        Array.fromIterable(String.matchAll(/Attach a new step\./g)(page))
          .length,
        1,
      );
      Assert.includes(
        page,
        '### Widget (type)\n\n<Badge color="gray" size="sm">type</Badge>',
      );
      Assert.includes(
        page,
        '### Widget (value)\n\n<Badge color="gray" size="sm">value</Badge>',
      );
      Assert.match(page, /## Models[\s\S]*### External\n/);
      Assert.match(page, /## Specific[\s\S]*### Specific\n/);
      Assert.includes(page, "The original contract description.");
      Assert.includes(page, "readonly id: string");
      Assert.includes(
        page,
        '### make()\n\n<Badge color="gray" size="sm">function</Badge>',
      );
      Assert.includes(
        page,
        "```ts-signature\nfunction pair<const Key extends string, Value = never>(\n  key: Key,\n  value: Value,\n): [Key, Value];\n```",
      );
      Assert.notMatch(page, /\*\*(Parameters|Returns|Type Parameters)\*\*/);
      Assert.includes(page, "## HTTP");
      Assert.notIncludes(page, "## Http");
      Assert.strictEquals(
        Array.fromIterable(String.matchAll(/^## Models$/gm)(page)).length,
        1,
      );
      Assert.notIncludes(page, "## models");
      Assert.match(page, /## Constructors[\s\S]*## Models/);
      Assert.notIncludes(page, "hidden");
      Assert.notMatch(page, /^## (Interfaces|Variables|Functions)$/m);
    });
  },
);
