import { assert, expect, expectTypeOf, it } from "@effect/vitest";
import { FunctionSpec, GroupSpec } from "@confect/core";
import type { Ref } from "@confect/core";
import * as Component from "@confect/core/Component";
import { mutationGeneric, queryGeneric } from "convex/server";
import type { ApiFromModules, FunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { vi } from "vitest";
import * as TestConfect from "./TestConfect";
import { components } from "./fixtures/confect/_generated/components";
import convexSchema from "./fixtures/confect/_generated/convexSchema";
import refs from "./fixtures/confect/_generated/refs";
import {
  MutationRunner,
  QueryRunner,
  Scheduler,
} from "./fixtures/confect/_generated/services";
import spec from "./fixtures/confect/_generated/spec";
import { NotFound } from "./fixtures/confect/groups/typedErrors.spec";
import { FunctionGateClosed } from "./fixtures/confect/middleware/RecordFunctionLevel.spec";
import { NodeNotFound } from "./fixtures/confect/typedErrorsNode.spec";
import type { api } from "./fixtures/convex/_generated/api";

type Installed<Api, Name extends string> =
  Api extends FunctionReference<infer Kind, "public", infer Args, infer Returns>
    ? FunctionReference<Kind, "internal", Args, Returns, Name>
    : { [Key in keyof Api]: Installed<Api[Key], Name> };

const child = components as { ledger: Installed<typeof api, "ledger"> };
const counters = components as {
  [Name in "left" | "right"]: Component.Installation<
    Installed<CounterApi, Name>,
    "app",
    Name
  >;
};
const registry = components as {
  books: Component.Installation<Installed<typeof api, "books">, "app", "books">;
};
const book = Component.bind(registry.books, Component.contract("notes", spec));

const withBooks = Effect.gen(function* () {
  const c = yield* TestConfect.TestConfect;
  yield* c.registerComponent("books", convexSchema, TestConfect.modules);
  return c;
});

class Negative extends Schema.TaggedError<Negative>()("Negative", {
  value: Schema.FiniteFromString,
}) {}

const counter = Component.wrap("counter", {
  counter: {
    counter: GroupSpec.make().addFunction(
      FunctionSpec.publicMutation({
        name: "create",
        args: () => ({ value: Schema.FiniteFromString }),
        returns: () => Schema.FiniteFromString,
        error: () => Negative,
      }),
    ),
  },
});

const total = (notes: ReadonlyArray<{ text: string }>) =>
  String(Array.reduce(notes, 0, (sum, note) => sum + Number(note.text)));

const create = mutationGeneric({
  args: { value: v.string() },
  returns: v.string(),
  handler: (ctx, { value }) =>
    ctx
      .runMutation(child.ledger.groups.notes.insert, { text: value })
      .then(() => {
        if (Number(value) < 0) {
          throw new ConvexError({ _tag: "Negative", value });
        }
        return ctx.runQuery(child.ledger.groups.notes.list, {}).then(total);
      }),
});

const paginateTwice = queryGeneric({
  args: {},
  handler: (ctx) => {
    const paginationOpts = { cursor: null, numItems: 1 };
    return ctx.db
      .query("notes")
      .paginate(paginationOpts)
      .then(() =>
        ctx.runQuery(child.ledger.databaseReader.paginateNotes, {
          paginationOpts,
        }),
      );
  },
});

const store = mutationGeneric({
  args: { text: v.string() },
  returns: v.id("_storage"),
  handler: (ctx, { text }) => ctx.storage.store(new Blob([text])),
});

const read = mutationGeneric({
  args: {},
  returns: v.union(v.null(), v.string()),
  handler: (ctx) =>
    ctx.db.system
      .query("_storage")
      .first()
      .then((file) => (file === null ? null : ctx.storage.get(file._id)))
      .then((blob) => blob?.text() ?? null),
});

const counterModule = { create, paginateTwice, store, read };
type CounterApi = ApiFromModules<{ "counter/counter": typeof counterModule }>;

const registerCounters = Effect.gen(function* () {
  const c = yield* TestConfect.TestConfect;
  for (const name of ["left", "right"]) {
    yield* c.registerComponent(name, convexSchema, {
      "./_generated/server.js": () =>
        import("./fixtures/convex/_generated/server.js"),
      "./counter/counter.ts": () => Promise.resolve(counterModule),
    });
    yield* c.registerComponent(
      `${name}/ledger`,
      convexSchema,
      TestConfect.modules,
    );
  }
  return c;
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "TestConfect components",
  (test) => {
    test.effect(
      "routes native and codec-aware calls to independent nested installations",
      () =>
        Effect.gen(function* () {
          const c = yield* registerCounters;
          const caller = c.withIdentity({ subject: "caller" });
          expectTypeOf(caller).not.toHaveProperty("registerComponent");
          const plain = Component.native(counters.left.counter.counter.create);
          const left = Component.bind(counters.left, counter).counter.counter
            .create;
          const right = Component.bind(counters.right, counter).counter.counter
            .create;
          const first = yield* caller.mutation(plain, { value: "4" });
          expectTypeOf(first).toEqualTypeOf<string>();
          const second = yield* c.mutation(right, { value: 6 });
          expectTypeOf(second).toEqualTypeOf<number>();
          const failure = yield* c
            .mutation(left, { value: -3 })
            .pipe(Effect.flip);
          assert(Schema.is(Negative)(failure));
          expect(failure.value).toBe(-3);
          const third = yield* c.mutation(left, { value: 5 });
          expect([first, second, third]).toEqual(["4", 6, 9]);
          const notes = yield* c.query(refs.public.groups.notes.list);
          expect(notes).toEqual([]);
        }),
    );

    test.effect(
      "reads stored blobs from the installation that handled the write",
      () =>
        Effect.gen(function* () {
          const c = yield* registerCounters;
          const left = counters.left.counter.counter;
          const right = counters.right.counter.counter;
          yield* c.mutation(Component.native(left.store), { text: "left" });
          const missing = yield* c.mutation(Component.native(right.read));
          expect(missing).toBeNull();
          yield* c.mutation(Component.native(right.store), { text: "right" });
          const leftText = yield* c.mutation(Component.native(left.read));
          const rightText = yield* c.mutation(Component.native(right.read));
          expect([leftText, rightText]).toEqual(["left", "right"]);
        }),
    );

    test.effect(
      "shares the query pagination limit with nested installations",
      () =>
        Effect.gen(function* () {
          const c = yield* registerCounters;
          const query = Component.native(
            counters.left.counter.counter.paginateTwice,
          );
          const result = yield* c.query(query).pipe(Effect.exit);
          assert(result._tag === "Failure");
          expect(Cause.pretty(result.cause)).toContain(
            "single paginated query",
          );
        }),
    );

    test.effect(
      "rolls back only the failed subtransaction when a runner catches a declared error",
      () =>
        Effect.gen(function* () {
          const c = yield* withBooks;
          yield* c.run(
            Effect.gen(function* () {
              const { runMutation } = yield* MutationRunner;
              const { runQuery } = yield* QueryRunner;
              yield* runMutation(refs.public.groups.notes.insert, {
                text: "app",
              });
              yield* runMutation(book.groups.notes.insert, {
                text: "component",
              });
              const failure = yield* runMutation(
                book.groups.typedErrors.insertThenFail,
                {
                  text: "discard",
                },
              ).pipe(Effect.flip);
              assert(Schema.is(NotFound)(failure));
              expect(failure.id).toBe("rolled-back");
              const notes = yield* runQuery(book.groups.notes.list);
              expect(Array.map(notes, (note) => note.text)).toEqual([
                "component",
              ]);
            }),
          );
          const app = yield* c.query(refs.public.groups.notes.list);
          const mounted = yield* c.query(book.groups.notes.list);
          expect(Array.map(app, (note) => note.text)).toEqual(["app"]);
          expect(Array.map(mounted, (note) => note.text)).toEqual([
            "component",
          ]);
        }),
    );

    test.effect(
      "rolls back app and component writes when the outer mutation aborts",
      () =>
        Effect.gen(function* () {
          const c = yield* withBooks;
          const result = yield* c
            .run(
              Effect.gen(function* () {
                const { runMutation } = yield* MutationRunner;
                yield* runMutation(book.groups.notes.insert, {
                  text: "component",
                });
                yield* runMutation(refs.public.groups.notes.insert, {
                  text: "app",
                });
                return yield* NotFound.make({ id: "abort" });
              }),
            )
            .pipe(Effect.exit);
          assert(result._tag === "Failure");
          expect(Cause.squash(result.cause)).toMatchObject({
            _tag: "NotFound",
            id: "abort",
          });
          const app = yield* c.query(refs.public.groups.notes.list);
          const mounted = yield* c.query(book.groups.notes.list);
          expect(app).toEqual([]);
          expect(mounted).toEqual([]);
        }),
    );

    test.effect("decodes transformed items in a wrapped paginated query", () =>
      Effect.gen(function* () {
        const c = yield* withBooks;
        const databaseReader = GroupSpec.make().addFunction(
          FunctionSpec.publicPaginatedQuery({
            name: "paginateNotes",
            item: () => Schema.Struct({ text: Schema.FiniteFromString }),
          }),
        );
        const pages = Component.bind(
          registry.books,
          Component.wrap("notes", { databaseReader }),
        );
        expectTypeOf<
          Ref.Error<typeof pages.databaseReader.paginateNotes>
        >().toBeNever();
        yield* c.mutation(book.groups.notes.insert, { text: "41" });
        const result = yield* c.query(pages.databaseReader.paginateNotes, {
          paginationOpts: { cursor: null, numItems: 1 },
        });
        expectTypeOf(result.page[0].text).toEqualTypeOf<number>();
        expect(result.page).toEqual([{ text: 41 }]);
      }),
    );

    test.effect(
      "preserves middleware order, failure codecs, pagination, and action routing",
      () =>
        Effect.gen(function* () {
          const c = yield* withBooks;
          const record = book.groups.middlewareOrder.record;
          const denied = yield* c
            .mutation(record, {
              blocked: false,
              blockedAtFunction: true,
            })
            .pipe(Effect.flip);
          expect(denied).toBeInstanceOf(FunctionGateClosed);
          yield* c.mutation(record, {
            blocked: false,
            blockedAtFunction: false,
          });
          const page = yield* c.query(book.databaseReader.paginateNotes, {
            paginationOpts: { cursor: null, numItems: 10 },
          });
          expect(Array.map(page.page, (note) => note.text)).toEqual([
            "first",
            "second",
            "function",
            "handler",
          ]);
          const count = yield* c.action(
            book.groups.runners.countNotesViaRunner,
          );
          expect(count).toBe(4);
          const error = yield* c
            .action(book.typedErrorsNode.failingNodeAction, {
              id: "mounted",
            })
            .pipe(Effect.flip);
          expect(error).toBeInstanceOf(NodeNotFound);
        }),
    );

    test.effect(
      "schedules a component mutation without writing to the app",
      () =>
        Effect.gen(function* () {
          vi.useFakeTimers();
          const c = yield* withBooks;
          yield* c.run(
            Effect.gen(function* () {
              const scheduler = yield* Scheduler;
              yield* scheduler.runAfter(
                Duration.zero,
                book.groups.notes.insert,
                { text: "due" },
              );
            }),
          );
          yield* c.finishAllScheduledFunctions(vi.runAllTimers);
          const app = yield* c.query(refs.public.groups.notes.list);
          const mounted = yield* c.query(book.groups.notes.list);
          expect(app).toEqual([]);
          expect(Array.map(mounted, (note) => note.text)).toEqual(["due"]);
        }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
    );

    test.effect("registers only when the registration Effect runs", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const register = c.registerComponent(
          "books",
          convexSchema,
          TestConfect.modules,
        );
        const before = yield* c.query(book.groups.notes.list).pipe(Effect.exit);
        assert(before._tag === "Failure");
        expect(Cause.pretty(before.cause)).toContain(
          'Component "books" is not registered',
        );
        yield* register;
        const after = yield* c.query(book.groups.notes.list);
        expect(after).toEqual([]);
      }),
    );

    test.effect("reports invalid module globs as defects at registration", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const result = yield* Effect.exit(
          c.registerComponent("left", convexSchema, {}),
        );
        assert(result._tag === "Failure");
        expect(Cause.hasDies(result.cause)).toBe(true);
        expect(Cause.pretty(result.cause)).toContain("_generated");
      }),
    );
  },
);
