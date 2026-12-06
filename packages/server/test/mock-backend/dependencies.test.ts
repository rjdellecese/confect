import { FunctionSpec, GroupSpec, MiddlewareSpec, Ref } from "@confect/core";
import {
  Dependencies,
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
>()("@confect/server/test/mock-backend/dependencies.test/Greeter") {}

class Greeting extends Context.Service<Greeting, string>()(
  "@confect/server/test/mock-backend/dependencies.test/Greeting",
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

describe("Dependencies", () => {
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
            Dependencies.layer(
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
          Dependencies.layer(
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
        Layer.provide(Dependencies.layer(GreeterLive)),
        Layer.provide(Dependencies.layer(Layer.succeed(Greeting, "Howdy"))),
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
            Layer.provide(Dependencies.layer(GreeterLive)),
          ),
        ),
        Layer.provide(Dependencies.layer(Layer.succeed(Greeting, "Howdy"))),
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
          MiddlewareImpl.make(Observe, (effect) =>
            Effect.gen(function* () {
              const greeter = yield* Greeter;
              seen.push(greeter.greet("middleware"));
              return yield* effect;
            }),
          ),
        ),
        Layer.provide(
          Dependencies.layer(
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
            Dependencies.layer(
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
          Dependencies.layer(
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

const nativeHandler = queryGeneric({
  args: { name: v.string() },
  returns: v.string(),
  handler: (_ctx, { name }) => `native ${name}`,
});
