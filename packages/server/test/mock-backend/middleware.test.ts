import * as assert from "node:assert/strict";
import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import * as Record from "effect/Record";
import { FunctionSpec, GroupSpec, MiddlewareSpec, Ref } from "@confect/core";
import {
  FunctionImpl,
  GroupImpl,
  MiddlewareImpl,
  RegisteredFunctions,
} from "@confect/server";
import { TestConfect as TestConfect_ } from "../../../test/src";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import notesTable from "./fixtures/confect/_generated/tables/notes";
import usersTable from "./fixtures/confect/_generated/tables/users";
import tableNames from "./fixtures/confect/_generated/tableNames";
import type databaseSchema from "./fixtures/confect/_generated/schema";
import convexSchema from "./fixtures/confect/_generated/convexSchema";
import { NameRejected } from "./fixtures/confect/middleware/RequireName.spec";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import refs from "./fixtures/confect/_generated/refs";
import {
  DatabaseReader,
  DatabaseWriter,
} from "./fixtures/confect/_generated/services";
import { NoNotes } from "./fixtures/confect/groups/middleware.spec";
import { GateClosed } from "./fixtures/confect/middleware/Gate.spec";
import { NoViewer } from "./fixtures/confect/middleware/ProvideViewer.spec";
import { FunctionGateClosed } from "./fixtures/confect/middleware/RecordFunctionLevel.spec";
import { NameTooShort } from "./fixtures/confect/middleware/RequireLongName.spec";
import * as TestConfect from "./TestConfect";

const expectFailure = <A, E>(result: Result.Result<A, E>): E => {
  const isFailure2 = Result.isFailure(result);
  Assert.ok(isFailure2);
  return result.failure;
};

const insertUser = Effect.fnUntraced(function* (username: string) {
  const c = yield* TestConfect.TestConfect;
  yield* c.run(
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      yield* writer.table(usersTable).insert({ username });
    }),
  );
}, Effect.orDie);

const listNoteTexts = Effect.gen(function* () {
  const c = yield* TestConfect.TestConfect;
  return yield* c.run(
    Effect.gen(function* () {
      const reader = yield* DatabaseReader;
      const documents = yield* reader
        .table(notesTable)
        .index("by_creation_time", "asc")
        .collect();
      return Array.map(documents, (note) => note.text);
    }),
    Schema.String.pipe(Schema.Array, Schema.mutable),
  );
}).pipe(Effect.orDie);

export default Test.root("middleware")(function* () {
  yield* Test.suite({ label: "middleware", layer: TestConfect.layer })(
    function* () {
      yield* Test.suite("provides")(function* () {
        yield* Test.test("provides a service to a query handler")(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* insertUser("ada");

          const name = yield* c.query(refs.public.groups.middleware.viewerName);

          Assert.strictEquals(name, "ada");
        });

        yield* Test.test("provides a service to a mutation handler")(
          function* () {
            const c = yield* TestConfect.TestConfect;
            yield* insertUser("grace");

            const name = yield* c.mutation(
              refs.public.groups.middleware.viewerNameMutation,
            );

            Assert.strictEquals(name, "grace");
          },
        );

        yield* Test.test(
          "provides a service to an action handler via the per-function-type QueryRunner strategy",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* insertUser("alan");

          const name = yield* c.action(
            refs.public.groups.middleware.viewerNameAction,
          );

          Assert.strictEquals(name, "alan");
        });
      });

      yield* Test.suite("typed errors")(function* () {
        yield* Test.test(
          "middleware short-circuit surfaces as its typed error on a query",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.query(refs.public.groups.middleware.viewerName),
          );

          Assert.instanceOf(expectFailure(result), NoViewer);
        });

        yield* Test.test(
          "middleware short-circuit surfaces as its typed error on an action",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.action(refs.public.groups.middleware.viewerNameAction),
          );

          Assert.instanceOf(expectFailure(result), NoViewer);
        });

        yield* Test.test(
          "a function's own error and its middleware's error both decode on the client",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          // No users: the middleware short-circuits.
          const noViewer = yield* Effect.result(
            c.query(refs.public.groups.middleware.firstNoteForViewer),
          );
          Assert.instanceOf(expectFailure(noViewer), NoViewer);

          // A user but no notes: the handler's own error.
          yield* insertUser("ada");
          const noNotes = yield* Effect.result(
            c.query(refs.public.groups.middleware.firstNoteForViewer),
          );
          Assert.instanceOf(expectFailure(noNotes), NoNotes);
        });

        yield* Test.fn(
          "types a covered function's ref error as the union of its own and its middleware's errors",
        )(() => {
          expectTypeOf<
            Ref.Error<typeof refs.public.groups.middleware.firstNoteForViewer>
          >().toEqualTypeOf<NoNotes | NoViewer>();
          expectTypeOf<
            Ref.Error<typeof refs.public.groups.middleware.viewerName>
          >().toEqualTypeOf<NoViewer>();
        });
      });

      yield* Test.suite("cross-middleware requires")(function* () {
        yield* Test.test(
          "a middleware consumes a service provided by an earlier middleware",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* insertUser("ada");

          const shouted = yield* c.query(
            refs.public.groups.middleware.shoutName,
          );

          Assert.strictEquals(shouted, "ADA");
        });

        yield* Test.test(
          "fails with its own typed error using the required service",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* insertUser("ab");

          const result = yield* Effect.result(
            c.query(refs.public.groups.middleware.shoutName),
          );

          Assert.instanceOf(expectFailure(result), NameTooShort);
        });

        yield* Test.test(
          "the providing middleware's short-circuit still runs first",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.query(refs.public.groups.middleware.shoutName),
          );

          Assert.instanceOf(expectFailure(result), NoViewer);
        });

        yield* Test.fn(
          "joins both middlewares' errors in the covered function's ref union",
        )(() => {
          expectTypeOf<
            Ref.Error<typeof refs.public.groups.middleware.shoutName>
          >().toEqualTypeOf<NoViewer | NameTooShort>();
        });
      });

      yield* Test.suite("ordering and short-circuiting")(function* () {
        yield* Test.test(
          "group middleware run in attachment order, then function-level middleware, then the handler",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.mutation(refs.public.groups.middlewareOrder.record, {
            blocked: false,
            blockedAtFunction: false,
          });

          const texts = yield* listNoteTexts;
          assert.deepStrictEqual(texts, [
            "first",
            "second",
            "function",
            "handler",
          ]);
        });

        yield* Test.test(
          "an outer middleware's short-circuit skips inner middleware and the handler",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.middlewareOrder.record, {
              blocked: true,
              blockedAtFunction: false,
            }),
          );

          const error = expectFailure(result);
          const matchesSchema = Schema.is(GateClosed)(error);
          Assert.ok(matchesSchema);
          Assert.strictEquals(error.reason, "blocked by gate");

          const texts = yield* listNoteTexts;
          assert.deepStrictEqual(texts, []);
        });
      });

      yield* Test.suite("function-level middleware")(function* () {
        yield* Test.test(
          "runs inside the group chain and short-circuits with its typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.middlewareOrder.record, {
              blocked: false,
              blockedAtFunction: true,
            }),
          );

          Assert.instanceOf(expectFailure(result), FunctionGateClosed);

          // The group middleware ran first (the ordering test above observes
          // that), but a failed mutation rolls back its whole transaction—the markers they inserted are rolled back along with it.
          const texts = yield* listNoteTexts;
          assert.deepStrictEqual(texts, []);
        });

        yield* Test.test("does not cover the group's other functions")(
          function* () {
            const c = yield* TestConfect.TestConfect;

            yield* c.mutation(refs.public.groups.middlewareOrder.recordPlain);

            const texts = yield* listNoteTexts;
            assert.deepStrictEqual(texts, ["first", "second", "handler"]);
          },
        );

        yield* Test.fn(
          "adds its error to the covered function's ref union only",
        )(() => {
          expectTypeOf<
            Ref.Error<typeof refs.public.groups.middlewareOrder.record>
          >().toEqualTypeOf<GateClosed | FunctionGateClosed>();
          expectTypeOf<
            Ref.Error<typeof refs.public.groups.middlewareOrder.recordPlain>
          >().toEqualTypeOf<GateClosed>();
        });
      });

      yield* Test.suite("per-attachment options")(function* () {
        class GroupPolicy extends MiddlewareSpec.MiddlewareSpec<GroupPolicy>()(
          "GroupPolicy",
          {
            options: () => Schema.Struct({ label: Schema.String }),
            functionTypes: { query: true, mutation: true, action: true },
          },
        ) {}

        class FunctionPolicy extends MiddlewareSpec.MiddlewareSpec<FunctionPolicy>()(
          "FunctionPolicy",
          {
            options: () => Schema.Struct({ tolerateMissing: Schema.Boolean }),
            functionTypes: { query: true, mutation: true, action: true },
          },
        ) {}

        class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()(
          "Observe",
          {
            functionTypes: { query: true, mutation: true, action: true },
          },
        ) {}

        class UndefinedPolicy extends MiddlewareSpec.MiddlewareSpec<UndefinedPolicy>()(
          "UndefinedPolicy",
          {
            options: () => Schema.Undefined,
            functionTypes: { query: true, mutation: true, action: true },
          },
        ) {}

        yield* Test.test(
          "passes typed options through both implementation strategies in attachment order",
        )(function* () {
          const events: globalThis.Array<string> = [];
          const query = FunctionSpec.publicQuery({
            name: "get",
            args: () => ({ id: Schema.String }),
            returns: () => Schema.String,
          })
            .middleware(FunctionPolicy, { tolerateMissing: true })
            .middleware(GroupPolicy, { label: "inner" })
            .middleware(UndefinedPolicy, undefined)
            .middleware(Observe);
          const group = GroupSpec.make()
            .middleware(GroupPolicy, { label: "group" })
            .addFunction(query);

          const groupLayer = GroupImpl.make(group).pipe(
            Layer.provide(
              FunctionImpl.make(group, "get", () =>
                Effect.sync(() => {
                  events.push("handler");
                  return "ok";
                }),
              ),
            ),
            Layer.provide(
              MiddlewareImpl.make(GroupPolicy, (handler, context) =>
                Effect.gen(function* () {
                  Assert.equals(context, {
                    options: { label: context.options.label },
                    invocation: {
                      name: "get",
                      functionType: "query",
                      functionVisibility: "public",
                      args: { id: "decoded" },
                    },
                  });
                  events.push(context.options.label);
                  const result = yield* handler;
                  events.push(`${context.options.label}:after`);
                  return result;
                }),
              ),
            ),
            Layer.provide(
              MiddlewareImpl.makeByFunctionType(FunctionPolicy, {
                query: (handler, { options, invocation }) =>
                  Effect.gen(function* () {
                    Assert.strictEquals(options.tolerateMissing, true);
                    Assert.equals(invocation, {
                      name: "get",
                      functionType: "query",
                      functionVisibility: "public",
                      args: { id: "decoded" },
                    });
                    events.push("function");
                    return yield* handler;
                  }),
                mutation: (handler) => handler,
                action: (handler) => handler,
              }),
            ),
            Layer.provide(
              MiddlewareImpl.make(Observe, (handler, context) => {
                Assert.strictEquals(
                  Record.has<string, unknown>(context, "options"),
                  false,
                );
                assert.deepStrictEqual(context, {
                  invocation: {
                    name: "get",
                    functionType: "query",
                    functionVisibility: "public",
                    args: { id: "decoded" },
                  },
                });
                return handler;
              }),
            ),
            Layer.provide(
              MiddlewareImpl.makeByFunctionType(UndefinedPolicy, {
                query: (handler, context) => {
                  Assert.strictEquals(Record.has(context, "options"), true);
                  assert.deepStrictEqual(context, {
                    options: undefined,
                    invocation: {
                      name: "get",
                      functionType: "query",
                      functionVisibility: "public",
                      args: { id: "decoded" },
                    },
                  });
                  return handler;
                },
                mutation: (handler) => handler,
                action: (handler) => handler,
              }),
            ),
            GroupImpl.finalize,
          );

          const registered = RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            groupLayer,
          );
          const c = yield* Effect.gen(function* () {
            const services = yield* Layer.build(
              TestConfect_.layer<typeof databaseSchema>(
                tableNames,
                convexSchema,
                {
                  ...import.meta.glob("./fixtures/convex/_generated/*.js"),
                  "./fixtures/convex/options.ts": () =>
                    Promise.resolve(registered),
                },
              ),
            );
            return yield* Effect.service(TestConfect.TestConfect).pipe(
              Effect.provideContext(services),
            );
          }).pipe(Effect.scoped);
          const queryResult = yield* c.query(Ref.make("options", query), {
            id: "decoded",
          });
          Assert.strictEquals(queryResult, "ok");
          Assert.equals(events, [
            "group",
            "function",
            "inner",
            "handler",
            "inner:after",
            "group:after",
          ]);
        });

        yield* Test.test(
          "lets the inner instance shadow the same provided service",
        )(function* () {
          class Value extends Context.Service<Value, string>()(
            "@confect/server/test/mock-backend/middleware.test/Value",
          ) {}
          class ProvideValue extends MiddlewareSpec.MiddlewareSpec<
            ProvideValue,
            { provides: Value }
          >()("ProvideValue", {
            options: () => Schema.Struct({ value: Schema.String }),
            functionTypes: { query: true, mutation: false, action: false },
          }) {}
          const query = FunctionSpec.publicQuery({
            name: "get",
            returns: () => Schema.String,
          }).middleware(ProvideValue, { value: "inner" });
          const group = GroupSpec.make()
            .middleware(ProvideValue, { value: "outer" })
            .addFunction(query);
          const groupLayer = GroupImpl.make(group).pipe(
            Layer.provide(
              FunctionImpl.make(group, "get", () => Effect.service(Value)),
            ),
            Layer.provide(
              MiddlewareImpl.make(ProvideValue, (handler, { options }) =>
                Effect.provideService(handler, Value, options.value),
              ),
            ),
            GroupImpl.finalize,
          );
          const registered = RegisteredFunctions.buildForGroup<typeof group>(
            tableNames,
            groupLayer,
          );
          const c = yield* Effect.gen(function* () {
            const services = yield* Layer.build(
              TestConfect_.layer<typeof databaseSchema>(
                tableNames,
                convexSchema,
                {
                  ...import.meta.glob("./fixtures/convex/_generated/*.js"),
                  "./fixtures/convex/options.ts": () =>
                    Promise.resolve(registered),
                },
              ),
            );
            return yield* Effect.service(TestConfect.TestConfect).pipe(
              Effect.provideContext(services),
            );
          }).pipe(Effect.scoped);
          const invocation = c.query(Ref.make("options", query));
          expectTypeOf(invocation).toEqualTypeOf<
            Effect.Effect<string, Schema.SchemaError>
          >();
          const queryResult2 = yield* invocation;
          Assert.strictEquals(queryResult2, "inner");
        });

        yield* Test.test(
          "carries per-attachment options through codegen, execution, and client error decoding",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              yield* writer.table(usersTable).insert({ username: "ada" });
            }),
          );
          const group = refs.public.groups.middlewareOptions;
          expectTypeOf<Ref.Error<typeof group.shortName>>().toEqualTypeOf<
            NoViewer | NameRejected
          >();
          Assert.equals(group.shortName.middlewareAttachments[2]?.options, {
            minLength: 2,
          });
          Assert.equals(group.longName.middlewareAttachments[2]?.options, {
            minLength: 5,
          });
          const queryResult3 = yield* c.query(group.shortName);
          Assert.strictEquals(queryResult3, "ada");
          const resultResult = yield* Effect.result(c.query(group.longName));
          Assert.equals(
            resultResult,
            Result.fail(NameRejected.make({ minLength: 5 })),
          );
          const resultResult2 = yield* Effect.result(
            c.mutation(group.mutation),
          );
          Assert.equals(
            resultResult2,
            Result.fail(NameRejected.make({ minLength: 4 })),
          );
          const resultResult3 = yield* Effect.result(c.action(group.action));
          Assert.equals(
            resultResult3,
            Result.fail(NameRejected.make({ minLength: 6 })),
          );
          const queryResult4 = yield* c.query(group.shortName);
          Assert.strictEquals(queryResult4, "ada");
        });
      });
    },
  );
});
