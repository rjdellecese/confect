import { FunctionSpec, GroupSpec, MiddlewareSpec, Ref } from "@confect/core";
import {
  Dependency,
  FunctionImpl,
  GroupImpl,
  MiddlewareImpl,
  RegisteredFunctions,
} from "@confect/server";
import { RegisteredNodeFunction } from "@confect/server/node";
import { describe, expect, it } from "@effect/vitest";
import { queryGeneric } from "convex/server";
import { v } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { TestConfect as TestConfect_ } from "../../../test/src";
import convexSchema from "./fixtures/confect/_generated/convexSchema";
import type databaseSchema from "./fixtures/confect/_generated/schema";
import tableNames from "./fixtures/confect/_generated/tableNames";
import * as TestConfect from "./TestConfect";

class Greeter extends Context.Service<
  Greeter,
  { readonly greet: (name: string) => string }
>()("@confect/server/test/mock-backend/dependency.test/Greeter") {}

class Greeting extends Context.Service<Greeting, string>()(
  "@confect/server/test/mock-backend/dependency.test/Greeting",
) {}

const GreeterLive = Layer.effect(
  Greeter,
  Effect.map(Effect.service(Greeting), (greeting) => ({
    greet: (name: string) => `${greeting}, ${name}`,
  })),
);

const args = () => ({ name: Schema.String });
const returns = () => Schema.String;

const client = <Registered>(registered: Registered) =>
  Effect.gen(function* () {
    const services = yield* Layer.build(
      TestConfect_.layer<typeof databaseSchema>(tableNames, convexSchema, {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/dependencies.ts": () => Promise.resolve(registered),
      }),
    );
    return yield* Effect.service(TestConfect.TestConfect).pipe(
      Effect.provideContext(services),
    );
  }).pipe(Effect.scoped);

const greet = Effect.fnUntraced(function* (name: string) {
  const greeter = yield* Greeter;
  return greeter.greet(name);
});

describe("Dependency", () => {
  it.effect(
    "builds the layers for each invocation and closes their scope when it ends",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        const query = FunctionSpec.publicQuery({
          name: "query",
          args,
          returns,
        });
        const mutation = FunctionSpec.publicMutation({
          name: "mutation",
          args,
          returns,
        });
        const action = FunctionSpec.publicAction({
          name: "action",
          args,
          returns,
        });
        const group = GroupSpec.make()
          .addFunction(query)
          .addFunction(mutation)
          .addFunction(action);
        const groupLayer = GroupImpl.make(group).pipe(
          Layer.provide(
            FunctionImpl.make(group, "query", ({ name }) => greet(name)),
          ),
          Layer.provide(
            FunctionImpl.make(group, "mutation", ({ name }) => greet(name)),
          ),
          Layer.provide(
            FunctionImpl.make(group, "action", ({ name }) => greet(name)),
          ),
          Layer.provide(
            Dependency.layer(
              Layer.effect(
                Greeter,
                Effect.acquireRelease(
                  Effect.sync(() => {
                    events.push("acquire");
                    return {
                      greet: (name: string) => {
                        events.push(`greet ${name}`);
                        return `Hello, ${name}`;
                      },
                    };
                  }),
                  () => Effect.sync(() => events.push("release")),
                ),
              ),
            ),
          ),
          GroupImpl.finalize,
        );
        const registered = RegisteredFunctions.buildForGroup<typeof group>(
          tableNames,
          groupLayer,
        );
        expect(events).toEqual([]);

        const c = yield* client(registered);
        const result1 = yield* c.query(Ref.make("dependencies", query), {
          name: "a",
        });
        expect(result1).toBe("Hello, a");
        const result2 = yield* c.mutation(Ref.make("dependencies", mutation), {
          name: "b",
        });
        expect(result2).toBe("Hello, b");
        const result3 = yield* c.action(Ref.make("dependencies", action), {
          name: "c",
        });
        expect(result3).toBe("Hello, c");
        expect(events).toEqual([
          "acquire",
          "greet a",
          "release",
          "acquire",
          "greet b",
          "release",
          "acquire",
          "greet c",
          "release",
        ]);
      }),
  );

  it.effect("provides the layers to Node actions", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const action = FunctionSpec.publicNodeAction({
        name: "action",
        args,
        returns,
      });
      const group = GroupSpec.makeNode().addFunction(action);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "action", ({ name }) => greet(name)),
        ),
        Layer.provide(
          Dependency.layer(
            Layer.effect(
              Greeter,
              Effect.acquireRelease(
                Effect.sync(() => {
                  events.push("acquire");
                  return { greet: (name: string) => `Hello, ${name}` };
                }),
                () => Effect.sync(() => events.push("release")),
              ),
            ),
          ),
        ),
        GroupImpl.finalize,
      );
      const registered =
        RegisteredNodeFunction.buildForGroup<typeof group>(groupLayer);
      const c = yield* client(registered);
      const ref = Ref.make("dependencies", action);
      const first = yield* c.action(ref, { name: "a" });
      const second = yield* c.action(ref, { name: "b" });
      expect([first, second]).toEqual(["Hello, a", "Hello, b"]);
      expect(events).toEqual(["acquire", "release", "acquire", "release"]);
    }),
  );

  it.effect("feeds a layer with the layers provided after it", () =>
    Effect.gen(function* () {
      const query = FunctionSpec.publicQuery({ name: "query", args, returns });
      const group = GroupSpec.make().addFunction(query);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)),
        ),
        Layer.provide(Dependency.layer(GreeterLive)),
        Layer.provide(Dependency.layer(Layer.succeed(Greeting, "Howdy"))),
        GroupImpl.finalize,
      );
      const c = yield* client(
        RegisteredFunctions.buildForGroup<typeof group>(tableNames, groupLayer),
      );
      const result4 = yield* c.query(Ref.make("dependencies", query), {
        name: "a",
      });
      expect(result4).toBe("Howdy, a");
    }),
  );

  it.effect("feeds a layer provided to a single function layer", () =>
    Effect.gen(function* () {
      const query = FunctionSpec.publicQuery({ name: "query", args, returns });
      const group = GroupSpec.make().addFunction(query);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)).pipe(
            Layer.provide(Dependency.layer(GreeterLive)),
          ),
        ),
        Layer.provide(Dependency.layer(Layer.succeed(Greeting, "Howdy"))),
        GroupImpl.finalize,
      );
      const c = yield* client(
        RegisteredFunctions.buildForGroup<typeof group>(tableNames, groupLayer),
      );
      const result5 = yield* c.query(Ref.make("dependencies", query), {
        name: "a",
      });
      expect(result5).toBe("Howdy, a");
    }),
  );

  it.effect("provides the services to middleware as well as handlers", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()(
        "Observe",
        {
          functionTypes: { query: true, mutation: false, action: false },
        },
      ) {}
      const query = FunctionSpec.publicQuery({ name: "query", args, returns });
      const group = GroupSpec.make().middleware(Observe).addFunction(query);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)),
        ),
        Layer.provide(
          MiddlewareImpl.make(Observe, (handler) =>
            Effect.gen(function* () {
              const greeter = yield* Greeter;
              seen.push(greeter.greet("middleware"));
              return yield* handler;
            }),
          ),
        ),
        Layer.provide(
          Dependency.layer(
            GreeterLive.pipe(Layer.provide(Layer.succeed(Greeting, "Howdy"))),
          ),
        ),
        GroupImpl.finalize,
      );
      const c = yield* client(
        RegisteredFunctions.buildForGroup<typeof group>(tableNames, groupLayer),
      );
      const result6 = yield* c.query(Ref.make("dependencies", query), {
        name: "a",
      });
      expect(result6).toBe("Howdy, a");
      expect(seen).toEqual(["Howdy, middleware"]);
    }),
  );

  it.effect(
    "rebuilds a layer whose construction failed on an earlier call",
    () =>
      Effect.gen(function* () {
        let attempts = 0;
        const query = FunctionSpec.publicQuery({
          name: "query",
          args,
          returns,
        });
        const group = GroupSpec.make().addFunction(query);
        const groupLayer = GroupImpl.make(group).pipe(
          Layer.provide(
            FunctionImpl.make(group, "query", ({ name }) => greet(name)),
          ),
          Layer.provide(
            Dependency.layer(
              Layer.effect(
                Greeter,
                Effect.suspend(() => {
                  attempts += 1;
                  return attempts === 1
                    ? Effect.die(new Error("unavailable"))
                    : Effect.succeed({
                        greet: (name: string) => `Hello, ${name}`,
                      });
                }),
              ),
            ),
          ),
          GroupImpl.finalize,
        );
        const c = yield* client(
          RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            groupLayer,
          ),
        );
        const ref = Ref.make("dependencies", query);
        const failed = yield* Effect.exit(c.query(ref, { name: "a" }));
        expect(failed._tag).toBe("Failure");
        const result7 = yield* c.query(ref, { name: "a" });
        expect(result7).toBe("Hello, a");
        expect(attempts).toBe(2);
      }),
  );

  it.effect("leaves native Convex functions in the group untouched", () =>
    Effect.gen(function* () {
      const query = FunctionSpec.publicQuery({ name: "query", args, returns });
      const native =
        FunctionSpec.convexPublicQuery<typeof nativeHandler>()("native");
      const group = GroupSpec.make().addFunction(query).addFunction(native);
      let built = 0;
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)),
        ),
        Layer.provide(FunctionImpl.make(group, "native", nativeHandler)),
        Layer.provide(
          Dependency.layer(
            Layer.sync(Greeter, () => {
              built += 1;
              return { greet: (name: string) => `Hello, ${name}` };
            }),
          ),
        ),
        GroupImpl.finalize,
      );
      const registered = RegisteredFunctions.buildForGroup<typeof group>(
        tableNames,
        groupLayer,
      );
      expect(registered.native).toBe(nativeHandler);
      const c = yield* client(registered);
      const result8 = yield* c.query(Ref.make("dependencies", native), {
        name: "a",
      });
      expect(result8).toBe("native a");
      expect(built).toBe(0);
    }),
  );
});

describe("root dependencies", () => {
  const query = FunctionSpec.publicQuery({ name: "query", args, returns });
  const mutation = FunctionSpec.publicMutation({
    name: "mutation",
    args,
    returns,
  });
  const action = FunctionSpec.publicAction({ name: "action", args, returns });

  it.effect(
    "builds them for each invocation of every function type and closes their scope when it ends",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        const rootDependencies = Layer.effect(
          Greeter,
          Effect.acquireRelease(
            Effect.sync(() => {
              events.push("acquire");
              return { greet: (name: string) => `Hello, ${name}` };
            }),
            () => Effect.sync(() => events.push("release")),
          ),
        );
        const RootGroupImpl = GroupImpl.builder<typeof rootDependencies>();
        const group = GroupSpec.make()
          .addFunction(query)
          .addFunction(mutation)
          .addFunction(action);
        const groupLayer = GroupImpl.make(group).pipe(
          Layer.provide(
            FunctionImpl.make(group, "query", ({ name }) => greet(name)),
          ),
          Layer.provide(
            FunctionImpl.make(group, "mutation", ({ name }) => greet(name)),
          ),
          Layer.provide(
            FunctionImpl.make(group, "action", ({ name }) => greet(name)),
          ),
          RootGroupImpl.finalize,
        );
        const registered = RegisteredFunctions.buildForGroup<typeof group>(
          tableNames,
          groupLayer,
          { all: rootDependencies },
        );
        expect(events).toEqual([]);

        const c = yield* client(registered);
        const results = [
          yield* c.query(Ref.make("dependencies", query), { name: "a" }),
          yield* c.mutation(Ref.make("dependencies", mutation), { name: "b" }),
          yield* c.action(Ref.make("dependencies", action), { name: "c" }),
        ];
        expect(results).toEqual(["Hello, a", "Hello, b", "Hello, c"]);
        expect(events).toEqual([
          "acquire",
          "release",
          "acquire",
          "release",
          "acquire",
          "release",
        ]);
      }),
  );

  it.effect("provides them to Node actions", () =>
    Effect.gen(function* () {
      const nodeAction = FunctionSpec.publicNodeAction({
        name: "action",
        args,
        returns,
      });
      const rootDependencies = Layer.succeed(Greeter, {
        greet: (name: string) => `Hello, ${name}`,
      });
      const group = GroupSpec.makeNode().addFunction(nodeAction);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "action", ({ name }) => greet(name)),
        ),
        GroupImpl.builder<typeof rootDependencies>().finalize,
      );
      const c = yield* client(
        RegisteredNodeFunction.buildForGroup<typeof group>(groupLayer, {
          all: rootDependencies,
        }),
      );
      const result = yield* c.action(Ref.make("dependencies", nodeAction), {
        name: "a",
      });
      expect(result).toBe("Hello, a");
    }),
  );

  it.effect(
    "provides each function type its own root dependencies after those for every function",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        const shared = Layer.sync(Greeting, () => {
          events.push("all");
          return "Hello";
        });
        const greeter = (kind: string) =>
          Layer.effect(
            Greeter,
            Effect.map(Effect.service(Greeting), (greeting) => {
              events.push(kind);
              return {
                greet: (name: string) => `${greeting}, ${name} (${kind})`,
              };
            }),
          ).pipe(Layer.provide(shared));
        const rootDependencies = {
          all: shared,
          query: greeter("query"),
          mutation: greeter("mutation"),
          action: greeter("action"),
          nodeAction: greeter("nodeAction"),
        };
        const RootFunctionImpl = FunctionImpl.builder<
          typeof databaseSchema,
          typeof rootDependencies
        >();
        const group = GroupSpec.make()
          .addFunction(query)
          .addFunction(mutation)
          .addFunction(action);
        const c = yield* client(
          RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            GroupImpl.make(group).pipe(
              Layer.provide(
                RootFunctionImpl.make(group, "query", ({ name }) =>
                  greet(name),
                ),
              ),
              Layer.provide(
                RootFunctionImpl.make(group, "mutation", ({ name }) =>
                  greet(name),
                ),
              ),
              Layer.provide(
                RootFunctionImpl.make(group, "action", ({ name }) =>
                  greet(name),
                ),
              ),
              GroupImpl.finalize,
            ),
            rootDependencies,
          ),
        );
        const nodeAction = FunctionSpec.publicNodeAction({
          name: "action",
          args,
          returns,
        });
        const nodeGroup = GroupSpec.makeNode().addFunction(nodeAction);
        const nodeClient = yield* client(
          RegisteredNodeFunction.buildForGroup<typeof nodeGroup>(
            GroupImpl.make(nodeGroup).pipe(
              Layer.provide(
                RootFunctionImpl.make(nodeGroup, "action", ({ name }) =>
                  greet(name),
                ),
              ),
              GroupImpl.finalize,
            ),
            rootDependencies,
          ),
        );

        const results = [
          yield* c.query(Ref.make("dependencies", query), { name: "a" }),
          yield* c.mutation(Ref.make("dependencies", mutation), { name: "b" }),
          yield* c.action(Ref.make("dependencies", action), { name: "c" }),
          yield* nodeClient.action(Ref.make("dependencies", nodeAction), {
            name: "d",
          }),
        ];
        expect(results).toEqual([
          "Hello, a (query)",
          "Hello, b (mutation)",
          "Hello, c (action)",
          "Hello, d (nodeAction)",
        ]);
        expect(events).toEqual([
          "all",
          "query",
          "all",
          "mutation",
          "all",
          "action",
          "all",
          "nodeAction",
        ]);
      }),
  );

  it.effect("feeds the group's dependency layers and builds before them", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const rootDependencies = Layer.sync(Greeting, () => {
        events.push("root");
        return "Howdy";
      });
      const group = GroupSpec.make().addFunction(query);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)),
        ),
        Layer.provide(
          Dependency.layer(
            Layer.effect(
              Greeter,
              Effect.gen(function* () {
                const greeting = yield* Greeting;
                events.push("group");
                return { greet: (name: string) => `${greeting}, ${name}` };
              }),
            ),
          ),
        ),
        GroupImpl.builder<typeof rootDependencies>().finalize,
      );
      const c = yield* client(
        RegisteredFunctions.buildForGroup<typeof group>(
          tableNames,
          groupLayer,
          { all: rootDependencies },
        ),
      );
      const result = yield* c.query(Ref.make("dependencies", query), {
        name: "a",
      });
      expect(result).toBe("Howdy, a");
      expect(events).toEqual(["root", "group"]);
    }),
  );

  it.effect("provides them to middleware as well as handlers", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()(
        "Observe",
        {
          functionTypes: { query: true, mutation: false, action: false },
        },
      ) {}
      const rootDependencies = Layer.succeed(Greeter, {
        greet: (name: string) => `Hello, ${name}`,
      });
      const group = GroupSpec.make().middleware(Observe).addFunction(query);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "query", ({ name }) => greet(name)),
        ),
        Layer.provide(
          MiddlewareImpl.make(Observe, (handler) =>
            Effect.gen(function* () {
              const greeter = yield* Greeter;
              seen.push(greeter.greet("middleware"));
              return yield* handler;
            }),
          ),
        ),
        GroupImpl.builder<typeof rootDependencies>().finalize,
      );
      const c = yield* client(
        RegisteredFunctions.buildForGroup<typeof group>(
          tableNames,
          groupLayer,
          { all: rootDependencies },
        ),
      );
      const result = yield* c.query(Ref.make("dependencies", query), {
        name: "a",
      });
      expect(result).toBe("Hello, a");
      expect(seen).toEqual(["Hello, middleware"]);
    }),
  );

  it.effect(
    "provides those for one function type to the middleware and dependency layers of a group of that type",
    () =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()(
          "Observe",
          {
            functionTypes: { query: true, mutation: false, action: false },
          },
        ) {}
        const rootDependencies = {
          query: Layer.succeed(Greeting, "Howdy"),
        };
        const group = GroupSpec.make().middleware(Observe).addFunction(query);
        const groupLayer = GroupImpl.make(group).pipe(
          Layer.provide(
            FunctionImpl.make(group, "query", ({ name }) => greet(name)),
          ),
          Layer.provide(
            MiddlewareImpl.make(Observe, (handler) =>
              Effect.gen(function* () {
                const greeting = yield* Greeting;
                seen.push(greeting);
                return yield* handler;
              }),
            ),
          ),
          Layer.provide(Dependency.layer(GreeterLive)),
          GroupImpl.builder<Layer.Layer<never>, typeof rootDependencies>()
            .finalize,
        );
        const c = yield* client(
          RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            groupLayer,
            rootDependencies,
          ),
        );
        const result = yield* c.query(Ref.make("dependencies", query), {
          name: "a",
        });
        expect(result).toBe("Howdy, a");
        expect(seen).toEqual(["Howdy"]);
      }),
  );

  it.effect(
    "gives way to a group's own layer for the same service, as Layer.provide does",
    () =>
      Effect.gen(function* () {
        const rootDependencies = Layer.succeed(Greeter, {
          greet: (name: string) => `Root, ${name}`,
        });
        const groupDependencies = Layer.succeed(Greeter, {
          greet: (name: string) => `Group, ${name}`,
        });
        const viaLayer = yield* Layer.build(
          Layer.provideMerge(groupDependencies, rootDependencies),
        ).pipe(
          Effect.map((context) => Context.get(context, Greeter).greet("a")),
          Effect.scoped,
        );
        const group = GroupSpec.make().addFunction(query);
        const groupLayer = GroupImpl.make(group).pipe(
          Layer.provide(
            FunctionImpl.make(group, "query", ({ name }) => greet(name)),
          ),
          Layer.provide(Dependency.layer(groupDependencies)),
          GroupImpl.builder<typeof rootDependencies>().finalize,
        );
        const c = yield* client(
          RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            groupLayer,
            { all: rootDependencies },
          ),
        );
        const result = yield* c.query(Ref.make("dependencies", query), {
          name: "a",
        });
        expect(viaLayer).toBe("Group, a");
        expect(result).toBe(viaLayer);
      }),
  );

  it.effect("does not build them for a native Convex function", () =>
    Effect.gen(function* () {
      let built = 0;
      const rootDependencies = Layer.sync(Greeting, () => {
        built += 1;
        return "Howdy";
      });
      const native =
        FunctionSpec.convexPublicQuery<typeof nativeHandler>()("native");
      const group = GroupSpec.make().addFunction(native);
      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(FunctionImpl.make(group, "native", nativeHandler)),
        GroupImpl.builder<typeof rootDependencies>().finalize,
      );
      const registered = RegisteredFunctions.buildForGroup<typeof group>(
        tableNames,
        groupLayer,
        { all: rootDependencies },
      );
      expect(registered.native).toBe(nativeHandler);
      const c = yield* client(registered);
      const result = yield* c.query(Ref.make("dependencies", native), {
        name: "a",
      });
      expect(result).toBe("native a");
      expect(built).toBe(0);
    }),
  );
});

const nativeHandler = queryGeneric({
  args: { name: v.string() },
  returns: v.string(),
  handler: (_ctx, { name }) => `native ${name}`,
});
