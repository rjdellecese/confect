import * as Formatter from "effect/Formatter";
import { Assert, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { createRequire } from "node:module";
import * as Bundler from "@confect/cli/Bundler";
import * as Schema from "effect/Schema";
import type { LeafModule } from "@confect/cli/LeafModule";
import type * as RootDependencies from "@confect/cli/RootDependencies";
import { assemblyNodesFromLeaves } from "@confect/cli/SpecAssemblyNode";
import * as templates from "@confect/cli/templates";
import { FunctionSpec, GroupSpec, Refs, Spec } from "@confect/core";
import * as NodeServices from "@effect/platform-node/NodeServices";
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
  const path = yield* Path.Path;
  const compiler = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [
      path.resolve(
        path.dirname(
          createRequire(import.meta.url).resolve("@effect/tsgo/package.json"),
        ),
        "dist/effect-tsgo.cjs",
      ),
      "tsrs",
      "-p",
      directory,
      ...args,
    ]),
  );
  const output = yield* compiler.all.pipe(Stream.decodeText(), Stream.mkString);
  const status = yield* compiler.exitCode;
  Assert.strictEquals(status, 0, output);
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

const lookupRef = (
  refs: unknown,
  path: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, unknown> => {
  const ref = Array.reduce(path, refs, (parent, segment) => {
    Assert.ok(Predicate.isObject(parent));
    return parent[segment];
  });
  Assert.ok(Predicate.isObject(ref));
  return ref;
};

const names = (prefix: string, count: number) =>
  Array.makeBy(
    count,
    (index) =>
      `${prefix}${pipe(globalThis.String(index + 1), String.padStart(3, "0"))}`,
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

export default Test.root("templates")(function* () {
  yield* Test.test(
    "exports the mutation-only signing service in generated services",
  )(function* () {
    const code = yield* templates.services({ schemaImportPath: "./schema" });
    Assert.includes(code, "MutationAuth as MutationAuth_");
    Assert.includes(
      code,
      "export const MutationAuth = MutationAuth_.MutationAuth;",
    );
    Assert.includes(
      code,
      "export type MutationAuth = typeof MutationAuth.Identifier;",
    );
  });

  yield* Test.fn(
    "emits the server builders unchanged without root dependencies",
  )(() => {
    Assert.strictEquals(
      templates.serverBuilders({
        rootDependenciesImportPaths: noRootDependencies,
      }),
      `import * as FunctionImpl_ from "@confect/server/FunctionImpl";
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
`,
    );
  });

  yield* Test.fn(
    "binds the group builders to the root dependencies through a type-only import",
  )(() => {
    const code = templates.serverBuilders({
      rootDependenciesImportPaths: {
        ...noRootDependencies,
        all: Option.some("../dependencies"),
      },
    });
    Assert.strictEquals(
      code,
      `import * as FunctionImpl_ from "@confect/server/FunctionImpl";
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
`,
    );
    Assert.notIncludes(code, "export * as GroupImpl from");
  });

  yield* Test.fn(
    "binds the function builder to each function type's root dependencies through type-only imports",
  )(() => {
    const withoutAll = templates.serverBuilders({
      rootDependenciesImportPaths: {
        ...noRootDependencies,
        query: Option.some("../dependencies.query"),
        nodeAction: Option.some("../dependencies.nodeAction"),
      },
    });
    Assert.includes(
      withoutAll,
      `import * as MiddlewareImpl_ from "@confect/server/MiddlewareImpl";
import type queryDependencies from "../dependencies.query";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type * as Layer from "effect/Layer";
import type schema from "./schema";
`,
    );
    Assert.includes(
      withoutAll,
      "export const GroupImpl = GroupImpl_.builder<Layer.Layer<never>, { readonly query: typeof queryDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
    );
    Assert.includes(
      withoutAll,
      ` * the services of the root dependencies: those every function in the group gets from
 * \`confect/dependencies.query.ts\` or \`confect/dependencies.nodeAction.ts\`.`,
    );
    Assert.includes(
      withoutAll,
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
    Assert.includes(
      withEvery,
      `import type rootDependencies from "../dependencies";
import type queryDependencies from "../dependencies.query";
import type mutationDependencies from "../dependencies.mutation";
import type actionDependencies from "../dependencies.action";
import type nodeActionDependencies from "../dependencies.nodeAction";
import type schema from "./schema";
`,
    );
    Assert.includes(
      withEvery,
      "export const GroupImpl = GroupImpl_.builder<typeof rootDependencies, { readonly query: typeof queryDependencies; readonly mutation: typeof mutationDependencies; readonly action: typeof actionDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
    );
    Assert.includes(
      withEvery,
      "export const FunctionImpl = FunctionImpl_.builder<typeof schema, { readonly query: typeof queryDependencies; readonly mutation: typeof mutationDependencies; readonly action: typeof actionDependencies; readonly nodeAction: typeof nodeActionDependencies; }>();",
    );
    Assert.notMatch(
      withEvery,
      /^import (?!type |\* as \w+_ from "@confect\/server\/)/m,
    );
  });

  yield* Test.test(
    "imports into a registry only the root dependencies for its runtime and its function types",
  )(function* () {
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
    Assert.equals(rootDependencyLines(convex), [
      'import rootDependencies from "../../dependencies";',
      'import queryDependencies from "../../dependencies.query";',
      'import mutationDependencies from "../../dependencies.mutation";',
      'import actionDependencies from "../../dependencies.action";',
    ]);
    Assert.includes(
      convex,
      "(tableNames, groupLayer, { all: rootDependencies, query: queryDependencies, mutation: mutationDependencies, action: actionDependencies });",
    );
    Assert.notIncludes(convex, "nodeAction");

    const actionsOnly = yield* registryFor(
      GroupSpec.make().addFunction(action),
      every,
    );
    Assert.equals(rootDependencyLines(actionsOnly), [
      'import rootDependencies from "../../dependencies";',
      'import actionDependencies from "../../dependencies.action";',
    ]);
    Assert.includes(
      actionsOnly,
      "([], groupLayer, { all: rootDependencies, action: actionDependencies });",
    );

    const node = yield* registryFor(
      GroupSpec.makeNode().addFunction(nodeAction),
      every,
    );
    Assert.equals(rootDependencyLines(node), [
      'import rootDependencies from "../../dependencies";',
      'import nodeActionDependencies from "../../dependencies.nodeAction";',
    ]);
    Assert.includes(
      node,
      "(groupLayer, { all: rootDependencies, nodeAction: nodeActionDependencies });",
    );
    Assert.notIncludes(node, "dependencies.action");

    const withoutAll = yield* registryFor(GroupSpec.make().addFunction(query), {
      ...every,
      all: Option.none(),
    });
    Assert.equals(rootDependencyLines(withoutAll), [
      'import queryDependencies from "../../dependencies.query";',
    ]);
    Assert.includes(
      withoutAll,
      "(tableNames, groupLayer, { query: queryDependencies });",
    );

    const unused = yield* registryFor(GroupSpec.make().addFunction(query), {
      ...noRootDependencies,
      mutation: Option.some("../../dependencies.mutation"),
      nodeAction: Option.some("../../dependencies.nodeAction"),
    });
    Assert.equals(rootDependencyLines(unused), []);
    Assert.includes(unused, "(tableNames, groupLayer);");

    const emptyNode = yield* registryFor(GroupSpec.makeNode(), {
      ...noRootDependencies,
      nodeAction: Option.some("../../dependencies.nodeAction"),
    });
    Assert.equals(rootDependencyLines(emptyNode), []);
    Assert.includes(emptyNode, "(groupLayer);");
  });

  for (const { variant, spec, imports, registration } of [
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
  ]) {
    yield* Test.test(
      `passes the root dependencies to the ${variant} registry only when the application has them`,
    )(function* () {
      const without = yield* registryFor(spec, noRootDependencies);
      Assert.strictEquals(
        without,
        `${imports}
import groupLayer from "../../notes.impl";

${registration("")}
`,
      );
      const withRootDependencies = yield* registryFor(spec, {
        ...noRootDependencies,
        all: Option.some("../../dependencies"),
      });
      Assert.strictEquals(
        withRootDependencies,
        `${imports}
import groupLayer from "../../notes.impl";
import rootDependencies from "../../dependencies";

${registration(", { all: rootDependencies }")}
`,
      );
    });
  }

  for (const useNode of [false, true]) {
    yield* Test.test(
      `keeps handler forwarding local only for isolate groups (useNode=${useNode})`,
    )(function* () {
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
      Assert.includes(code, 'import groupLayer from "../../notes.impl";');
      Assert.includes(code, 'typeof import("../../notes.spec")["default"]');
      if (useNode) {
        Assert.includes(code, "RegisteredNodeFunction.buildForGroup");
        Assert.notIncludes(
          code,
          "=> (ctx: Ctx, args: Args) => handler(ctx, args)",
        );
      } else {
        Assert.includes(
          code,
          'as RegisteredFunctions.FromGroupSpec<typeof import("../../notes.spec")["default"]>',
        );
        Assert.includes(
          code,
          "=> (ctx: Ctx, args: Args) => handler(ctx, args)",
        );
        Assert.includes(
          code,
          'RegisteredConvexFunction.register({ ...definitions["get"], handler: forward(definitions["get"].handler) })',
        );
        Assert.notIncludes(code, "forwardHandlers");
        Assert.notIncludes(code, "Match");
        Assert.notIncludes(code, "Record");
        Assert.notIncludes(code, "queryGeneric");
        Assert.notIncludes(code, 'from "convex/server"');
        Assert.notIncludes(code, "const register =");
        Assert.notIncludes(code, "RegisteredNodeFunction");
      }
    });
  }

  yield* Test.test(
    "emits nested direct bindings without evaluating schemas or wrapping native handlers",
  )(function* () {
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
        .addFunction(FunctionSpec.convexPublicQuery<typeof native>()("native")),
    });
    const code = yield* templates.registeredFunctionsForGroup({
      spec,
      tableNamesImportPath: "../tableNames",
      specImportPath: "../../notes.spec",
      implImportPath: "../../notes.impl",
      rootDependenciesImportPaths: noRootDependencies,
    });
    Assert.strictEquals(evaluations, 0);
    Assert.includes(code, '["_tag"]: {');
    Assert.includes(
      code,
      '["set"]: RegisteredConvexFunction.register({ ...definitions["_tag"]["set"], handler: forward(definitions["_tag"]["set"].handler) })',
    );
    Assert.includes(code, '["native"]: definitions["_tag"]["native"].handler');
    Assert.notIncludes(code, 'forward(definitions["_tag"]["native"]');
    Assert.notIncludes(code, "effect/");
  });

  for (const [kind, spec] of [
    ["empty", GroupSpec.make()],
    [
      "native",
      GroupSpec.make().addFunction(
        FunctionSpec.convexPublicQuery<ReturnType<typeof queryGeneric>>()(
          "native",
        ),
      ),
    ],
  ] as const) {
    yield* Test.test(
      `uses the fixed builder when there are no Confect handlers to forward (${kind})`,
    )(function* () {
      const code = yield* templates.registeredFunctionsForGroup({
        spec,
        tableNamesImportPath: "../tableNames",
        specImportPath: "../../notes.spec",
        implImportPath: "../../notes.impl",
        rootDependenciesImportPaths: noRootDependencies,
      });
      Assert.includes(code, "RegisteredFunctions.buildForGroup<");
      Assert.notIncludes(code, "const forward");
      Assert.notIncludes(code, "RegisteredConvexFunction");
    });
  }

  yield* Test.suite({
    label: "registeredFunctionsForGroup",
    shared: NodeServices.layer,
  })(function* () {
    yield* Test.test({
      label: "compiles registries whose filenames match generated bindings",
      timeout: 30_000,
    })(function* () {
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
              Assert.includes(
                contents,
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
    });
  });

  yield* Test.suite({ label: "serverBuilders", shared: NodeServices.layer })(
    function* () {
      yield* Test.test({
        label: "accepts a group that leaves only root dependencies unprovided",
        timeout: 30_000,
      })(function* () {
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
      });
    },
  );

  yield* Test.suite({ label: "schema boundaries", shared: NodeServices.layer })(
    function* () {
      yield* Test.test(
        "constructs application validators only in the deployment schema",
      )(function* () {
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
        Assert.ok(Predicate.isObject(runtime.module));
        Assert.equals(runtime.module.reads, { fields: 0 });
        Assert.notContains(
          Record.keys(runtime.metafile.inputs),
          path.join(directory, "convexSchema.ts"),
        );
        const { notes } = runtime.module;
        Assert.ok(Predicate.hasProperty(notes, "Fields"));
        const fields = notes.Fields;
        Assert.strictEquals(notes.Fields, fields);
        Assert.equals(runtime.module.reads, { fields: 1 });

        const deploy = yield* Bundler.bundle(path.join(directory, "deploy.ts"));
        Assert.includes(
          deploySource,
          'import { Table as Table_ } from "@confect/server";',
        );
        Assert.ok(Predicate.isObject(deploy.module));
        Assert.equals(deploy.module.reads, { fields: 1 });
        Assert.contains(
          Record.keys(deploy.metafile.inputs),
          path.join(directory, "convexSchema.ts"),
        );
        Assert.notContains(
          Record.keys(deploy.metafile.inputs),
          path.join(directory, "schema.ts"),
        );
        Assert.ok(Predicate.isObject(deploy.module.default));
        Assert.ok(Predicate.isObject(deploy.module.default.tables));
        Assert.equals(Record.keys(deploy.module.default.tables), ["notes"]);
      });
    },
  );

  yield* Test.suite({ label: "id", shared: NodeServices.layer })(function* () {
    for (const { tableNames, moduleResolution } of [
      { tableNames: [], moduleResolution: "Bundler" },
      { tableNames: ["notes", "users"], moduleResolution: "Bundler" },
      { tableNames: ["notes", "users"], moduleResolution: "NodeNext" },
    ]) {
      yield* Test.test({
        label: `exports matching ID types and schemas for ${Formatter.format(tableNames)} and system tables with ${moduleResolution} resolution`,
        timeout: 30_000,
      })(function* () {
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
        Assert.includes(
          contents,
          'import type { SystemTableNames } from "convex/server";',
        );
        yield* fs.writeFileString(path.join(directory, "id.ts"), contents);
        yield* fs.writeFileString(
          path.join(directory, "consumer.ts"),
          `import { expectTypeOf } from "expect-type";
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
      });
    }
  });

  yield* Test.suite({ label: "assembledSpec", shared: NodeServices.layer })(
    function* () {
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

      yield* Test.test({
        label:
          "emits precise declarations at scale with both optional property modes",
        timeout: 60_000,
      })(function* () {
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
import { expectTypeOf } from "expect-type";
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
          Assert.includes(declaration, "declare const spec:");
          Assert.includes(
            declaration,
            `GroupSpec_.NamedAt<typeof ${lastRoot}Spec, "${lastRoot}">`,
          );
          Assert.includes(
            declaration,
            `typeof nested_${lastChild}_level3_level4_${lastDeep}Spec`,
          );
          Assert.strictEquals(
            Option.getOrThrow(pipe(declaration, String.match(/typeof /g)))
              .length,
            leaves.length,
          );
          Assert.notIncludes(declaration, "effect/Schema");
          Assert.lessThan(
            String.split(declaration, "\n").length,
            leaves.length * 2 + 10,
          );
          Assert.lessThan(declaration.length, leaves.length * 240);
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
        Assert.ok(Predicate.isObject(bundled.module));
        const assembled = bundled.module.default;
        Assert.ok(Spec.isSpec(assembled));
        const groups = Spec.groups(assembled);
        Assert.strictEquals(Record.has(groups, "__proto__"), true);
        Assert.strictEquals(
          Record.has(groups.nested.groups, "__proto__"),
          true,
        );
        Assert.equals(bundled.module.schemaReads, {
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
        Assert.equals(
          sortSnapshots(groupSnapshots(groups)),
          sortSnapshots(expectedGroups),
        );

        const refs = Refs.make(assembled);
        Assert.equals(bundled.module.schemaReads, {
          args: 0,
          returns: 0,
          error: 0,
        });
        for (const leaf of leaves) {
          const ref = lookupRef(
            refs[leaf.groupPathDot === "jobs" ? "internal" : "public"],
            Array.append(leaf.pathSegments, "get"),
          );
          Assert.strictEquals(
            ref.convexFunctionName,
            `${Array.join(leaf.pathSegments, "/")}:get`,
          );
          Assert.strictEquals(ref._tag, "Confect");
        }
        Assert.equals(bundled.module.schemaReads, {
          args: 0,
          returns: 0,
          error: 0,
        });
        const nodeRef = lookupRef(refs.internal, ["jobs", "get"]);
        Assert.strictEquals(nodeRef.args, nodeRef.args);
        Assert.strictEquals(nodeRef.returns, nodeRef.returns);
        Assert.strictEquals(nodeRef.error, nodeRef.error);
        Assert.equals(bundled.module.schemaReads, {
          args: 1,
          returns: 1,
          error: 1,
        });
      });
    },
  );
});
