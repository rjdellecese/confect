import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { fileURLToPath } from "node:url";
import * as Bundler from "@confect/cli/Bundler";
import * as Schema from "effect/Schema";
import type { LeafModule } from "@confect/cli/LeafModule";
import type * as RootDependencies from "@confect/cli/RootDependencies";
import { assemblyNodesFromLeaves } from "@confect/cli/SpecAssemblyNode";
import * as templates from "@confect/cli/templates";
import { FunctionSpec, GroupSpec, Refs, Spec } from "@confect/core";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { queryGeneric } from "convex/server";

const compile = Effect.fnUntraced(function* (
  directory: string,
  ...args: Array<string>
) {
  const spawner = yield* ChildProcessSpawner;
  const compiler = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [
      fileURLToPath(
        new URL(
          "dist/effect-tsgo.cjs",
          import.meta.resolve("@effect/tsgo/package.json"),
        ),
      ),
      "tsrs",
      "-p",
      directory,
      ...args,
    ]),
  );
  const output = yield* compiler.all.pipe(Stream.decodeText(), Stream.mkString);
  const status = yield* compiler.exitCode;
  assert.strictEqual(status, 0, output);
});

const leafAt = (pathSegments: [string, ...Array<string>]): LeafModule => {
  const relativePath = `${Array.join(pathSegments, "/")}.spec.ts`;
  return {
    relativePath,
    pathSegments,
    groupPathDot: Array.join(pathSegments, "."),
    exportName: pathSegments.at(-1)!,
    specImportPath: `../${pipe(relativePath, String.slice(0, -".ts".length))}`,
  };
};

it.effect(
  "exports the mutation-only signing service in generated services",
  () =>
    Effect.gen(function* () {
      const code = yield* templates.services({ schemaImportPath: "./schema" });
      expect(code).toContain("MutationAuth as MutationAuth_");
      expect(code).toContain(
        "export const MutationAuth = MutationAuth_.MutationAuth;",
      );
      expect(code).toContain(
        "export type MutationAuth = typeof MutationAuth.Identifier;",
      );
    }),
);

const registrationDoc = `/**
 * Registration tree consumed by the generated Convex entry point. Implement
 * handlers with \`FunctionImpl.make\` from \`confect/_generated/server\`. To invoke
 * a function, pass a leaf from \`confect/_generated/refs\` to a client or runner
 * rather than importing this tree.
 *
 * @internal
 */`;

const specType = 'typeof import("../../notes.spec")["default"]';

const noRootDependencies: RootDependencies.Paths = {
  all: Option.none(),
  query: Option.none(),
  mutation: Option.none(),
  action: Option.none(),
  nodeAction: Option.none(),
};

const rootDependencyLines = (code: string) =>
  Array.filter(String.split(code, "\n"), (line) =>
    /^import \w+Dependencies from /i.test(line),
  );

const registryFor = (
  spec: GroupSpec.AnyWithProps,
  rootDependenciesImportPaths: RootDependencies.Paths,
) =>
  templates.registeredFunctionsForGroup({
    spec,
    tableNamesImportPath: "../tableNames",
    specImportPath: "../../notes.spec",
    implImportPath: "../../notes.impl",
    rootDependenciesImportPaths,
  });

it("emits the server builders unchanged without root dependencies", () => {
  expect(
    templates.serverBuilders({
      rootDependenciesImportPaths: noRootDependencies,
    }),
  ).toBe(`import * as FunctionImpl_ from "@confect/server/FunctionImpl";
import * as MiddlewareImpl_ from "@confect/server/MiddlewareImpl";
import type schema from "./schema";

/**
 * Builders for a group's implementation layer. Start with
 * \`GroupImpl.make(groupSpec)\`, provide the function and middleware layers, then
 * call \`GroupImpl.finalize\` to check completeness.
 *
 * @category re-exports
 */
export * as GroupImpl from "@confect/server/GroupImpl";
/**
 * Builder for a function implementation layer. Pass the group spec, function name,
 * and handler to \`FunctionImpl.make\`. The handler receives decoded arguments and
 * services typed to this application's database.
 *
 * @category constructors
 */
export const FunctionImpl = FunctionImpl_.builder<typeof schema>();
/**
 * Builders for middleware implementation layers typed to this application's
 * database. Use \`make\` to share an implementation, \`makeByFunctionType\` for
 * distinct handlers, or \`provides\` to supply the service declared by the
 * middleware spec.
 *
 * @category constructors
 */
export const MiddlewareImpl = MiddlewareImpl_.builder<typeof schema>();
`);
});

it("binds the group builders to the root dependencies through a type-only import", () => {
  const code = templates.serverBuilders({
    rootDependenciesImportPaths: {
      ...noRootDependencies,
      all: Option.some("../dependencies"),
    },
  });
  expect(code)
    .toBe(`import * as FunctionImpl_ from "@confect/server/FunctionImpl";
import * as GroupImpl_ from "@confect/server/GroupImpl";
import * as MiddlewareImpl_ from "@confect/server/MiddlewareImpl";
import type rootDependencies from "../dependencies";
import type schema from "./schema";

/**
 * Builders for a group's implementation layer. Start with
 * \`GroupImpl.make(groupSpec)\`, provide the function and middleware layers, then
 * call \`GroupImpl.finalize\` to check completeness. A group may leave unprovided
 * the services of the root dependencies, the default export of
 * \`confect/dependencies.ts\`.
 *
 * @category constructors
 */
export const GroupImpl = GroupImpl_.builder<typeof rootDependencies>();
/**
 * Builder for a function implementation layer. Pass the group spec, function name,
 * and handler to \`FunctionImpl.make\`. The handler receives decoded arguments and
 * services typed to this application's database.
 *
 * @category constructors
 */
export const FunctionImpl = FunctionImpl_.builder<typeof schema>();
/**
 * Builders for middleware implementation layers typed to this application's
 * database. Use \`make\` to share an implementation, \`makeByFunctionType\` for
 * distinct handlers, or \`provides\` to supply the service declared by the
 * middleware spec.
 *
 * @category constructors
 */
export const MiddlewareImpl = MiddlewareImpl_.builder<typeof schema>();
`);
  expect(code).not.toContain("export * as GroupImpl from");
});

it("binds the function builder to each function type's root dependencies through type-only imports", () => {
  const withoutAll = templates.serverBuilders({
    rootDependenciesImportPaths: {
      ...noRootDependencies,
      query: Option.some("../dependencies.query"),
      nodeAction: Option.some("../dependencies.nodeAction"),
    },
  });
  expect(withoutAll)
    .toContain(`import * as MiddlewareImpl_ from "@confect/server/MiddlewareImpl";
import type queryDependencies from "../dependencies.query";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type * as Layer from "effect/Layer";
import type schema from "./schema";
`);
  expect(withoutAll).toContain(
    "export const GroupImpl = GroupImpl_.builder<Layer.Layer<never>, { readonly query: typeof queryDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
  );
  expect(withoutAll)
    .toContain(` * the services of the root dependencies: those every function in the group gets from
 * \`confect/dependencies.query.ts\` or \`confect/dependencies.nodeAction.ts\`.`);
  expect(withoutAll).toContain(
    "export const FunctionImpl = FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
  );

  const withEvery = templates.serverBuilders({
    rootDependenciesImportPaths: {
      all: Option.some("../dependencies"),
      query: Option.some("../dependencies.query"),
      mutation: Option.some("../dependencies.mutation"),
      action: Option.some("../dependencies.action"),
      nodeAction: Option.some("../dependencies.nodeAction"),
    },
  });
  expect(withEvery)
    .toContain(`import type rootDependencies from "../dependencies";
import type queryDependencies from "../dependencies.query";
import type mutationDependencies from "../dependencies.mutation";
import type actionDependencies from "../dependencies.action";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type schema from "./schema";
`);
  expect(withEvery).toContain(
    "export const GroupImpl = GroupImpl_.builder<typeof rootDependencies, { readonly query: typeof queryDependencies; readonly mutation: typeof mutationDependencies; readonly action: typeof actionDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
  );
  expect(withEvery).toContain(
    "export const FunctionImpl = FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; readonly mutation: typeof mutationDependencies; readonly action: typeof actionDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
  );
  expect(withEvery).not.toMatch(
    /^import (?!type |\* as \w+_ from "@confect\/server\/)/m,
  );
});

it.effect(
  "imports into a registry only the root dependencies for its runtime and its function types",
  () =>
    Effect.gen(function* () {
      const every: RootDependencies.Paths = {
        all: Option.some("../../dependencies"),
        query: Option.some("../../dependencies.query"),
        mutation: Option.some("../../dependencies.mutation"),
        action: Option.some("../../dependencies.action"),
        nodeAction: Option.some("../../dependencies.nodeAction"),
      };
      const query = FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.String,
      });
      const mutation = FunctionSpec.publicMutation({
        name: "set",
        returns: () => Schema.String,
      });
      const action = FunctionSpec.publicAction({
        name: "run",
        returns: () => Schema.String,
      });
      const nodeAction = FunctionSpec.publicNodeAction({
        name: "run",
        returns: () => Schema.String,
      });

      const convex = yield* registryFor(
        GroupSpec.make()
          .addFunction(query)
          .addFunction(mutation)
          .addFunction(action),
        every,
      );
      expect(rootDependencyLines(convex)).toEqual([
        'import rootDependencies from "../../dependencies";',
        'import queryDependencies from "../../dependencies.query";',
        'import mutationDependencies from "../../dependencies.mutation";',
        'import actionDependencies from "../../dependencies.action";',
      ]);
      expect(convex).toContain(
        "(tableNames, groupLayer, { all: rootDependencies, query: queryDependencies, mutation: mutationDependencies, action: actionDependencies });",
      );
      expect(convex).not.toContain("nodeAction");

      const actionsOnly = yield* registryFor(
        GroupSpec.make().addFunction(action),
        every,
      );
      expect(rootDependencyLines(actionsOnly)).toEqual([
        'import rootDependencies from "../../dependencies";',
        'import actionDependencies from "../../dependencies.action";',
      ]);
      expect(actionsOnly).toContain(
        "([], groupLayer, { all: rootDependencies, action: actionDependencies });",
      );

      const node = yield* registryFor(
        GroupSpec.makeNode().addFunction(nodeAction),
        every,
      );
      expect(rootDependencyLines(node)).toEqual([
        'import rootDependencies from "../../dependencies";',
        'import nodeActionDependencies from "../../dependencies.nodeAction";',
      ]);
      expect(node).toContain(
        "(groupLayer, { all: rootDependencies, nodeAction: nodeActionDependencies });",
      );
      expect(node).not.toContain("dependencies.action");

      const withoutAll = yield* registryFor(
        GroupSpec.make().addFunction(query),
        { ...every, all: Option.none() },
      );
      expect(rootDependencyLines(withoutAll)).toEqual([
        'import queryDependencies from "../../dependencies.query";',
      ]);
      expect(withoutAll).toContain(
        "(tableNames, groupLayer, { query: queryDependencies });",
      );

      const unused = yield* registryFor(GroupSpec.make().addFunction(query), {
        ...noRootDependencies,
        mutation: Option.some("../../dependencies.mutation"),
        nodeAction: Option.some("../../dependencies.nodeAction"),
      });
      expect(rootDependencyLines(unused)).toEqual([]);
      expect(unused).toContain("(tableNames, groupLayer);");

      const emptyNode = yield* registryFor(GroupSpec.makeNode(), {
        ...noRootDependencies,
        nodeAction: Option.some("../../dependencies.nodeAction"),
      });
      expect(rootDependencyLines(emptyNode)).toEqual([]);
      expect(emptyNode).toContain("(groupLayer);");
    }),
);

it.effect.each([
  {
    variant: "Node",
    spec: GroupSpec.makeNode(),
    imports: 'import { RegisteredNodeFunction } from "@confect/server/node";',
    registration: (rootDependenciesArgument: string) =>
      `${registrationDoc}
export default RegisteredNodeFunction.buildForGroup<${specType}>(groupLayer${rootDependenciesArgument});`,
  },
  {
    variant: "non-forwarding",
    spec: GroupSpec.make(),
    imports: 'import { RegisteredFunctions } from "@confect/server";',
    registration: (rootDependenciesArgument: string) =>
      `${registrationDoc}
export default RegisteredFunctions.buildForGroup<${specType}>([], groupLayer${rootDependenciesArgument});`,
  },
  {
    variant: "forwarding",
    spec: GroupSpec.make().addFunction(
      FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }),
    ),
    imports: `import { ConvexFunctionDefinitions, RegisteredConvexFunction, type RegisteredFunctions } from "@confect/server";
import tableNames from "../tableNames";`,
    registration: (rootDependenciesArgument: string) =>
      `const forward = <Ctx, Args, Returns>(handler: (ctx: Ctx, args: Args) => Promise<Returns>) => (ctx: Ctx, args: Args) => handler(ctx, args);

const definitions = ConvexFunctionDefinitions.buildForGroup<${specType}>(tableNames, groupLayer${rootDependenciesArgument});

${registrationDoc}
export default {
["get"]: RegisteredConvexFunction.register({ ...definitions["get"], handler: forward(definitions["get"].handler) }),
} as RegisteredFunctions.FromGroupSpec<${specType}>;`,
  },
])(
  "passes the root dependencies to the $variant registry only when the application has them",
  ({ spec, imports, registration }) =>
    Effect.gen(function* () {
      const without = yield* registryFor(spec, noRootDependencies);
      expect(without).toBe(`${imports}
import groupLayer from "../../notes.impl";

${registration("")}
`);
      const withRootDependencies = yield* registryFor(spec, {
        ...noRootDependencies,
        all: Option.some("../../dependencies"),
      });
      expect(withRootDependencies).toBe(`${imports}
import groupLayer from "../../notes.impl";
import rootDependencies from "../../dependencies";

${registration(", { all: rootDependencies }")}
`);
    }),
);

it.effect.each([false, true])(
  "keeps handler forwarding local only for isolate groups (useNode=%s)",
  (useNode) =>
    Effect.gen(function* () {
      const code = yield* templates.registeredFunctionsForGroup({
        spec: useNode
          ? GroupSpec.makeNode()
          : GroupSpec.make().addFunction(
              FunctionSpec.publicQuery({
                name: "get",
                returns: () => Schema.String,
              }),
            ),
        tableNamesImportPath: "../tableNames",
        specImportPath: "../../notes.spec",
        implImportPath: "../../notes.impl",
        rootDependenciesImportPaths: noRootDependencies,
      });
      expect(code).toContain('import groupLayer from "../../notes.impl";');
      expect(code).toContain('typeof import("../../notes.spec")["default"]');
      if (useNode) {
        expect(code).toContain("RegisteredNodeFunction.buildForGroup");
        expect(code).not.toContain(
          "=> (ctx: Ctx, args: Args) => handler(ctx, args)",
        );
      } else {
        expect(code).toContain(
          'as RegisteredFunctions.FromGroupSpec<typeof import("../../notes.spec")["default"]>',
        );
        expect(code).toContain(
          "=> (ctx: Ctx, args: Args) => handler(ctx, args)",
        );
        expect(code).toContain(
          'RegisteredConvexFunction.register({ ...definitions["get"], handler: forward(definitions["get"].handler) })',
        );
        expect(code).not.toContain("forwardHandlers");
        expect(code).not.toContain("Match");
        expect(code).not.toContain("Record");
        expect(code).not.toContain("queryGeneric");
        expect(code).not.toContain('from "convex/server"');
        expect(code).not.toContain("const register =");
        expect(code).not.toContain("RegisteredNodeFunction");
      }
    }),
);

it.effect(
  "emits nested direct bindings without evaluating schemas or wrapping native handlers",
  () =>
    Effect.gen(function* () {
      let evaluations = 0;
      const native = queryGeneric(() => "native");
      const spec = GroupSpec.addGroupsAt(GroupSpec.make(), {
        _tag: GroupSpec.make()
          .addFunction(
            FunctionSpec.internalMutation({
              name: "set",
              returns: () => {
                evaluations++;
                return Schema.String;
              },
            }),
          )
          .addFunction(
            FunctionSpec.convexPublicQuery<typeof native>()("native"),
          ),
      });
      const code = yield* templates.registeredFunctionsForGroup({
        spec,
        tableNamesImportPath: "../tableNames",
        specImportPath: "../../notes.spec",
        implImportPath: "../../notes.impl",
        rootDependenciesImportPaths: noRootDependencies,
      });
      expect(evaluations).toBe(0);
      expect(code).toContain('["_tag"]: {');
      expect(code).toContain(
        '["set"]: RegisteredConvexFunction.register({ ...definitions["_tag"]["set"], handler: forward(definitions["_tag"]["set"].handler) })',
      );
      expect(code).toContain(
        '["native"]: definitions["_tag"]["native"].handler',
      );
      expect(code).not.toContain('forward(definitions["_tag"]["native"]');
      expect(code).not.toContain("effect/");
    }),
);

it.effect.each([
  GroupSpec.make(),
  GroupSpec.make().addFunction(
    FunctionSpec.convexPublicQuery<ReturnType<typeof queryGeneric>>()("native"),
  ),
])(
  "uses the fixed builder when there are no Confect handlers to forward",
  (spec) =>
    Effect.gen(function* () {
      const code = yield* templates.registeredFunctionsForGroup({
        spec,
        tableNamesImportPath: "../tableNames",
        specImportPath: "../../notes.spec",
        implImportPath: "../../notes.impl",
        rootDependenciesImportPaths: noRootDependencies,
      });
      expect(code).toContain("RegisteredFunctions.buildForGroup<");
      expect(code).not.toContain("const forward");
      expect(code).not.toContain("RegisteredConvexFunction");
    }),
);

const lookupRef = (
  refs: unknown,
  path: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, unknown> => {
  const ref = Array.reduce(path, refs, (parent, segment) => {
    assert(Predicate.isObject(parent));
    return parent[segment];
  });
  assert(Predicate.isObject(ref));
  return ref;
};

const names = (prefix: string, count: number) =>
  Array.makeBy(
    count,
    (index) =>
      `${prefix}${pipe(globalThis.String(index + 1), String.padStart(3, "0"))}`,
  );

layer(NodeServices.layer)("registeredFunctionsForGroup", (test) => {
  test.effect(
    "compiles registries whose filenames match generated bindings",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({
          directory: import.meta.dirname,
          prefix: "registry-alias-",
        });
        for (const { kind, spec, source } of [
          {
            kind: "Confect",
            spec: GroupSpec.make().addFunction(
              FunctionSpec.publicQuery({
                name: "get",
                returns: () => Schema.String,
              }),
            ),
            source: `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }));`,
          },
          {
            kind: "native",
            spec: GroupSpec.make().addFunction(
              FunctionSpec.convexPublicQuery<ReturnType<typeof queryGeneric>>()(
                "get",
              ),
            ),
            source: `import { FunctionSpec, GroupSpec } from "@confect/core";
import { queryGeneric } from "convex/server";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery<ReturnType<typeof queryGeneric>>()("get"));`,
          },
          {
            kind: "Node",
            spec: GroupSpec.makeNode(),
            source: `import { GroupSpec } from "@confect/core";
export default GroupSpec.makeNode();`,
          },
        ]) {
          const directory = path.join(root, kind);
          yield* fs.makeDirectory(directory);
          yield* fs.writeFileString(
            path.join(directory, "tableNames.ts"),
            templates.tableNames([]),
          );
          yield* fs.writeFileString(
            path.join(directory, "dependencies.ts"),
            `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
export class Greeting extends Context.Service<Greeting, string>()("Greeting") {}
export default Layer.succeed(Greeting, "hello");`,
          );
          yield* Effect.forEach(
            [
              "notes",
              "rootDependencies",
              "forward",
              "definitions",
              "ConvexFunctionDefinitions",
              "RegisteredConvexFunction",
              "RegisteredFunctions",
              "RegisteredNodeFunction",
              "databaseSchema",
              "tableNames",
              "groupLayer",
            ],
            (name) =>
              Effect.gen(function* () {
                yield* fs.writeFileString(
                  path.join(directory, `${name}.spec.ts`),
                  source,
                );
                yield* fs.writeFileString(
                  path.join(directory, `${name}.impl.ts`),
                  `import type * as GroupImpl from "@confect/server/GroupImpl";
import type * as Layer from "effect/Layer";
declare const implementation: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>;
export default implementation;`,
                );
                const contents = yield* templates.registeredFunctionsForGroup({
                  spec,
                  tableNamesImportPath: "./tableNames",
                  specImportPath: `./${name}.spec`,
                  implImportPath: `./${name}.impl`,
                  rootDependenciesImportPaths: noRootDependencies,
                });
                expect(contents).toContain(
                  `import groupLayer from "./${name}.impl";`,
                );
                yield* fs.writeFileString(
                  path.join(directory, `${name}.registry.ts`),
                  contents,
                );
                const withRootDependencies =
                  yield* templates.registeredFunctionsForGroup({
                    spec,
                    tableNamesImportPath: "./tableNames",
                    specImportPath: `./${name}.spec`,
                    implImportPath: `./${name}.impl`,
                    rootDependenciesImportPaths: {
                      ...noRootDependencies,
                      all: Option.some("./dependencies"),
                    },
                  });
                yield* fs.writeFileString(
                  path.join(directory, `${name}.rootRegistry.ts`),
                  withRootDependencies,
                );
              }),
            { concurrency: 1 },
          );
        }
        yield* fs.writeFileString(
          path.join(root, "tsconfig.json"),
          `{
            "compilerOptions": {
              "strict": true,
              "noEmit": true,
              "noUnusedLocals": true,
              "noUnusedParameters": true,
              "exactOptionalPropertyTypes": true,
              "skipLibCheck": true,
              "module": "ESNext",
              "moduleResolution": "Bundler",
              "target": "ESNext",
              "verbatimModuleSyntax": true
            },
            "include": ["*/*.ts"]
          }`,
        );
        yield* compile(root);
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );
});

layer(NodeServices.layer)("serverBuilders", (test) => {
  test.effect(
    "accepts a group that leaves only root dependencies unprovided",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({
          directory: import.meta.dirname,
          prefix: "root-dependencies-",
        });
        const generated = path.join(directory, "_generated");
        yield* fs.makeDirectory(generated);
        const schema = yield* templates.runtimeSchema({ tableModules: [] });
        yield* fs.writeFileString(path.join(generated, "schema.ts"), schema);
        yield* fs.writeFileString(
          path.join(generated, "tableNames.ts"),
          templates.tableNames([]),
        );
        yield* fs.writeFileString(
          path.join(generated, "server.ts"),
          templates.serverBuilders({
            rootDependenciesImportPaths: {
              ...noRootDependencies,
              all: Option.some("../dependencies"),
            },
          }),
        );
        yield* fs.writeFileString(
          path.join(directory, "services.ts"),
          `import * as Context from "effect/Context";
export class Greeting extends Context.Service<Greeting, string>()("Greeting") {}
export class Farewell extends Context.Service<Farewell, string>()("Farewell") {}`,
        );
        yield* fs.writeFileString(
          path.join(directory, "dependencies.ts"),
          `import * as Layer from "effect/Layer";
import { Greeting } from "./services";
export default Layer.succeed(Greeting, "hello");`,
        );
        yield* fs.writeFileString(
          path.join(directory, "notes.spec.ts"),
          `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make()
  .addFunction(FunctionSpec.publicQuery({ name: "greet", returns: () => Schema.String }));`,
        );
        yield* fs.writeFileString(
          path.join(directory, "notes.impl.ts"),
          `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import notesSpec from "./notes.spec";
import { Farewell, Greeting } from "./services";

const greet = FunctionImpl.make(notesSpec, "greet", () =>
  Effect.gen(function* () {
    return yield* Greeting;
  }),
);

const farewell = FunctionImpl.make(notesSpec, "greet", () =>
  Effect.gen(function* () {
    return yield* Farewell;
  }),
);

const needsFarewell = GroupImpl.make(notesSpec).pipe(Layer.provide(farewell));
// @ts-expect-error
export const rejected = GroupImpl.finalize(needsFarewell);

export default GroupImpl.make(notesSpec).pipe(
  Layer.provide(greet),
  GroupImpl.finalize,
);`,
        );
        const registry = yield* templates.registeredFunctionsForGroup({
          spec: GroupSpec.make().addFunction(
            FunctionSpec.publicQuery({
              name: "greet",
              returns: () => Schema.String,
            }),
          ),
          tableNamesImportPath: "./tableNames",
          specImportPath: "../notes.spec",
          implImportPath: "../notes.impl",
          rootDependenciesImportPaths: {
            ...noRootDependencies,
            all: Option.some("../dependencies"),
          },
        });
        yield* fs.writeFileString(
          path.join(generated, "registry.ts"),
          registry,
        );
        yield* fs.writeFileString(
          path.join(directory, "tsconfig.json"),
          `{
            "compilerOptions": {
              "strict": true,
              "noEmit": true,
              "noUnusedLocals": true,
              "noUnusedParameters": true,
              "exactOptionalPropertyTypes": true,
              "skipLibCheck": true,
              "module": "ESNext",
              "moduleResolution": "Bundler",
              "target": "ESNext",
              "verbatimModuleSyntax": true
            },
            "include": ["*.ts", "_generated/*.ts"]
          }`,
        );
        yield* compile(directory);
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );
});

layer(NodeServices.layer)("schema boundaries", (test) => {
  test.effect(
    "constructs application validators only in the deployment schema",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs
          .makeTempDirectoryScoped({
            directory: import.meta.dirname,
            prefix: "schema-boundary-",
          })
          .pipe(Effect.flatMap(fs.realPath));
        yield* fs.makeDirectory(path.join(directory, "tables"));
        yield* fs.writeFileString(
          path.join(directory, "reads.ts"),
          "export const reads = { fields: 0 };\n",
        );
        yield* fs.writeFileString(
          path.join(directory, "tables/notes.ts"),
          `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { reads } from "../reads";

export default Table.make(() => {
  reads.fields++;
  return Schema.Struct({ title: Schema.String });
})("notes");
`,
        );
        const tableModules = [
          { tableName: "notes", importPath: "./tables/notes" },
        ];
        const runtimeSource = yield* templates.runtimeSchema({ tableModules });
        const deploySource = yield* templates.convexSchema({ tableModules });
        yield* fs.writeFileString(
          path.join(directory, "schema.ts"),
          runtimeSource,
        );
        yield* fs.writeFileString(
          path.join(directory, "convexSchema.ts"),
          deploySource,
        );
        yield* fs.writeFileString(
          path.join(directory, "runtime.ts"),
          `export { default } from "./schema";
export { reads } from "./reads";
export { default as notes } from "./tables/notes";
`,
        );
        yield* fs.writeFileString(
          path.join(directory, "deploy.ts"),
          `export { default } from "./convexSchema";
export { reads } from "./reads";
`,
        );

        const runtime = yield* Bundler.bundle(
          path.join(directory, "runtime.ts"),
        );
        assert(Predicate.isObject(runtime.module));
        expect(runtime.module.reads).toEqual({ fields: 0 });
        expect(Record.keys(runtime.metafile.inputs)).not.toContain(
          path.join(directory, "convexSchema.ts"),
        );
        const { notes } = runtime.module;
        assert(Predicate.hasProperty(notes, "Fields"));
        const fields = notes.Fields;
        expect(notes.Fields).toBe(fields);
        expect(runtime.module.reads).toEqual({ fields: 1 });

        const deploy = yield* Bundler.bundle(path.join(directory, "deploy.ts"));
        expect(deploySource).toContain(
          'import { Table as Table_ } from "@confect/server";',
        );
        assert(Predicate.isObject(deploy.module));
        expect(deploy.module.reads).toEqual({ fields: 1 });
        expect(Record.keys(deploy.metafile.inputs)).toContain(
          path.join(directory, "convexSchema.ts"),
        );
        expect(Record.keys(deploy.metafile.inputs)).not.toContain(
          path.join(directory, "schema.ts"),
        );
        assert(Predicate.isObject(deploy.module.default));
        assert(Predicate.isObject(deploy.module.default.tables));
        expect(Record.keys(deploy.module.default.tables)).toEqual(["notes"]);
      }).pipe(Effect.scoped),
  );
});

layer(NodeServices.layer)("component bindings", (test) => {
  test.effect(
    "emits portable declarations with public-only, installation-specific backend refs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({
          directory: import.meta.dirname,
          prefix: "component-",
        });
        const write = (file: string, contents: string) =>
          fs.writeFileString(path.join(directory, file), contents);
        yield* write("package.json", '{"type":"module"}');
        yield* write(
          "tsconfig.json",
          `{
          "compilerOptions": {
            "strict": true, "skipLibCheck": true, "module": "ESNext", "moduleResolution": "Bundler",
            "target": "ESNext", "declaration": true, "outDir": "dist"
          }
        }`,
        );
        yield* write("tableNames.ts", templates.tableNames(["items"]));
        yield* write("id.ts", templates.renderId("counter"));
        yield* write("contract.ts", templates.contract("counter"));
        yield* write("refs.ts", templates.componentRefs);
        const spec = yield* templates.assembledSpec({
          nodes: assemblyNodesFromLeaves([
            {
              ...leafAt(["counter", "counter"]),
              specImportPath: "./counter.spec.js",
            },
          ]),
        });
        yield* write("spec.ts", spec);
        yield* write(
          "counter.spec.ts",
          `import { GroupSpec, FunctionSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "./id.js";
export default GroupSpec.make()
  .addFunction(FunctionSpec.publicQuery({ name: "get", returns: () => Id("items") }))
  .addFunction(FunctionSpec.internalQuery({ name: "secret", returns: () => Schema.String }));`,
        );
        yield* fs.makeDirectory(path.join(directory, "_generated"));
        yield* write(
          "_generated/component.ts",
          `import type { FunctionReference } from "convex/server";
export type ComponentApi<Name extends string> = {
  counter: { counter: { get: FunctionReference<"query", "internal", {}, string, Name> } };
};`,
        );
        const registry = yield* templates.components({
          components: Array.map(["first", "second"], (name) => ({
            name,
            typeImportPath: ".",
          })),
        });
        yield* write("components.ts", registry);
        yield* write(
          "consumer.ts",
          `import { Component, type Ref } from "@confect/core";
import { components } from "./components.js";
import contract from "./contract.js";
const first = Component.bind(components.first, contract).counter.counter;
const second = Component.bind(components.second, contract).counter.counter;
const backend: Ref.AnyInternal = first.get;
// @ts-expect-error
first.secret;
// @ts-expect-error
const client: Ref.AnyPublic = first.get;
declare const id: Ref.Returns<typeof first.get>;
// @ts-expect-error
const wrong: Ref.Returns<typeof second.get> = id;`,
        );
        yield* compile(directory);
        const emitted = yield* fs.readFileString(
          path.join(directory, "dist/contract.js"),
        );
        expect(emitted).toContain('from "./spec.js"');
        const spawner = yield* ChildProcessSpawner;
        const load = yield* spawner.spawn(
          ChildProcess.make(process.execPath, [
            path.join(directory, "dist/contract.js"),
          ]),
        );
        const output = yield* load.all.pipe(
          Stream.decodeText(),
          Stream.mkString,
        );
        const exit = yield* load.exitCode;
        assert.strictEqual(exit, 0, output);
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );
});

layer(NodeServices.layer)("id", (test) => {
  test.effect.each([
    { tableNames: [], moduleResolution: "Bundler" },
    { tableNames: ["notes", "users"], moduleResolution: "Bundler" },
    { tableNames: ["notes", "users"], moduleResolution: "NodeNext" },
  ])(
    "exports matching ID types and schemas for $tableNames and system tables with $moduleResolution resolution",
    ({ tableNames, moduleResolution }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({
          directory: import.meta.dirname,
          prefix: "id-",
        });
        yield* fs.writeFileString(
          path.join(directory, "package.json"),
          '{"type":"module"}',
        );
        const contents = templates.id;
        yield* fs.writeFileString(
          path.join(directory, "tableNames.ts"),
          templates.tableNames(tableNames),
        );
        expect(contents).toContain(
          'import type { SystemTableNames } from "convex/server";',
        );
        yield* fs.writeFileString(path.join(directory, "id.ts"), contents);
        yield* fs.writeFileString(
          path.join(directory, "consumer.ts"),
          `import { expectTypeOf } from "vitest";
import type { GenericId } from "convex/values";
import type { SystemTableNames } from "convex/server";
import { Id } from "./id.js";
import type { Id as IdType, TableNames } from "./id.js";

expectTypeOf<TableNames>().toEqualTypeOf<${
            tableNames.length === 0
              ? "never"
              : Array.join(
                  Array.map(tableNames, (name) => `"${name}"`),
                  " | ",
                )
          }>();
expectTypeOf<Parameters<typeof Id>[0]>().toEqualTypeOf<TableNames | SystemTableNames>();
${Array.join(
  Array.map(
    [...tableNames, "_storage", "_scheduled_functions"],
    (
      name,
    ) => `expectTypeOf<Id<"${name}">>().toEqualTypeOf<GenericId<"${name}">>();
expectTypeOf<IdType<"${name}">>().toEqualTypeOf<GenericId<"${name}">>();
expectTypeOf(Id("${name}").Type).toEqualTypeOf<Id<"${name}">>();
expectTypeOf(Id("${name}").Encoded).toEqualTypeOf<Id<"${name}">>();`,
  ),
  "\n",
)}
// @ts-expect-error
Id("missing");
// @ts-expect-error
export type Missing = Id<"missing">;
// @ts-expect-error
export const wrongTable: Id<"_storage"> = "" as Id<"_scheduled_functions">;
// @ts-expect-error
export const plainString: Id<"_storage"> = "not-an-id";
`,
        );
        yield* fs.writeFileString(
          path.join(directory, "tsconfig.json"),
          `{
            "compilerOptions": {
              "strict": true,
              "noEmit": true,
              "skipLibCheck": true,
              "module": "${moduleResolution === "NodeNext" ? "NodeNext" : "ESNext"}",
              "moduleResolution": "${moduleResolution}",
              "target": "ESNext",
              "verbatimModuleSyntax": true
            },
            "include": ["*.ts"]
          }`,
        );
        yield* compile(directory);
      }).pipe(Effect.scoped),
    { timeout: 30_000 },
  );
});

layer(NodeServices.layer)("assembledSpec", (test) => {
  interface GroupSnapshot {
    readonly path: ReadonlyArray<string>;
    readonly name: string;
    readonly runtime: GroupSpec.AnyWithProps["runtime"];
    readonly functions: ReadonlyArray<{
      readonly name: string;
      readonly runtimeAndFunctionType: FunctionSpec.RuntimeAndFunctionType<FunctionSpec.AnyWithProps>;
      readonly visibility: FunctionSpec.FunctionVisibility<FunctionSpec.AnyWithProps>;
    }>;
  }

  const groupSnapshots = (
    groups: Record.ReadonlyRecord<string, GroupSpec.AnyWithProps>,
    parentPath: ReadonlyArray<string> = [],
  ): ReadonlyArray<GroupSnapshot> =>
    Array.flatMap(Record.toEntries(groups), ([name, group]) => {
      const path = Array.append(parentPath, name);
      const snapshot: GroupSnapshot = {
        path,
        name: group.name,
        runtime: group.runtime,
        functions: Array.map(Record.values(group.functions), (fn) => ({
          name: fn.name,
          runtimeAndFunctionType: fn.runtimeAndFunctionType,
          visibility: fn.functionVisibility,
        })),
      };
      return Array.prepend(groupSnapshots(group.groups, path), snapshot);
    });

  const sortSnapshots = Array.sortBy<ReadonlyArray<GroupSnapshot>>(
    Order.mapInput(Order.String, (group: GroupSnapshot) =>
      Array.join(group.path, "/"),
    ),
  );

  test.effect(
    "emits precise declarations at scale with both optional property modes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({
          directory: import.meta.dirname,
          prefix: "spec-",
        });

        const rootNames = ["Group", ...names("g", 600)];
        const childNames = names("c", 300);
        const deepNames = names("d", 100);
        const lastRoot = rootNames.at(-1)!;
        const lastChild = childNames.at(-1)!;
        const lastDeep = deepNames.at(-1)!;
        const leaves: Array<LeafModule> = [
          ...Array.map(rootNames, (name) => leafAt([name])),
          leafAt(["nested"]),
          ...Array.map(childNames, (name) => leafAt(["nested", name])),
          leafAt(["nested", lastChild, "level3"]),
          ...Array.map(deepNames, (name) =>
            leafAt(["nested", lastChild, "level3", "level4", name]),
          ),
          leafAt(["jobs"]),
          leafAt(["__proto__"]),
          leafAt(["nested", "__proto__"]),
        ];
        yield* fs.makeDirectory(path.join(directory, "_generated"));
        yield* fs.writeFileString(
          path.join(directory, "schemaReads.ts"),
          "export const schemaReads = { args: 0, returns: 0, error: 0 };\n",
        );
        yield* fs.writeFileString(
          path.join(directory, "groups.ts"),
          `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { schemaReads } from "./schemaReads";

const args = () => { schemaReads.args++; return { id: Schema.String }; };
const returns = () => { schemaReads.returns++; return Schema.String; };
const error = () => { schemaReads.error++; return Schema.String; };
export const queryGroup = () => GroupSpec.make().addFunction(
  FunctionSpec.publicQuery({ name: "get", args, returns }),
);
export const nodeGroup = () => GroupSpec.makeNode().addFunction(
  FunctionSpec.internalNodeAction({ name: "get", args, returns, error }),
);
`,
        );
        yield* Effect.forEach(
          leaves,
          (leaf) =>
            Effect.gen(function* () {
              const target = path.join(directory, leaf.relativePath);
              const factory =
                leaf.groupPathDot === "jobs" ? "nodeGroup" : "queryGroup";
              const groupsImport =
                leaf.pathSegments.length === 1
                  ? "./groups"
                  : `${pipe("../", String.repeat(leaf.pathSegments.length - 1))}groups`;
              yield* fs.makeDirectory(path.dirname(target), {
                recursive: true,
              });
              yield* fs.writeFileString(
                target,
                `import { ${factory} } from "${groupsImport}";\nexport default ${factory}();\n`,
              );
            }),
          { concurrency: 8 },
        );
        const specSource = yield* templates.assembledSpec({
          nodes: assemblyNodesFromLeaves(leaves),
        });
        yield* fs.writeFileString(
          path.join(directory, "_generated", "spec.ts"),
          specSource,
        );
        const consumer = `import { Refs, Spec } from "@confect/core";
import { expectTypeOf } from "vitest";
import spec from "./_generated/spec";

const refs = Refs.make(spec);

const last = refs.public.${lastRoot}.get;
const nested = refs.public.nested.${lastChild}.get;
const deep = refs.public.nested.${lastChild}.level3.level4.${lastDeep}.get;
const parent = refs.public.nested.get;
const middle = refs.public.nested.${lastChild}.level3.get;
const node = refs.internal.jobs.get;
const rootProto = refs.public.__proto__.get;
const nestedProto = refs.public.nested.__proto__.get;
expectTypeOf<keyof typeof refs.public>().toEqualTypeOf<${Array.join(
          Array.map(
            [...rootNames, "nested", "__proto__"],
            (name) => `"${name}"`,
          ),
          " | ",
        )}>();
expectTypeOf<keyof typeof refs.public.nested>().toEqualTypeOf<${Array.join(
          Array.map([...childNames, "get", "__proto__"], (name) => `"${name}"`),
          " | ",
        )}>();
expectTypeOf(last["~Args"]).toEqualTypeOf<{ readonly id: string }>();
expectTypeOf(nested).toEqualTypeOf<typeof last>();
expectTypeOf(parent).toEqualTypeOf<typeof last>();
expectTypeOf(middle).toEqualTypeOf<typeof last>();
expectTypeOf(rootProto).toEqualTypeOf<typeof last>();
expectTypeOf(nestedProto).toEqualTypeOf<typeof last>();
expectTypeOf(deep["~Returns"]).toEqualTypeOf<string>();
expectTypeOf(deep["~FunctionVisibility"]).toEqualTypeOf<"public">();
expectTypeOf(deep["~Error"]).toEqualTypeOf<never>();
expectTypeOf(node["~RuntimeAndFunctionType"]).toEqualTypeOf<{ readonly runtime: "Node"; readonly functionType: "action" }>();
expectTypeOf(node["~Error"]).toEqualTypeOf<string>();
expectTypeOf(Spec.groups(spec).${lastRoot}.name).toEqualTypeOf<"${lastRoot}">();
// @ts-expect-error
const missing = refs.public.missing;
// @ts-expect-error
const missingDeep = refs.public.nested.${lastChild}.level3.level4.missing;
// @ts-expect-error
const privateNode = refs.public.jobs;
// @ts-expect-error
const wrongArgs: typeof deep["~Args"] = { id: 1 };
`;
        for (const exactOptionalPropertyTypes of [true, false]) {
          yield* fs.writeFileString(
            path.join(directory, "consumer.ts"),
            consumer,
          );
          yield* fs.writeFileString(
            path.join(directory, "tsconfig.json"),
            `{
            "compilerOptions": {
              "strict": true,
              "declaration": true,
              "emitDeclarationOnly": true,
              "outDir": "declarations",
              "exactOptionalPropertyTypes": ${exactOptionalPropertyTypes},
              "skipLibCheck": true,
              "module": "ESNext",
              "moduleResolution": "Bundler",
              "target": "ESNext",
              "verbatimModuleSyntax": true
            },
            "files": ["consumer.ts"]
          }`,
          );
          yield* compile(directory);
          const declaration = yield* fs.readFileString(
            path.join(directory, "declarations", "_generated", "spec.d.ts"),
          );
          expect(declaration).toContain("declare const spec:");
          expect(declaration).toContain(
            `GroupSpec_.NamedAt<typeof ${lastRoot}Spec, "${lastRoot}">`,
          );
          expect(declaration).toContain(
            `typeof nested_${lastChild}_level3_level4_${lastDeep}Spec`,
          );
          expect(
            Option.getOrNull(pipe(declaration, String.match(/typeof /g))),
          ).toHaveLength(leaves.length);
          expect(declaration).not.toContain("effect/Schema");
          expect(String.split(declaration, "\n").length).toBeLessThan(
            leaves.length * 2 + 10,
          );
          expect(declaration.length).toBeLessThan(leaves.length * 240);
          yield* fs.writeFileString(
            path.join(directory, "consumer.ts"),
            pipe(
              consumer,
              String.replace(
                '"./_generated/spec"',
                '"./declarations/_generated/spec"',
              ),
            ),
          );
          yield* compile(
            directory,
            "--noEmit",
            "--emitDeclarationOnly",
            "false",
          );
        }
        const runtimeEntry = path.join(directory, "runtime.ts");
        yield* fs.writeFileString(
          runtimeEntry,
          `export { default } from "./_generated/spec";
export { schemaReads } from "./schemaReads";
`,
        );
        const bundled = yield* Bundler.bundle(runtimeEntry);
        assert(Predicate.isObject(bundled.module));
        const assembled = bundled.module.default;
        assert(Spec.isSpec(assembled));
        const groups = Spec.groups(assembled);
        expect(Record.has(groups, "__proto__")).toBe(true);
        expect(Record.has(groups.nested.groups, "__proto__")).toBe(true);
        expect(bundled.module.schemaReads).toEqual({
          args: 0,
          returns: 0,
          error: 0,
        });

        const expectedGroups = Array.append(
          Array.map(leaves, (leaf): GroupSnapshot => ({
            path: leaf.pathSegments,
            name: leaf.exportName,
            runtime: leaf.groupPathDot === "jobs" ? "Node" : "Convex",
            functions: [
              {
                name: "get",
                runtimeAndFunctionType:
                  leaf.groupPathDot === "jobs"
                    ? { runtime: "Node", functionType: "action" }
                    : { runtime: "Convex", functionType: "query" },
                visibility:
                  leaf.groupPathDot === "jobs" ? "internal" : "public",
              },
            ],
          })),
          {
            path: ["nested", lastChild, "level3", "level4"],
            name: "level4",
            runtime: "Convex",
            functions: [],
          } satisfies GroupSnapshot,
        );
        expect(sortSnapshots(groupSnapshots(groups))).toEqual(
          sortSnapshots(expectedGroups),
        );

        const refs = Refs.make(assembled);
        expect(bundled.module.schemaReads).toEqual({
          args: 0,
          returns: 0,
          error: 0,
        });
        for (const leaf of leaves) {
          const ref = lookupRef(
            refs[leaf.groupPathDot === "jobs" ? "internal" : "public"],
            Array.append(leaf.pathSegments, "get"),
          );
          expect(ref.convexFunctionName).toBe(
            `${Array.join(leaf.pathSegments, "/")}:get`,
          );
          expect(ref._tag).toBe("Confect");
        }
        expect(bundled.module.schemaReads).toEqual({
          args: 0,
          returns: 0,
          error: 0,
        });
        const nodeRef = lookupRef(refs.internal, ["jobs", "get"]);
        expect(nodeRef.args).toBe(nodeRef.args);
        expect(nodeRef.returns).toBe(nodeRef.returns);
        expect(nodeRef.error).toBe(nodeRef.error);
        expect(bundled.module.schemaReads).toEqual({
          args: 1,
          returns: 1,
          error: 1,
        });
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );
});
