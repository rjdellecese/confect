import * as assert from "node:assert/strict";
import { inspect } from "node:util";
import { mock } from "node:test";
import { expectTypeOf } from "expect-type";
import { Assert, Test, Spy } from "effect/testing";
import * as Record from "effect/Record";
import * as Context from "effect/Context";
import { FunctionSpec, GenericId, Ref } from "@confect/core";
import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import type * as Handler from "@confect/server/Handler";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import { RegisteredNodeFunction } from "@confect/server/node";
import { convexTest } from "convex-test";
import type { TestConvex } from "convex-test";
import { defineSchema, makeFunctionReference } from "convex/server";
import type { SignJwtOptions } from "convex/server";
import { createLocalJWKSet, errors, jwtVerify } from "jose";
import * as Console from "effect/Console";
import * as TestConsole from "effect/testing/TestConsole";
import eventsTable from "./fixtures/confect/_generated/tables/events";
import notesTable from "./fixtures/confect/_generated/tables/notes";
import tagsTable from "./fixtures/confect/_generated/tables/tags";
import usersTable from "./fixtures/confect/_generated/tables/users";
import tableNames from "./fixtures/confect/_generated/tableNames";
import confectSchema from "./fixtures/confect/_generated/schema";
import convexSchema from "./fixtures/confect/_generated/convexSchema";
import type * as CompilerOptions from "confect-test-types/CompilerOptions";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaCompiler from "effect/schema/SchemaCompiler";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Option from "effect/Option";
import * as DatabaseReader_ from "@confect/server/DatabaseReader";
import * as Document from "@confect/server/Document";
import * as DocumentIds from "@confect/server/DocumentIds";
import * as DatabaseWriter_ from "@confect/server/DatabaseWriter";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as QueryStream from "@confect/server/QueryStream";
import * as Table from "@confect/server/Table";
import * as Storage from "@confect/server/Storage";
import { StorageReader } from "@confect/server/StorageReader";
import refs from "./fixtures/confect/_generated/refs";
import {
  Auth,
  DatabaseReader,
  DatabaseWriter,
  MutationAuth,
  MutationCtx,
  MutationRunner,
  QueryRunner,
  Scheduler,
  TransactionMetadata,
} from "./fixtures/confect/_generated/services";
import { Id } from "./fixtures/confect/_generated/id";
import unnamedNotesTable from "./fixtures/confect/tables/notes";
import { PaginationDenied } from "./fixtures/confect/databaseReader.spec";
import {
  Forbidden,
  NotFound,
} from "./fixtures/confect/groups/typedErrors.spec";
import { NodeNotFound } from "./fixtures/confect/typedErrorsNode.spec";
import * as TestConfect from "./TestConfect";
import * as TestConfect_ from "../../../test/src/TestConfect";

const mockTime = Effect.fnUntraced(function* (now = 1_750_000_000_000) {
  yield* Effect.yieldNow;
  const keys = ["Date", "setTimeout", "clearTimeout"] as const;
  const original = Record.fromEntries(
    Array.map(
      keys,
      (key) =>
        [
          key,
          Assert.present(Object.getOwnPropertyDescriptor(globalThis, key)),
        ] as const,
    ),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      mock.timers.reset();
      Object.defineProperties(globalThis, original);
    }),
  );
  for (const key of keys) {
    Object.defineProperty(globalThis, key, {
      value: globalThis[key],
      configurable: true,
      writable: true,
    });
  }
  mock.timers.enable({ apis: ["Date", "setTimeout"], now });
});

const start = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const checkpoint = (signal: Promise<void>, operation: Promise<unknown>) =>
  Effect.promise(() =>
    Promise.race([
      signal,
      operation.then(() => Assert.fail("Operation finished before checkpoint")),
    ]),
  );
const wait = <A>(promise: Promise<A>) => Effect.promise(() => promise);
const request = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  requested: ReturnType<typeof Promise.withResolvers<void>>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect, { startImmediately: true });
    requested.resolve();
    return yield* Fiber.join(fiber);
  });
const store = (blob: Blob) =>
  Effect.flatMap(Storage.Storage, (storage) => storage.store(blob));
const readBlobText = (id: Id<"_storage">) =>
  Effect.gen(function* () {
    const storage = yield* Storage.Storage;
    const blob = yield* storage.get(id);
    return yield* Effect.promise(() => blob.text());
  });

const run = <A, E>(
  t: TestConvex<typeof convexSchema>,
  effect: Effect.Effect<A, E, Handler.MutationServices<typeof confectSchema>>,
) =>
  Effect.promise(() =>
    t.mutation((ctx) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(
            RegisteredConvexFunction.mutationLayer<typeof confectSchema>(
              tableNames,
              ctx,
            ),
          ),
        ),
      ),
    ),
  );

const patchNote = (writer: DatabaseWriter) => writer.table(notesTable).patch;

const tooLongText = String.repeat(101)("a");

const tooLongDiagnostic =
  'Expected a value with a length of at most 100\n  at ["text"]';

const expectFailure = <A, E>(result: Result.Result<A, E>): E => {
  const isFailure2 = Result.isFailure(result);
  Assert.ok(isFailure2);
  return result.failure;
};

// Insert a note then immediately delete it to obtain a well-formed Convex id
// that no longer points at any document. Convex's argument validators reject
// arbitrary strings when the spec declares Id<"notes">.
const insertAndDeleteNote = Effect.gen(function* () {
  const c = yield* TestConfect.TestConfect;
  return yield* c.run(
    Effect.gen(function* () {
      const writer = yield* DatabaseWriter;
      const id = yield* writer.table(notesTable).insert({ text: "transient" });
      yield* writer.table(notesTable).delete(id);
      return id;
    }),
    Id("notes"),
  );
}).pipe(Effect.orDie);

export default Test.root("integration")(function* () {
  yield* Test.suite({
    label: "TestConfect JWT signing",
    layer: TestConfect.layer,
  })(function* () {
    for (const authenticated of [false, true]) {
      yield* Test.test(
        `signs through run and shares deployment JWKS with identity=${authenticated}`,
      )(function* () {
        const previous = yield* Config.String("CONVEX_CLOUD_URL").pipe(
          Config.option,
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (Option.isNone(previous)) {
              delete process.env.CONVEX_CLOUD_URL;
            } else {
              process.env.CONVEX_CLOUD_URL = previous.value;
            }
          }),
        );
        process.env.CONVEX_CLOUD_URL = "https://jwt-tests.convex.cloud";
        const testConfect = yield* TestConfect.TestConfect;
        const identified = testConfect.withIdentity({ subject: "jwt-owner" });
        const c = authenticated ? identified : testConfect;
        const baseJwks = yield* testConfect.jwks();
        expectTypeOf(baseJwks).toEqualTypeOf<TestConfect_.DeploymentJwks>();
        Assert.strictEquals(baseJwks.keys.length, 1);
        Assert.strictEquals(
          Array.every(baseJwks.keys, (key) => !("d" in key)),
          true,
        );
        const options = {
          claims: {
            aud: ["confect-integration", "another-service"],
            sub: "token-subject",
            jti: "caller-token-id",
            permissions: ["read", "write"],
            metadata: { enabled: true, count: 2, optional: null },
          },
          expiresInSeconds: 60,
        } satisfies SignJwtOptions;
        const token = yield* c.run(
          Effect.gen(function* () {
            const auth = yield* MutationAuth;
            const identityAuth = yield* Auth;
            const identity = yield* Effect.result(identityAuth.userIdentity);
            if (authenticated) {
              Assert.ok(identity._tag === "Success");
              Assert.strictEquals(identity.success.subject, "jwt-owner");
            } else {
              Assert.ok(identity._tag === "Failure");
              Assert.strictEquals(
                identity.failure._tag,
                "NoUserIdentityFoundError",
              );
            }
            return yield* auth.signJwt(options);
          }),
          Schema.String,
        );
        const identityJwks = yield* identified.jwks();
        const repeatedJwks = yield* testConfect.jwks();
        assert.deepStrictEqual(identityJwks, baseJwks);
        assert.deepStrictEqual(repeatedJwks, baseJwks);
        for (const jwks of [baseJwks, identityJwks]) {
          const { payload, protectedHeader } = yield* Effect.promise(() =>
            jwtVerify(token, createLocalJWKSet(jwks), {
              issuer: "https://jwt-tests.convex.cloud",
              audience: "confect-integration",
              algorithms: ["ES256"],
            }),
          );
          Assert.strictEquals(protectedHeader.alg, "ES256");
          Assert.strictEquals(protectedHeader.typ, "JWT");
          Assert.equals(payload.aud, options.claims.aud);
          Assert.strictEquals(payload.sub, "token-subject");
          Assert.strictEquals(payload.jti, "caller-token-id");
          Assert.equals(payload.permissions, ["read", "write"]);
          Assert.equals(payload.metadata, {
            enabled: true,
            count: 2,
            optional: null,
          });
          Assert.ok(typeof payload.iat === "number");
          Assert.ok(typeof payload.exp === "number");
          Assert.strictEquals(payload.exp - payload.iat, 60);
          const expiredAt = DateTime.makeUnsafe((payload.exp + 1) * 1000).pipe(
            DateTime.toDateUtc,
          );
          yield* Effect.promise(() =>
            assert.rejects(
              jwtVerify(token, createLocalJWKSet(jwks), {
                audience: "wrong-service",
              }),
              errors.JWTClaimValidationFailed,
            ),
          );
          yield* Effect.promise(() =>
            assert.rejects(
              jwtVerify(token, createLocalJWKSet(jwks), {
                audience: "confect-integration",
                currentDate: expiredAt,
              }),
              errors.JWTExpired,
            ),
          );
        }
      });
    }

    yield* Test.test("rejects tokens from another TestConfect instance")(
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const token = yield* c.run(
          Effect.gen(function* () {
            const auth = yield* MutationAuth;
            return yield* auth.signJwt({
              claims: { aud: "confect-integration" },
              expiresInSeconds: 60,
            });
          }),
          Schema.String,
        );
        const otherContext = yield* TestConfect.layer.pipe(
          Layer.fresh,
          Layer.build,
        );
        const otherJwks = yield* Effect.gen(function* () {
          const other = yield* TestConfect.TestConfect;
          return yield* other.jwks();
        }).pipe(Effect.provideContext(otherContext));
        yield* Effect.promise(() =>
          assert.rejects(
            jwtVerify(token, createLocalJWKSet(otherJwks), {
              audience: "confect-integration",
            }),
            errors.JWKSNoMatchingKey,
          ),
        );
      }).pipe(Effect.scoped),
    );

    for (const expiresInSeconds of [1, 3600.9]) {
      yield* Test.test(
        `accepts lifetime ${expiresInSeconds} and truncates fractional seconds`,
      )(function* () {
        const c = yield* TestConfect.TestConfect;
        const token = yield* c.run(
          Effect.gen(function* () {
            const auth = yield* MutationAuth;
            return yield* auth.signJwt({
              claims: { aud: "confect-integration" },
              expiresInSeconds,
            });
          }),
          Schema.String,
        );
        const jwks = yield* c.jwks();
        const { payload } = yield* Effect.promise(() =>
          jwtVerify(token, createLocalJWKSet(jwks), {
            audience: "confect-integration",
            clockTolerance: 5,
          }),
        );
        Assert.ok(typeof payload.iat === "number");
        Assert.ok(typeof payload.exp === "number");
        Assert.strictEquals(
          payload.exp - payload.iat,
          Math.floor(expiresInSeconds),
        );
      });
    }

    for (const claim of [
      "iss",
      "iat",
      "exp",
      "nbf",
      "CvxRole",
      "CoNvEx_role",
    ]) {
      yield* Test.test(`keeps reserved claim ${claim} failures as defects`)(
        function* () {
          const c = yield* TestConfect.TestConfect;
          yield* c.run(
            Effect.gen(function* () {
              const auth = yield* MutationAuth;
              const extraClaims = { [claim]: "forbidden" };
              const options: SignJwtOptions = {
                claims: { aud: "confect-integration", ...extraClaims },
                expiresInSeconds: 60,
              };
              const result = yield* Effect.exit(auth.signJwt(options));
              Assert.ok(result._tag === "Failure");
              Assert.strictEquals(Cause.hasDies(result.cause), true);
              Assert.includes(Cause.pretty(result.cause), `'${claim}'`);
              Assert.includes(Cause.pretty(result.cause), "can't be provided");
            }),
          );
        },
      );
    }

    for (const expiresInSeconds of [-1, 0, 0.5, 3601]) {
      yield* Test.test(
        `keeps invalid lifetime ${expiresInSeconds} failures as defects`,
      )(function* () {
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const auth = yield* MutationAuth;
            const result = yield* Effect.exit(
              auth.signJwt({
                claims: { aud: "confect-integration" },
                expiresInSeconds,
              }),
            );
            Assert.ok(result._tag === "Failure");
            Assert.strictEquals(Cause.hasDies(result.cause), true);
            Assert.includes(Cause.pretty(result.cause), "expiresIn");
          }),
        );
      });
    }
  });

  yield* Test.suite("mock search compatibility")(function* () {
    const table = Table.make(() =>
      Schema.Struct({
        text: Schema.optionalKey(
          Schema.Union([Schema.String, Schema.Null, Schema.Finite]),
        ),
      }),
    ).searchIndex("text", { searchField: "text" })("entries");
    const schema = DatabaseSchema.make({ entries: table });
    const layer = TestConfect_.layer<typeof schema>(
      [table.tableName],
      defineSchema({ entries: Table.tableDefinition(table) }),
      import.meta.glob("./fixtures/convex/_generated/*.js"),
    );
    yield* Test.suite({ label: "non-string fields", layer })(function* () {
      for (const value of [undefined, null, 123]) {
        yield* Test.test(
          `skips non-string search field ${globalThis.String(value)} through Confect readers`,
        )(function* () {
          const c = yield* TestConfect_.TestConfect<typeof schema>();
          yield* c.run(
            Effect.gen(function* () {
              const writer =
                yield* DatabaseWriter_.DatabaseWriter<typeof schema>();
              const reader =
                yield* DatabaseReader_.DatabaseReader<typeof schema>();
              yield* writer
                .table(table)
                .insert(value === undefined ? {} : { text: value });
              yield* writer.table(table).insert({ text: "123 null undefined" });
              const results = yield* reader
                .table(table)
                .search("text", (q) =>
                  q.search("text", globalThis.String(value)),
                )
                .collect();
              Assert.equals(
                Array.map(results, (doc) => doc.text),
                ["123 null undefined"],
              );
            }),
          );
        });
      }
    });
  });

  yield* Test.suite({
    label: "mock query compatibility",
    layer: TestConfect.layer,
  })(function* () {
    yield* Test.test("pins the Effect clock inside TestConfect.run")(
      Effect.gen(function* () {
        yield* mockTime(1_750_000_000_000);
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const before = yield* Clock.currentTimeMillis;
            mock.timers.setTime(1_750_000_001_000);
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;
            const id = yield* writer
              .table(notesTable)
              .insert({ text: "pinned" });
            const doc = yield* reader.table(notesTable).get(id);
            const after = yield* Clock.currentTimeMillis;
            Assert.strictEquals(before, 1_750_000_000_000);
            Assert.strictEquals(after, before);
            Assert.greaterThanOrEqualTo(doc._creationTime, before);
          }),
        );
      }).pipe(Effect.scoped),
    );

    yield* Test.test(
      "enforces search candidate limits without blocking early reads",
    )(function* () {
      const c = yield* TestConfect.TestConfect;
      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;
          for (let i = 0; i < 1025; i++) {
            yield* writer
              .table(notesTable)
              .insert({ text: "candidate", tag: "skip" });
          }
          const search = () =>
            reader
              .table(notesTable)
              .search("text", (q) => q.search("text", "candidate"));
          const taken = yield* search().take(2);
          Assert.strictEquals(taken.length, 2);
          const page = yield* search().paginate({
            numItems: 2,
            cursor: null,
          });
          Assert.strictEquals(page.page.length, 2);
          const collected = yield* Effect.exit(search().collect());
          Assert.ok(collected._tag === "Failure");
          Assert.includes(
            Cause.pretty(collected.cause),
            "Search query scanned too many documents",
          );
          const filtered = yield* Effect.exit(
            search().paginate({ numItems: 1, cursor: null }, (q) =>
              q.eq(q.field("tag"), "keep"),
            ),
          );
          Assert.ok(filtered._tag === "Failure");
          Assert.includes(
            Cause.pretty(filtered.cause),
            "Search query scanned too many documents",
          );
        }),
      );
    });

    yield* Test.test(
      "allows multiple native pagination pages in TestConfect.run",
    )(function* () {
      const c = yield* TestConfect.TestConfect;
      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;
          yield* writer.table(notesTable).insert({ text: "first" });
          yield* writer.table(notesTable).insert({ text: "second" });
          const first = yield* reader
            .table(notesTable)
            .index("by_text")
            .paginate({ numItems: 1, cursor: null });
          const second = yield* reader
            .table(notesTable)
            .index("by_text")
            .paginate({ numItems: 1, cursor: first.continueCursor });
          Assert.equals(
            Array.map(first.page, (doc) => doc.text),
            ["first"],
          );
          Assert.equals(
            Array.map(second.page, (doc) => doc.text),
            ["second"],
          );
        }),
      );
    });
  });

  yield* Test.suite("mock transaction clocks")(function* () {
    const now = 1_750_000_000_000;
    const clockReading = Schema.Struct({
      time: Schema.Finite,
      snapshot: Schema.BigInt,
    });
    const readSpec = FunctionSpec.publicQuery({
      name: "read",
      returns: () => clockReading,
    });
    const insertSpec = FunctionSpec.publicMutation({
      name: "insert",
      returns: () =>
        Schema.Struct({
          time: Schema.Finite,
          snapshot: Schema.BigInt,
          creationTime: Schema.Finite,
        }),
    });
    const readRef = Ref.make("clocks", readSpec);
    const insertRef = Ref.make("clocks", insertSpec);
    const read = FunctionRegistryItem.make({
      functionSpec: readSpec,
      groupMiddlewareAttachments: [],
      handler: () =>
        Effect.gen(function* () {
          const metadata = yield* TransactionMetadata;
          return {
            time: yield* Clock.currentTimeMillis,
            snapshot: yield* metadata.snapshotTimestamp,
          };
        }),
    });
    const insert = FunctionRegistryItem.make({
      functionSpec: insertSpec,
      groupMiddlewareAttachments: [],
      handler: () =>
        Effect.gen(function* () {
          const runner = yield* QueryRunner;
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;
          const clock = yield* runner.runQuery(readRef);
          const id = yield* writer.table(notesTable).insert({ text: "clock" });
          const doc = yield* reader.table(notesTable).get(id);
          const time = yield* Clock.currentTimeMillis;
          Assert.strictEquals(time, clock.time);
          return { ...clock, creationTime: doc._creationTime };
        }),
    });
    Assert.ok(read._tag === "Confect");
    Assert.ok(insert._tag === "Confect");
    const layer = TestConfect_.layer<typeof confectSchema>(
      tableNames,
      convexSchema,
      {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/clocks.ts": () =>
          Promise.resolve({
            read: RegisteredConvexFunction.make(tableNames, read),
            insert: RegisteredConvexFunction.make(tableNames, insert),
          }),
      },
    );

    yield* Test.suite({ label: "Confect runners", layer })(function* () {
      for (const delta of [1000, -1000]) {
        yield* Test.test(
          `inherits the parent clock through nested queries and mutations with wall delta ${delta}`,
        )(
          Effect.gen(function* () {
            yield* mockTime(now);
            const c = yield* TestConfect.TestConfect;
            yield* c.run(Effect.void);
            yield* c.run(Effect.void);
            yield* c.run(
              Effect.gen(function* () {
                const queries = yield* QueryRunner;
                const mutations = yield* MutationRunner;
                const metadata = yield* TransactionMetadata;
                const time = yield* Clock.currentTimeMillis;
                const snapshot = yield* metadata.snapshotTimestamp;
                Assert.strictEquals(time, now + 1);
                Assert.isTrue(BigInt(time) * 1_000_000n >= snapshot);
                mock.timers.setTime(now + delta);
                const nestedQuery = yield* queries.runQuery(readRef);
                Assert.equals(nestedQuery, {
                  time,
                  snapshot,
                });
                const nestedMutation = yield* mutations.runMutation(insertRef);
                Assert.equals(nestedMutation, {
                  time,
                  snapshot,
                  creationTime: time,
                });
                const after = yield* Clock.currentTimeMillis;
                Assert.strictEquals(after, time);
              }),
            );
          }).pipe(Effect.scoped),
        );
      }

      yield* Test.test(
        "bounds top-level handler clocks across frozen and moving wall time",
      )(
        Effect.gen(function* () {
          yield* mockTime(now);
          const c = yield* TestConfect.TestConfect;
          let previous = now;
          for (const delta of [0, 0, -1000, 1000]) {
            mock.timers.setTime(now + delta);
            const query = yield* c.query(readRef);
            Assert.greaterThanOrEqualTo(query.time, previous);
            Assert.greaterThanOrEqualTo(query.time, now + delta);
            Assert.isTrue(BigInt(query.time) * 1_000_000n >= query.snapshot);
            const mutation = yield* c.mutation(insertRef);
            Assert.greaterThanOrEqualTo(mutation.time, query.time);
            Assert.isTrue(
              BigInt(mutation.time) * 1_000_000n >= mutation.snapshot,
            );
            Assert.greaterThanOrEqualTo(mutation.creationTime, mutation.time);
            previous = mutation.time;
          }
        }).pipe(Effect.scoped),
      );
    });
  });

  yield* Test.suite("Generated function registration")(function* () {
    yield* Test.test(
      "retains the single-pagination budget in registered queries",
    )(function* () {
      const item = FunctionRegistryItem.make({
        functionSpec: FunctionSpec.publicQuery({
          name: "run",
          returns: () => Schema.Null,
        }),
        groupMiddlewareAttachments: [],
        handler: () =>
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            yield* reader
              .table(notesTable)
              .index("by_text")
              .paginate({ numItems: 1, cursor: null });
            yield* reader
              .table(notesTable)
              .index("by_text")
              .paginate({ numItems: 1, cursor: null });
            return null;
          }).pipe(Effect.orDie),
      });
      Assert.ok(item._tag === "Confect");
      const registered = RegisteredConvexFunction.make(tableNames, item);
      const t = convexTest(convexSchema, {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/paginationBudget.ts": () =>
          Promise.resolve({ run: registered }),
      });
      const result = yield* Effect.exit(
        Effect.promise(() =>
          t.query(makeFunctionReference<"query">("paginationBudget:run"), {}),
        ),
      );
      Assert.ok(result._tag === "Failure");
      Assert.includes(Cause.pretty(result.cause), "single paginated query");
    });

    yield* Test.test("defers validators across generated handler forwarding")(
      function* () {
        const {
          compileArgsSchema: compileArgs,
          compileReturnsSchema: compileReturns,
        } = SchemaToValidator;
        Spy.clear(compileArgs);
        Spy.clear(compileReturns);
        yield* Effect.promise(() => import("./fixtures/convex/groups/notes"));
        Assert.strictEquals(Spy.calls(compileArgs).length, 0);
        Assert.strictEquals(Spy.calls(compileReturns).length, 0);

        const backend = convexTest(
          convexSchema,
          import.meta.glob([
            "./fixtures/convex/**/*.ts",
            "./fixtures/convex/**/*.js",
            "!./fixtures/convex/**/*.*.*",
          ]),
        );
        const list = makeFunctionReference<"query">("groups/notes:list");
        const promiseResult = yield* Effect.promise(() =>
          backend.query(list, {}),
        );
        Assert.equals(promiseResult, []);
        Assert.strictEquals(Spy.calls(compileArgs).length, 1);
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);

        const promiseResult2 = yield* Effect.promise(() =>
          backend.query(list, {}),
        );
        Assert.equals(promiseResult2, []);
        Assert.strictEquals(Spy.calls(compileArgs).length, 1);
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);
      },
    );
  });

  yield* Test.suite("DocumentIds")(function* () {
    yield* Test.suite({ label: "TestConfect.run", layer: TestConfect.layer })(
      function* () {
        for (const authenticated of [false, true]) {
          yield* Test.test(
            `identifies application IDs from the model's table names with identity=${authenticated}`,
          )(function* () {
            const c = yield* TestConfect.TestConfect;
            const client = authenticated
              ? c.withIdentity({ subject: "viewer" })
              : c;
            yield* client.run(
              Effect.gen(function* () {
                const writer = yield* DatabaseWriter;
                const ids =
                  yield* DocumentIds.DocumentIds<typeof confectSchema>();
                const id = yield* writer
                  .table(notesTable)
                  .insert({ text: "ID inspection" });
                const identified = yield* ids.identify(id);
                Assert.equals(identified, Option.some({ table: "notes", id }));
              }),
            );
          });
        }
      },
    );

    type UsersOnly = DatabaseSchema.DatabaseSchema<{
      users: typeof usersTable;
    }>;
    const usersOnly = TestConfect_.layer<UsersOnly>(
      [usersTable.tableName],
      convexSchema,
      import.meta.glob([
        "./fixtures/convex/_generated/*.js",
        "./fixtures/convex/groups/notes.ts",
      ]),
    );
    yield* Test.suite({ label: "wider Convex deployment", shared: usersOnly })(
      function* () {
        yield* Test.test(
          "ignores IDs from deployment-only tables in TestConfect.run",
        )(function* () {
          const c = yield* TestConfect_.TestConfect<UsersOnly>();
          const noteId = yield* c.mutation(refs.public.groups.notes.insert, {
            text: "native only",
          });
          yield* c.run(
            Effect.gen(function* () {
              const ids = yield* DocumentIds.DocumentIds<UsersOnly>();
              const identified = yield* ids.identify(noteId);
              Assert.equals(identified, Option.none());
            }),
          );
        });
      },
    );

    const cases = [
      {
        name: "public query",
        spec: FunctionSpec.publicQuery({
          name: "run",
          args: () => ({ input: Schema.String }),
          returns: () => Schema.Boolean,
        }),
        invoke: (t: ReturnType<typeof convexTest>, input: string) =>
          t.query(makeFunctionReference<"query">("documentIds:run"), { input }),
      },
      {
        name: "internal query",
        spec: FunctionSpec.internalQuery({
          name: "run",
          args: () => ({ input: Schema.String }),
          returns: () => Schema.Boolean,
        }),
        invoke: (t: ReturnType<typeof convexTest>, input: string) =>
          t.query(makeFunctionReference<"query">("documentIds:run"), { input }),
      },
      {
        name: "public mutation",
        spec: FunctionSpec.publicMutation({
          name: "run",
          args: () => ({ input: Schema.String }),
          returns: () => Schema.Boolean,
        }),
        invoke: (t: ReturnType<typeof convexTest>, input: string) =>
          t.mutation(makeFunctionReference<"mutation">("documentIds:run"), {
            input,
          }),
      },
      {
        name: "internal mutation",
        spec: FunctionSpec.internalMutation({
          name: "run",
          args: () => ({ input: Schema.String }),
          returns: () => Schema.Boolean,
        }),
        invoke: (t: ReturnType<typeof convexTest>, input: string) =>
          t.mutation(makeFunctionReference<"mutation">("documentIds:run"), {
            input,
          }),
      },
    ];
    for (const { name, spec, invoke } of cases) {
      yield* Test.test(`provides ID operations to a registered ${name}`)(
        function* () {
          const item = FunctionRegistryItem.make({
            functionSpec: spec,
            groupMiddlewareAttachments: [],
            handler: ({ input }) =>
              Effect.gen(function* () {
                const ids =
                  yield* DocumentIds.DocumentIds<typeof confectSchema>();
                const parsed = yield* ids.parse("notes", input);
                const identified = yield* ids.identify(input);
                const parseResult = yield* ids.parse("users", input);
                return (
                  Option.isSome(parsed) &&
                  parsed.value === input &&
                  Option.isSome(identified) &&
                  identified.value.table === "notes" &&
                  identified.value.id === input &&
                  Option.isNone(parseResult)
                );
              }),
          });
          Assert.ok(item._tag === "Confect");
          const registered = RegisteredConvexFunction.make(tableNames, item);
          const t = convexTest(convexSchema, {
            ...import.meta.glob("./fixtures/convex/_generated/*.js"),
            "./fixtures/convex/documentIds.ts": () =>
              Promise.resolve({ run: registered }),
          });
          const id = yield* Effect.promise(() =>
            t.run(({ db }) =>
              db
                .insert("notes", { text: "ID inspection" })
                .then((inserted) =>
                  db.delete("notes", inserted).then(() => inserted),
                ),
            ),
          );
          const promiseResult3 = yield* Effect.promise(() => invoke(t, id));
          Assert.strictEquals(promiseResult3, true);
        },
      );
    }
  });

  yield* Test.suite("Storage")(function* () {
    const read = Effect.gen(function* () {
      const storage = yield* Storage.Storage;
      const legacy = yield* StorageReader;
      return storage.getUrl === legacy.getUrl
        ? "shared reader"
        : "different readers";
    });
    const write = Effect.gen(function* () {
      const storage = yield* Storage.Storage;
      return (yield* storage.generateUploadUrl).protocol;
    });
    const roundtrip = Effect.gen(function* () {
      const storage = yield* Storage.Storage;
      const id = yield* storage.store(new Blob(["storage roundtrip"]));
      const getUrlResult = yield* storage.getUrl(id);
      Assert.instanceOf(getUrlResult, URL);
      const blob = yield* storage.get(id);
      const text = yield* Effect.promise(() => blob.text());
      yield* storage.delete(id);
      Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
      Assert.strictEquals((yield* Effect.flip(storage.getUrl(id))).id, id);
      return text;
    }).pipe(Effect.orDie);
    const cases = [
      {
        name: "query",
        spec: FunctionSpec.publicQuery({
          name: "run",
          returns: () => Schema.String,
        }),
        handler: read,
        expected: "shared reader",
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.query(makeFunctionReference<"query">("storage:run"), {}),
      },
      {
        name: "mutation",
        spec: FunctionSpec.publicMutation({
          name: "run",
          returns: () => Schema.String,
        }),
        handler: write,
        expected: "https:",
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.mutation(makeFunctionReference<"mutation">("storage:run"), {}),
      },
      {
        name: "mutation Blob roundtrip",
        spec: FunctionSpec.publicMutation({
          name: "run",
          returns: () => Schema.String,
        }),
        handler: roundtrip,
        expected: "storage roundtrip",
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.mutation(makeFunctionReference<"mutation">("storage:run"), {}),
      },
      {
        name: "action",
        spec: FunctionSpec.publicAction({
          name: "run",
          returns: () => Schema.String,
        }),
        handler: roundtrip,
        expected: "storage roundtrip",
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.action(makeFunctionReference<"action">("storage:run"), {}),
      },
      {
        name: "Node action",
        spec: FunctionSpec.publicNodeAction({
          name: "run",
          returns: () => Schema.String,
        }),
        handler: roundtrip,
        expected: "storage roundtrip",
        register: RegisteredNodeFunction.make,
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.action(makeFunctionReference<"action">("storage:run"), {}),
      },
    ];

    for (const { name, spec, handler, expected, register, invoke } of cases) {
      yield* Test.test(`provides unified storage to a registered ${name}`)(
        function* () {
          const item = FunctionRegistryItem.make({
            functionSpec: spec,
            groupMiddlewareAttachments: [],
            handler: () => handler,
          });
          Assert.ok(item._tag === "Confect");
          const registered = register(item);
          const t = convexTest(convexSchema, {
            ...import.meta.glob("./fixtures/convex/_generated/*.js"),
            "./fixtures/convex/storage.ts": () =>
              Promise.resolve({ run: registered }),
          });
          const promiseResult4 = yield* Effect.promise(() => invoke(t));
          Assert.strictEquals(promiseResult4, expected);
        },
      );
    }
  });

  yield* Test.suite({
    label: "TestConfect Blob storage",
    layer: TestConfect.layer,
  })(function* () {
    for (const authenticated of [false, true]) {
      yield* Test.test(
        `provides Blob storage through run with identity=${authenticated}`,
      )(function* () {
        const testConfect = yield* TestConfect.TestConfect;
        const c = authenticated
          ? testConfect.withIdentity({ subject: "storage-owner" })
          : testConfect;
        yield* c.run(
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const id = yield* storage.store(
              new Blob(["TestConfect Blob"], { type: "text/plain" }),
            );
            const blob = yield* storage.get(id);
            const text = yield* Effect.promise(() => blob.text());
            Assert.strictEquals(text, "TestConfect Blob");
            Assert.strictEquals(blob.type, "text/plain");
            yield* storage.delete(id);
            Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
          }),
        );
      });
    }
  });

  yield* Test.suite("action storage transaction isolation")(function* () {
    const actionSpec = FunctionSpec.publicAction({
      name: "run",
      returns: () => Id("_storage"),
    });
    const actionRef = Ref.make("storageIsolation", actionSpec);
    const nestedSpec = FunctionSpec.publicMutation({
      name: "replace",
      args: () => ({ id: Id("_storage") }),
      returns: () => Id("_storage"),
    });
    const nestedRef = Ref.make("storageIsolation", nestedSpec);
    const makeTest = <E>(
      action: Effect.Effect<
        Id<"_storage">,
        E,
        Handler.ActionServices<typeof confectSchema>
      >,
    ) => {
      const runAction = FunctionRegistryItem.make({
        functionSpec: actionSpec,
        groupMiddlewareAttachments: [],
        handler: () => action,
      });
      const replace = FunctionRegistryItem.make({
        functionSpec: nestedSpec,
        groupMiddlewareAttachments: [],
        handler: ({ id }) =>
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            yield* storage.delete(id);
            return yield* storage.store(new Blob(["nested"]));
          }),
      });
      Assert.ok(runAction._tag === "Confect");
      Assert.ok(replace._tag === "Confect");
      const modules = {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/storageIsolation.ts": () =>
          Promise.resolve({
            run: RegisteredConvexFunction.make(tableNames, runAction),
            replace: RegisteredConvexFunction.make(tableNames, replace),
          }),
      };
      return Layer.build(
        TestConfect_.layer<typeof confectSchema>(
          tableNames,
          convexSchema,
          modules,
        ),
      ).pipe(Effect.map(Context.get(TestConfect.TestConfect)));
    };
    class PausedBlob extends Blob {
      readonly reading = Promise.withResolvers<void>();
      readonly release = Promise.withResolvers<void>();

      override arrayBuffer() {
        this.reading.resolve();
        return this.release.promise.then(() => super.arrayBuffer());
      }
    }
    const files = Effect.gen(function* () {
      const reader = yield* DatabaseReader;
      return yield* reader
        .table(Table._storage)
        .index("by_creation_time")
        .collect();
    });

    for (const invocation of ["direct", "scheduled"]) {
      yield* Test.test(
        `${invocation} action stores wait for an unrelated mutation to commit`,
      )(
        Effect.gen(function* () {
          const started = Promise.withResolvers<void>();
          const allowStore = Promise.withResolvers<void>();
          const requested = Promise.withResolvers<void>();
          const mutating = Promise.withResolvers<void>();
          const commit = Promise.withResolvers<void>();
          const blob = new PausedBlob(["action"]);
          const t = yield* makeTest(
            Effect.gen(function* () {
              started.resolve();
              yield* Effect.promise(() => allowStore.promise);
              return yield* request(store(blob), requested);
            }),
          );
          let action: Promise<unknown> | undefined;
          let mutation: Promise<unknown> | undefined;
          yield* Effect.gen(function* () {
            if (invocation === "scheduled") {
              yield* mockTime();
              const job = yield* t.run(
                Effect.gen(function* () {
                  const scheduler = yield* Scheduler;
                  return yield* scheduler.runAfter(Duration.zero, actionRef);
                }),
                Id("_scheduled_functions"),
              );
              mock.timers.tick(0);
              action = start(t.finishInProgressScheduledFunctions()).then(() =>
                start(
                  t.run(
                    Effect.gen(function* () {
                      const reader = yield* DatabaseReader;
                      Assert.strictEquals(
                        (yield* reader
                          .table(Table._scheduled_functions)
                          .get(job)).state.kind,
                        "success",
                      );
                    }),
                  ),
                ),
              );
            } else {
              action = start(t.action(actionRef));
            }
            yield* checkpoint(started.promise, action);
            mutation = start(
              t.run(
                Effect.gen(function* () {
                  mutating.resolve();
                  yield* Effect.promise(() => commit.promise);
                }),
              ),
            );
            yield* checkpoint(mutating.promise, mutation);
            allowStore.resolve();
            yield* checkpoint(requested.promise, action);
            commit.resolve();
            if (mutation !== undefined) {
              yield* wait(mutation);
            }
            blob.release.resolve();
            yield* wait(action);
            yield* t.run(
              Effect.gen(function* () {
                const stored = yield* files;
                Assert.strictEquals(stored.length, 1);
                const file = stored[0];
                Assert.ok(file !== undefined);
                const content = yield* readBlobText(file._id);
                Assert.strictEquals(content, "action");
              }),
            );
          }).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                allowStore.resolve();
                commit.resolve();
                blob.release.resolve();
                yield* Effect.promise(() =>
                  Promise.allSettled([action, mutation]),
                );
              }),
            ),
          );
        }).pipe(Effect.scoped),
      );
    }

    yield* Test.test("concurrent actions store blobs in separate transactions")(
      function* () {
        const firstBlob = new PausedBlob(["first"]);
        const secondBlob = new PausedBlob(["second"]);
        const requested = Promise.withResolvers<void>();
        let calls = 0;
        const t = yield* makeTest(
          Effect.suspend(() =>
            calls++ === 0
              ? store(firstBlob)
              : request(store(secondBlob), requested),
          ),
        );
        const first = start(t.action(actionRef));
        let second: Promise<Id<"_storage">> | undefined;
        yield* Effect.gen(function* () {
          yield* checkpoint(firstBlob.reading.promise, first);
          second = start(t.action(actionRef));
          yield* checkpoint(requested.promise, second);
          firstBlob.release.resolve();
          const firstId = yield* wait(first);
          secondBlob.release.resolve();
          const secondId = yield* wait(second);
          yield* t.run(
            Effect.gen(function* () {
              const firstText = yield* readBlobText(firstId);
              Assert.strictEquals(firstText, "first");
              const secondText = yield* readBlobText(secondId);
              Assert.strictEquals(secondText, "second");
              const stored = yield* files;
              Assert.strictEquals(stored.length, 2);
            }),
          );
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              firstBlob.release.resolve();
              secondBlob.release.resolve();
              yield* Effect.promise(() => Promise.allSettled([first, second]));
            }),
          ),
        );
      },
    );

    yield* Test.test("action deletion survives an unrelated mutation rollback")(
      function* () {
        const mutating = Promise.withResolvers<void>();
        const rollback = Promise.withResolvers<void>();
        const requested = Promise.withResolvers<void>();
        const id = Promise.withResolvers<Id<"_storage">>();
        const t = yield* makeTest(
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const existing = yield* Effect.promise(() => id.promise);
            yield* request(storage.delete(existing), requested);
            return existing;
          }),
        );
        const existing = yield* t.run(
          store(new Blob(["existing"])),
          Id("_storage"),
        );
        id.resolve(existing);
        const mutation = start(
          t.run(
            Effect.gen(function* () {
              yield* store(new Blob(["rolled back"]));
              mutating.resolve();
              yield* Effect.promise(() => rollback.promise);
              return yield* Effect.die("unrelated rollback");
            }),
          ),
        );
        const outcome = Promise.allSettled([mutation]);
        let action: Promise<unknown> | undefined;
        yield* Effect.gen(function* () {
          yield* checkpoint(mutating.promise, mutation);
          action = start(t.action(actionRef));
          yield* checkpoint(requested.promise, action);
          rollback.resolve();
          const [settled] = yield* wait(outcome);
          Assert.equals(settled, {
            status: "rejected",
            reason: "unrelated rollback",
          });
          yield* wait(action);
          yield* t.run(
            Effect.gen(function* () {
              const storage = yield* Storage.Storage;
              Assert.strictEquals(
                (yield* Effect.flip(storage.get(existing))).id,
                existing,
              );
              Assert.strictEquals(
                (yield* Effect.flip(storage.getUrl(existing))).id,
                existing,
              );
              const stored = yield* files;
              Assert.equals(stored, []);
            }),
          );
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              rollback.resolve();
              yield* Effect.promise(() =>
                Promise.allSettled([mutation, action]),
              );
            }),
          ),
        );
      },
    );

    yield* Test.test("nested mutation storage rolls back with its parent")(
      function* () {
        const t = yield* makeTest(store(new Blob(["existing"])));
        const existing = yield* t.action(actionRef);
        const created: Array<Id<"_storage">> = [];
        yield* Effect.promise(() =>
          assert.rejects(
            start(
              t.run(
                Effect.gen(function* () {
                  const runner = yield* MutationRunner;
                  const storage = yield* Storage.Storage;
                  const id = yield* runner.runMutation(nestedRef, {
                    id: existing,
                  });
                  created.push(id);
                  const nestedText = yield* readBlobText(id);
                  Assert.strictEquals(nestedText, "nested");
                  Assert.strictEquals(
                    (yield* Effect.flip(storage.get(existing))).id,
                    existing,
                  );
                  return yield* Effect.die("parent rollback");
                }),
              ),
            ),
            /parent rollback/,
          ),
        );
        yield* t.run(
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const restoredText = yield* readBlobText(existing);
            Assert.strictEquals(restoredText, "existing");
            Assert.strictEquals(created.length, 1);
            for (const id of created) {
              Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
              Assert.strictEquals(
                (yield* Effect.flip(storage.getUrl(id))).id,
                id,
              );
            }
            const stored = yield* files;
            Assert.equals(
              Array.map(stored, (file) => file._id),
              [existing],
            );
          }),
        );
      },
    );

    yield* Test.test(
      "storage uses its own test instance, not the caller's transaction",
    )(function* () {
      const inner = yield* makeTest(store(new Blob(["inner"])));
      const outer = yield* makeTest(store(new Blob(["outer"])));
      const id = yield* outer.run(inner.action(actionRef), Id("_storage"));
      yield* inner.run(
        Effect.gen(function* () {
          const content = yield* readBlobText(id);
          Assert.strictEquals(content, "inner");
        }),
      );
      yield* outer.run(
        Effect.gen(function* () {
          const stored = yield* files;
          Assert.equals(stored, []);
        }),
      );
    });

    yield* Test.test(
      "storage reenters a live ancestor transaction and rolls back with it",
    )(function* () {
      const outer = yield* makeTest(store(new Blob(["ancestor"])));
      const inner = yield* makeTest(store(new Blob(["inner"])));
      const created: Array<Id<"_storage">> = [];
      yield* Effect.promise(() =>
        assert.rejects(
          start(
            outer.run(
              Effect.gen(function* () {
                const id = yield* inner.run(
                  outer.action(actionRef),
                  Id("_storage"),
                );
                created.push(id);
                const content = yield* readBlobText(id);
                Assert.strictEquals(content, "ancestor");
                return yield* Effect.die("ancestor rollback");
              }),
            ),
          ),
          /ancestor rollback/,
        ),
      );
      for (const t of [outer, inner]) {
        yield* t.run(
          Effect.gen(function* () {
            const stored = yield* files;
            Assert.equals(stored, []);
          }),
        );
      }
      Assert.strictEquals(created.length, 1);
      yield* outer.run(
        Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          for (const id of created) {
            Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
          }
        }),
      );
    });

    for (const state of ["foreign", "expired idle", "expired busy"]) {
      yield* Test.test(`${state} markers cannot join an unrelated transaction`)(
        function* () {
          const started = Promise.withResolvers<void>();
          const allowStore = Promise.withResolvers<void>();
          const requested = Promise.withResolvers<void>();
          const mutating = Promise.withResolvers<void>();
          const commit = Promise.withResolvers<void>();
          const blob = new PausedBlob(["isolated"]);
          const t = yield* makeTest(
            Effect.gen(function* () {
              started.resolve();
              yield* Effect.promise(() => allowStore.promise);
              return yield* request(store(blob), requested);
            }),
          );
          const outer = yield* makeTest(store(new Blob(["outer"])));
          let action: Promise<Id<"_storage">> | undefined;
          let mutation: Promise<unknown> | undefined;
          yield* Effect.gen(function* () {
            if (state !== "foreign") {
              yield* t.run(
                Effect.gen(function* () {
                  action = start(t.action(actionRef));
                  yield* checkpoint(started.promise, action);
                }),
              );
            }
            if (state !== "expired idle") {
              mutation = start(
                t.run(
                  Effect.gen(function* () {
                    mutating.resolve();
                    yield* Effect.promise(() => commit.promise);
                  }),
                ),
              );
              yield* checkpoint(mutating.promise, mutation);
            }
            if (state === "foreign") {
              action = start(outer.run(t.action(actionRef), Id("_storage")));
            }
            Assert.ok(action !== undefined);
            yield* checkpoint(started.promise, action);
            allowStore.resolve();
            yield* checkpoint(requested.promise, action);
            commit.resolve();
            if (mutation !== undefined) {
              yield* wait(mutation);
            }
            blob.release.resolve();
            const id = yield* wait(action);
            yield* t.run(
              Effect.gen(function* () {
                const content = yield* readBlobText(id);
                Assert.strictEquals(content, "isolated");
                const stored = yield* files;
                Assert.equals(
                  Array.map(stored, (file) => file._id),
                  [id],
                );
              }),
            );
            yield* outer.run(
              Effect.gen(function* () {
                const stored = yield* files;
                Assert.equals(stored, []);
              }),
            );
          }).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                allowStore.resolve();
                commit.resolve();
                blob.release.resolve();
                yield* Effect.promise(() =>
                  Promise.allSettled([mutation, action]),
                );
              }),
            ),
          );
        },
      );
    }
  });

  yield* Test.suite("mutation Blob transactions")(function* () {
    const modules = import.meta.glob("./fixtures/convex/_generated/*.js");

    for (const type of ["application/octet-stream", ""]) {
      yield* Test.test(`preserves bytes, SHA256 and MIME type "${type}"`)(
        function* () {
          const t = convexTest(convexSchema, modules);
          const id = yield* run(
            t,
            Effect.gen(function* () {
              const storage = yield* Storage.Storage;
              const storageId = yield* storage.store(
                new Blob([new Uint8Array([12, 0])], { type }),
                { sha256: "v2DkNJys5rzg1VLo14NCjbZtDWSb2eQwo2J+LuFKyDk=" },
              );
              const blob = yield* storage.get(storageId);
              Assert.strictEquals(blob.type, type);
              const buffer = yield* Effect.promise(() => blob.arrayBuffer());
              Assert.equals(new Uint8Array(buffer), new Uint8Array([12, 0]));
              return storageId;
            }),
          );
          yield* run(
            t,
            Effect.gen(function* () {
              const storage = yield* Storage.Storage;
              const reader = yield* DatabaseReader;
              const blob = yield* storage.get(id);
              Assert.strictEquals(blob.size, 2);
              Assert.strictEquals(blob.type, type);
              const metadata = yield* reader.table(Table._storage).get(id);
              Assert.strictEquals(
                metadata.sha256,
                "v2DkNJys5rzg1VLo14NCjbZtDWSb2eQwo2J+LuFKyDk=",
              );
              Assert.strictEquals(metadata.contentType, type || undefined);
            }),
          );
        },
      );
    }

    yield* Test.test("rejects a mismatched SHA256 without persisting a file")(
      function* () {
        const t = convexTest(convexSchema, modules);
        const result = yield* Effect.exit(
          run(
            t,
            Effect.gen(function* () {
              const storage = yield* Storage.Storage;
              yield* storage.store(new Blob(["invalid digest"]), {
                sha256: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
              });
            }),
          ),
        );
        Assert.ok(result._tag === "Failure");
        Assert.match(Cause.pretty(result.cause), /Sha256 mismatch/);
        yield* run(
          t,
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            const files = yield* reader
              .table(Table._storage)
              .index("by_creation_time")
              .collect();
            Assert.equals(files, []);
          }),
        );
      },
    );

    yield* Test.test(
      "rolls back stored bytes and restores deleted files on failure",
    )(function* () {
      const t = convexTest(convexSchema, modules);
      const existingId = yield* run(
        t,
        Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          return yield* storage.store(new Blob(["existing"]));
        }),
      );
      const createdIds: Array<typeof existingId> = [];
      const result = yield* Effect.exit(
        run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const id = yield* storage.store(new Blob(["rolled back"]));
            createdIds.push(id);
            yield* storage.delete(existingId);
            Assert.strictEquals(
              (yield* Effect.flip(storage.get(existingId))).id,
              existingId,
            );
            return yield* Effect.die("storage rollback");
          }),
        ),
      );
      Assert.ok(result._tag === "Failure");
      Assert.includes(Cause.pretty(result.cause), "storage rollback");
      Assert.strictEquals(createdIds.length, 1);
      yield* run(
        t,
        Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          const reader = yield* DatabaseReader;
          const blob = yield* storage.get(existingId);
          const text = yield* Effect.promise(() => blob.text());
          Assert.strictEquals(text, "existing");
          for (const id of createdIds) {
            Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
            Assert.strictEquals(
              (yield* Effect.flip(storage.getUrl(id))).id,
              id,
            );
          }
          const files = yield* reader
            .table(Table._storage)
            .index("by_creation_time")
            .collect();
          Assert.equals(
            Array.map(files, (file) => file._id),
            [existingId],
          );
        }),
      );
    });

    for (const { limits, oversized, error } of [
      {
        limits: { filesWritten: 1 },
        oversized: 1,
        error: /Too many files stored/,
      },
      {
        limits: { fileWriteBytes: 4 },
        oversized: 2,
        error: /Too large total size of the files stored/,
      },
    ]) {
      yield* Test.test(
        `preserves write accounting after caught limit failures: ${inspect(limits)}`,
      )(function* () {
        const t = convexTest({
          schema: convexSchema,
          modules,
          transactionLimits: limits,
        });
        yield* run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const transaction = yield* TransactionMetadata;
            const id = yield* storage.store(new Blob([new Uint8Array(3)]));
            yield* storage.get(id);
            for (let i = 0; i < 2; i++) {
              const result = yield* Effect.exit(
                storage.store(new Blob([new Uint8Array(oversized)])),
              );
              Assert.ok(result._tag === "Failure");
              Assert.match(Cause.pretty(result.cause), error);
            }
            const beforeDelete = yield* transaction.metrics;
            Assert.strictEquals(beforeDelete.filesWritten.used, 1);
            Assert.strictEquals(beforeDelete.fileWriteBytes.used, 3);
            Assert.strictEquals(beforeDelete.filesRead.used, 0);
            Assert.strictEquals(beforeDelete.fileReadBytes.used, 0);
            yield* storage.delete(id);
            Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
            const afterDelete = yield* transaction.metrics;
            Assert.strictEquals(afterDelete.filesWritten.used, 0);
            Assert.strictEquals(afterDelete.fileWriteBytes.used, 0);
            yield* storage.store(new Blob([new Uint8Array(4)]));
            const after = yield* transaction.metrics;
            Assert.strictEquals(after.filesWritten.used, 1);
            Assert.strictEquals(after.fileWriteBytes.used, 4);
          }),
        );
        yield* run(
          t,
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            const files = yield* reader
              .table(Table._storage)
              .index("by_creation_time")
              .collect();
            Assert.strictEquals(files.length, 1);
            Assert.strictEquals(files[0]?.size, 4);
          }),
        );
      });
    }

    for (const { limits, error } of [
      { limits: { filesRead: 1 }, error: /Too many files read/ },
      {
        limits: { fileReadBytes: 4 },
        error: /Too large total size of the files read/,
      },
    ]) {
      yield* Test.test(
        `counts distinct reads and excludes caught failures: ${inspect(limits)}`,
      )(function* () {
        const t = convexTest({
          schema: convexSchema,
          modules,
          transactionLimits: limits,
        });
        const ids = yield* run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const first = yield* storage.store(new Blob([new Uint8Array(4)]));
            const second = yield* storage.store(new Blob([new Uint8Array(1)]));
            const missing = yield* storage.store(new Blob(["deleted"]));
            yield* storage.delete(missing);
            return { first, second, missing };
          }),
        );
        yield* run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const transaction = yield* TransactionMetadata;
            Assert.strictEquals(
              (yield* Effect.flip(storage.get(ids.missing))).id,
              ids.missing,
            );
            yield* storage.get(ids.first);
            yield* storage.get(ids.first);
            for (let i = 0; i < 2; i++) {
              const result = yield* Effect.exit(storage.get(ids.second));
              Assert.ok(result._tag === "Failure");
              Assert.match(Cause.pretty(result.cause), error);
            }
            const metrics = yield* transaction.metrics;
            Assert.strictEquals(metrics.filesRead.used, 1);
            Assert.strictEquals(metrics.fileReadBytes.used, 4);
            Assert.strictEquals(metrics.filesWritten.used, 0);
            Assert.strictEquals(metrics.fileWriteBytes.used, 0);
          }),
        );
      });
    }
  });

  yield* Test.suite("function logging")(function* () {
    const cases = [
      {
        name: "query",
        spec: FunctionSpec.publicQuery({
          name: "run",
          returns: () => Schema.Null,
        }),
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.query(makeFunctionReference<"query">("logging:run"), {}),
      },
      {
        name: "mutation",
        spec: FunctionSpec.publicMutation({
          name: "run",
          returns: () => Schema.Null,
        }),
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.mutation(makeFunctionReference<"mutation">("logging:run"), {}),
      },
      {
        name: "action",
        spec: FunctionSpec.publicAction({
          name: "run",
          returns: () => Schema.Null,
        }),
        register: RegisteredConvexFunction.make.bind(undefined, tableNames),
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.action(makeFunctionReference<"action">("logging:run"), {}),
      },
      {
        name: "Node action",
        spec: FunctionSpec.publicNodeAction({
          name: "run",
          returns: () => Schema.Null,
        }),
        register: RegisteredNodeFunction.make,
        invoke: (t: ReturnType<typeof convexTest>) =>
          t.action(makeFunctionReference<"action">("logging:run"), {}),
      },
    ];

    for (const { name, spec, register, invoke } of cases) {
      yield* Test.test(`installs the default logger for a registered ${name}`)(
        function* () {
          const console = {
            ...(yield* TestConsole.make),
            warn: Spy.make<Array<unknown>>(),
            log: Spy.make<Array<unknown>>(),
          };
          const item = FunctionRegistryItem.make({
            functionSpec: spec,
            groupMiddlewareAttachments: [],
            handler: () =>
              Effect.logWarning(name).pipe(
                Effect.as(null),
                Effect.provideService(Console.Console, console),
              ),
          });
          Assert.ok(item._tag === "Confect");
          const registered = register(item);
          const t = convexTest(convexSchema, {
            ...import.meta.glob("./fixtures/convex/_generated/*.js"),
            "./fixtures/convex/logging.ts": () =>
              Promise.resolve({ run: registered }),
          });
          const promiseResult5 = yield* Effect.promise(() => invoke(t));
          Assert.isNull(promiseResult5);
          const warnings = Spy.args(console.warn);
          Assert.strictEquals(warnings.length, 1);
          Assert.strictEquals(warnings[0].length, 1);
          assert.partialDeepStrictEqual(warnings[0][0], {
            level: "WARN",
            message: name,
          });
          Assert.strictEquals(Spy.calls(console.log).length, 0);
        },
      );
    }
  });

  yield* Test.suite({ label: "TransactionMetadata", layer: TestConfect.layer })(
    function* () {
      for (const authenticated of [false, true]) {
        yield* Test.test(
          `keeps snapshot timestamps fixed across writes with identity=${authenticated}`,
        )(function* () {
          const testConfect = yield* TestConfect.TestConfect;
          const c = authenticated
            ? testConfect.withIdentity({ subject: "snapshot-owner" })
            : testConfect;
          const before = yield* c.run(
            Effect.gen(function* () {
              const transaction = yield* TransactionMetadata;
              const writer = yield* DatabaseWriter;
              const timestamp = yield* transaction.snapshotTimestamp;
              Assert.strictEquals(typeof timestamp, "bigint");
              yield* writer.table(notesTable).insert({ text: "snapshot" });
              const repeated = yield* transaction.snapshotTimestamp;
              Assert.strictEquals(repeated, timestamp);
              return timestamp;
            }),
            Schema.BigInt,
          );
          const after = yield* c.run(
            Effect.gen(function* () {
              const transaction = yield* TransactionMetadata;
              return yield* transaction.snapshotTimestamp;
            }),
            Schema.BigInt,
          );
          Assert.isTrue(after > before);
        });
      }

      yield* Test.test("reads updated metrics after database operations")(
        function* () {
          const c = yield* TestConfect.TestConfect;
          yield* c.run(
            Effect.gen(function* () {
              const transaction = yield* TransactionMetadata;
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;
              const before = yield* transaction.metrics;

              const id = yield* writer
                .table(notesTable)
                .insert({ text: "metrics" });
              yield* reader.table(notesTable).get(id);
              const after = yield* transaction.metrics;

              Assert.greaterThan(
                after.documentsWritten.used,
                before.documentsWritten.used,
              );
              Assert.greaterThan(
                after.documentsRead.used,
                before.documentsRead.used,
              );
            }),
          );
        },
      );
    },
  );

  yield* Test.suite({ label: "Scheduler", layer: TestConfect.layer })(
    function* () {
      for (const method of ["runAfter", "runAt"] as const) {
        yield* Test.test(
          `${method} executes an already-due job using wall time rather than pinned transaction time`,
        )(
          Effect.gen(function* () {
            const now = 1_750_000_000_000;
            yield* mockTime(now);
            const c = yield* TestConfect.TestConfect;
            const job = yield* c.run(
              Effect.gen(function* () {
                const scheduler = yield* Scheduler;
                const reader = yield* DatabaseReader;
                const time = yield* Clock.currentTimeMillis;
                mock.timers.setTime(now + 1000);
                const id = yield* method === "runAfter"
                  ? scheduler.runAfter(
                      Duration.millis(500),
                      refs.public.groups.notes.insert,
                      { text: "already due" },
                    )
                  : scheduler.runAt(
                      DateTime.makeUnsafe(time + 500),
                      refs.public.groups.notes.insert,
                      { text: "already due" },
                    );
                const scheduled = yield* reader
                  .table(Table._scheduled_functions)
                  .get(id);
                Assert.strictEquals(time, now);
                const after = yield* Clock.currentTimeMillis;
                Assert.strictEquals(after, time);
                Assert.strictEquals(scheduled.scheduledTime, now + 500);
                Assert.strictEquals(scheduled.state.kind, "pending");
                return id;
              }),
              Id("_scheduled_functions"),
            );
            mock.timers.tick(0);
            yield* c.finishInProgressScheduledFunctions();
            const listedNotes = yield* c.query(refs.public.groups.notes.list);
            Assert.equals(
              Array.map(listedNotes, (note) => note.text),
              ["already due"],
            );
            yield* c.run(
              Effect.gen(function* () {
                const reader = yield* DatabaseReader;
                Assert.strictEquals(
                  (yield* reader.table(Table._scheduled_functions).get(job))
                    .state.kind,
                  "success",
                );
              }),
            );
          }).pipe(Effect.scoped),
        );
      }

      yield* Test.test("cancels a pending function without executing it")(
        Effect.gen(function* () {
          yield* mockTime();
          const delay = Duration.minutes(5);
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const scheduler = yield* Scheduler;
              const reader = yield* DatabaseReader;
              const id = yield* scheduler.runAfter(
                delay,
                refs.public.groups.notes.insert,
                { text: "This function must not run" },
              );

              yield* scheduler.cancel(id);

              const scheduled = yield* reader
                .table(Table._scheduled_functions)
                .get(id);
              Assert.strictEquals(scheduled.state.kind, "canceled");
            }),
          );

          yield* c.finishAllScheduledFunctions(() =>
            mock.timers.tick(Duration.toMillis(delay)),
          );

          const queryResult2 = yield* c.query(refs.public.groups.notes.list);
          Assert.equals(queryResult2, []);
        }).pipe(Effect.scoped),
      );
    },
  );

  yield* Test.suite("DatabaseReader table isolation")(function* () {
    const otherNotes = unnamedNotesTable("otherNotes");
    const schema = DatabaseSchema.make({
      ...DatabaseSchema.tables(confectSchema),
      otherNotes,
    });
    const layer = TestConfect_.layer<typeof schema>(
      [...tableNames, otherNotes.tableName],
      defineSchema({
        ...convexSchema.tables,
        otherNotes: Table.tableDefinition(otherNotes),
      }),
      import.meta.glob("./fixtures/convex/_generated/*.js"),
    );
    const Reader = DatabaseReader_.DatabaseReader<typeof schema>();
    const Writer = DatabaseWriter_.DatabaseWriter<typeof schema>();

    yield* Test.suite({ label: "table reads", layer })(function* () {
      const readTables = Effect.gen(function* () {
        const reader = yield* Reader;
        const noteReader = reader.table(notesTable);
        const ascending = yield* noteReader.index("by_creation_time").collect();
        const descending = yield* noteReader
          .index("by_creation_time", "desc")
          .collect();
        const indexed = yield* noteReader
          .index("by_text", (q) => q.eq("text", "hello match"))
          .collect();
        const searched = yield* noteReader
          .search("text", (q) => q.search("text", "hello").eq("tag", "keep"))
          .collect();
        const userDocs = yield* reader
          .table(usersTable)
          .index("by_creation_time")
          .collect();
        const eventDocs = yield* reader
          .table(eventsTable)
          .index("by_creation_time")
          .collect();
        const other = yield* reader
          .table(otherNotes)
          .index("by_creation_time")
          .collect();
        return {
          ascending: Array.map(ascending, (doc) => doc._id),
          descending: Array.map(descending, (doc) => doc._id),
          indexed: Array.map(indexed, (doc) => doc._id),
          searched: Array.map(searched, (doc) => doc._id),
          users: Array.map(userDocs, (doc) => doc.username),
          events: Array.map(eventDocs, (doc) => doc._id),
          otherNotes: Array.map(other, (doc) => doc.text),
          tags: yield* reader
            .table(tagsTable)
            .index("by_creation_time")
            .collect(),
        };
      });

      for (const outcome of ["commit", "rollback"] as const) {
        yield* Test.test(
          `isolates ordered, indexed and search reads across pending writes and ${outcome}`,
        )(function* () {
          const c = yield* TestConfect_.TestConfect<typeof schema>();
          const ids = yield* c.run(
            Effect.gen(function* () {
              const writer = yield* Writer;
              const kept = yield* writer
                .table(notesTable)
                .insert({ text: "hello match", tag: "keep" });
              const user = yield* writer
                .table(usersTable)
                .insert({ username: "hello match" });
              const other = yield* writer
                .table(otherNotes)
                .insert({ text: "hello match", tag: "keep" });
              const deleted = yield* writer
                .table(notesTable)
                .insert({ text: "hello match", tag: "keep" });
              const event = yield* writer
                .table(eventsTable)
                .insert({ kind: "a", a: "hello match" });
              const patched = yield* writer
                .table(notesTable)
                .insert({ text: "hello match", tag: "keep" });
              return { kept, deleted, patched, user, event, other };
            }),
            Schema.Struct({
              kept: Id("notes"),
              deleted: Id("notes"),
              patched: Id("notes"),
              user: Id("users"),
              event: Id("events"),
              other: GenericId.GenericId("otherNotes"),
            }),
          );
          const original = {
            ascending: [ids.kept, ids.deleted, ids.patched],
            descending: [ids.patched, ids.deleted, ids.kept],
            indexed: [ids.kept, ids.deleted, ids.patched],
            searched: [ids.kept, ids.deleted, ids.patched],
            users: ["hello match"],
            events: [ids.event],
            otherNotes: ["hello match"],
            tags: [],
          };
          yield* c.run(
            Effect.gen(function* () {
              const actual = yield* readTables;
              Assert.equals(actual, original);
            }),
          );
          const changed = (inserted: Id<"notes">) => ({
            ascending: [ids.kept, ids.patched, inserted],
            descending: [inserted, ids.patched, ids.kept],
            indexed: [ids.kept, inserted],
            searched: [ids.kept, inserted],
            users: ["replacement"],
            events: [],
            otherNotes: ["hello match"],
            tags: [],
          });
          const result = yield* Effect.exit(
            c.run(
              Effect.gen(function* () {
                const writer = yield* Writer;
                const noteWriter = writer.table(notesTable);
                const inserted = yield* noteWriter.insert({
                  text: "unmatched",
                });
                const temporary = yield* noteWriter.insert({
                  text: "hello match",
                  tag: "keep",
                });
                yield* writer
                  .table(otherNotes)
                  .patch(ids.other, { text: "hello foreign" });
                yield* writer
                  .table(otherNotes)
                  .insert({ text: "hello match", tag: "keep" });
                yield* writer
                  .table(usersTable)
                  .patch(ids.user, { username: "pending" });
                const pending = yield* readTables;
                Assert.equals(pending.ascending, [
                  ...original.ascending,
                  inserted,
                  temporary,
                ]);
                Assert.equals(pending.descending, [
                  temporary,
                  inserted,
                  ...original.descending,
                ]);
                Assert.equals(pending.indexed, [
                  ...original.indexed,
                  temporary,
                ]);
                Assert.equals(pending.searched, [
                  ...original.searched,
                  temporary,
                ]);
                Assert.equals(pending.users, ["pending"]);
                Assert.equals(pending.events, [ids.event]);
                Assert.equals(pending.otherNotes, [
                  "hello foreign",
                  "hello match",
                ]);
                Assert.equals(pending.tags, []);
                yield* noteWriter.delete(temporary);
                yield* noteWriter.delete(ids.deleted);
                yield* noteWriter.patch(ids.patched, {
                  text: "goodbye",
                  tag: "skip",
                });
                yield* noteWriter.patch(inserted, {
                  text: "hello match",
                  tag: "keep",
                });
                yield* writer.table(usersTable).delete(ids.user);
                yield* writer
                  .table(usersTable)
                  .insert({ username: "replacement" });
                yield* writer.table(eventsTable).delete(ids.event);
                yield* writer.table(otherNotes).delete(ids.other);
                const pendingChanges = yield* readTables;
                Assert.equals(pendingChanges, changed(inserted));
                if (outcome === "rollback") {
                  return yield* Effect.die("table-read rollback");
                }
                return inserted;
              }),
              Id("notes"),
            ),
          );
          if (outcome === "rollback") {
            Assert.ok(result._tag === "Failure");
            Assert.includes(Cause.pretty(result.cause), "table-read rollback");
          } else {
            Assert.ok(result._tag === "Success");
          }
          yield* c.run(
            Effect.gen(function* () {
              const after = yield* readTables;
              Assert.equals(
                after,
                result._tag === "Success" ? changed(result.value) : original,
              );
            }),
          );
        });
      }
    });
  });

  yield* Test.suite({ label: "DatabaseReader", layer: TestConfect.layer })(
    function* () {
      yield* Test.test(
        "uses the canonical Doc decoder across database read paths",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const ctx = yield* MutationCtx;
            const id = yield* Effect.promise(() =>
              ctx.db.insert("notes", { text: "hello" }),
            );
            let evaluations = 0;
            const table = Table.make(() => {
              evaluations++;
              return Schema.Struct({ text: Schema.String });
            })
              .index("by_text", ["text"])
              .searchIndex("text", { searchField: "text" })("notes");
            const reader = DatabaseReader_.make(ctx.db).table(table);
            const writer = DatabaseWriter_.make(ctx.db).table(table);
            const get = reader.get(id);
            const getByIndex = reader.get("by_text", "hello");
            const first = reader.index("by_text").first();
            const take = reader.index("by_text").take(1);
            const collect = reader.index("by_text").collect();
            const orderedStream = reader.index("by_text").stream();
            const paginate = reader
              .index("by_text")
              .paginate({ numItems: 1, cursor: null });
            const search = reader.search("text", (q) =>
              q.search("text", "hello"),
            );
            const stream = reader.stream("by_text");

            Assert.strictEquals(evaluations, 0);

            const encoded = yield* Effect.promise(() => ctx.db.get(id));
            Assert.notNull(encoded);
            const doc = table.Doc;
            const interpreted = SchemaParser.decodeUnknownEffect(doc);
            yield* interpreted(encoded);
            let calls = 0;
            SchemaCompiler.set(doc.ast, {
              decodeEffect: (input, options) => {
                calls++;
                return interpreted(input, options);
              },
            });

            const getResult = yield* get;
            Assert.equals(getResult, encoded);
            const getByIndexResult = yield* getByIndex;
            Assert.equals(getByIndexResult, encoded);
            const firstResult = yield* first;
            Assert.equals(firstResult, Option.some(encoded));
            const takeResult = yield* take;
            Assert.equals(takeResult, [encoded]);
            const collectResult = yield* collect;
            Assert.equals(collectResult, [encoded]);
            const runCollectResult = yield* Stream.runCollect(orderedStream);
            Assert.equals(runCollectResult, [encoded]);
            Assert.equals((yield* paginate).page, [encoded]);
            const collectResult2 = yield* search.collect();
            Assert.equals(collectResult2, [encoded]);
            const runCollectResult2 = yield* Stream.runCollect(stream);
            Assert.equals(runCollectResult2, [encoded]);
            Assert.equals(
              (yield* QueryStream.paginate(stream, {
                numItems: 1,
                cursor: null,
              })).page,
              [encoded],
            );
            Assert.strictEquals(calls, 10);

            yield* writer.patch(id, { text: "patched" });
            Assert.strictEquals(calls, 11);
            Assert.strictEquals(evaluations, 1);
            Assert.strictEquals(table.Doc, doc);
            Assert.strictEquals(encoded.text, "hello");
            Assert.strictEquals(
              (yield* Effect.promise(() => ctx.db.get(id)))?.text,
              "patched",
            );
          }),
        );
      });

      yield* Test.test("get")(function* () {
        const c = yield* TestConfect.TestConfect;

        const text = "Hello, world!";

        const noteId = yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;

            return yield* writer.table(notesTable).insert({
              text,
            });
          }),
          Id("notes"),
        );

        const retrievedText = yield* c
          .query(refs.public.databaseReader.getNote, { noteId })
          .pipe(Effect.map((note) => note.text));

        Assert.equals(retrievedText, text);
      });

      yield* Test.test("collect")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;

            yield* Effect.forEach(
              Array.range(1, 10),
              (i) =>
                writer.table(notesTable).insert({
                  text: `${i}`,
                }),
              { concurrency: 1 },
            );
          }),
        );

        const listedNotes = yield* c.query(
          refs.public.databaseReader.listNotes,
        );

        Assert.equals(listedNotes.length, 10);
        Assert.equals(listedNotes[0]?.text, "10");
        Assert.equals(listedNotes[9]?.text, "1");
      });

      yield* Test.test("take uses Convex count validation")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            const take = (n: number) =>
              reader.table(notesTable).index("by_text").take(n);

            const takeResult2 = yield* take(0);
            Assert.equals(takeResult2, []);

            for (const n of [
              2.5,
              -1,
              Number.NaN,
              Number.POSITIVE_INFINITY,
              Number.NEGATIVE_INFINITY,
            ]) {
              const error = yield* take(n).pipe(
                Effect.catchDefect(Effect.succeed),
              );
              Assert.instanceOf(error, TypeError);
              Assert.strictEquals(
                error.message,
                "Arg 1 `n` to `take` must be a non-negative integer",
              );
            }
          }).pipe(Effect.orDie),
        );
      });
    },
  );

  yield* Test.suite({ label: "DatabaseWriter", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("patch unsets optional fields set to undefined")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          const noteId = yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;

              const id = yield* writer
                .table(notesTable)
                .insert({ text: "original", tag: "draft" });

              yield* writer
                .table(notesTable)
                .patch(id, { text: "patched", tag: undefined });

              return id;
            }),
            Id("notes"),
          );

          const note = yield* c.query(refs.public.databaseReader.getNote, {
            noteId,
          });

          Assert.equals(note.text, "patched");
          Assert.isFalse(Record.has<string, unknown>(note, "tag"));
        },
      );

      yield* Test.test(
        "insert fails with a DocumentEncodeError that catchTag handles",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            const error = yield* writer
              .table(notesTable)
              .insert({ text: tooLongText })
              .pipe(Effect.catchTag("DocumentEncodeError", Effect.succeed));

            Assert.ok(Document.DocumentEncodeError.is(error));
            Assert.strictEquals(error.tableName, "notes");
            Assert.notHasProperty(error, "id");
            Assert.strictEquals(error.parseError, tooLongDiagnostic);
            Assert.strictEquals(
              error.message,
              `Document in table 'notes' could not be encoded:\n\n${tooLongDiagnostic}`,
            );
            const stored = yield* reader
              .table(notesTable)
              .index("by_creation_time")
              .collect();
            Assert.equals(stored, []);
          }).pipe(Effect.orDie),
        );
      });

      for (const operation of ["patch", "replace"] as const) {
        yield* Test.test(
          `${operation} reports the document ID when encoding fails`,
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const notes = (yield* DatabaseWriter).table(notesTable);
              const reader = yield* DatabaseReader;

              const id = yield* notes.insert({ text: "original" });

              const error = yield* notes[operation](id, {
                text: tooLongText,
              }).pipe(Effect.flip);

              Assert.ok(Document.DocumentEncodeError.is(error));
              Assert.strictEquals(error.tableName, "notes");
              Assert.strictEquals(error.id, id);
              Assert.strictEquals(error.parseError, tooLongDiagnostic);
              Assert.strictEquals(
                error.message,
                `Document with ID '${id}' in table 'notes' could not be encoded:\n\n${tooLongDiagnostic}`,
              );
              const stored = yield* reader.table(notesTable).get(id);
              Assert.strictEquals(stored.text, "original");
            }).pipe(Effect.orDie),
          );
        });
      }

      yield* Test.fn(
        "patch accepts undefined according to field types and compiler optionality",
      )(() => {
        type Patch = Parameters<ReturnType<typeof patchNote>>[1];

        expectTypeOf<{ tag: undefined }>().toExtend<Patch>();
        expectTypeOf<{ author: undefined }>().toExtend<Patch>();
        expectTypeOf<
          { text: undefined } extends Patch ? true : false
        >().toEqualTypeOf<CompilerOptions.AllowsExplicitUndefined>();
        expectTypeOf<{ text: string }>().toExtend<Patch>();
      });
    },
  );

  yield* Test.suite({ label: "MutationRunner", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("insertNoteViaRunner")(function* () {
        const c = yield* TestConfect.TestConfect;

        const text = "via runner";

        const noteId = yield* c.action(
          refs.public.groups.runners.insertNoteViaRunner,
          { text },
        );

        const note = yield* c.query(refs.public.databaseReader.getNote, {
          noteId,
        });
        expectTypeOf(note).toEqualTypeOf<(typeof notesTable.Doc)["Type"]>();
        Assert.equals(note.text, text);
      });
    },
  );

  yield* Test.suite({ label: "ActionRunner", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("getNumberViaRunner")(function* () {
        const c = yield* TestConfect.TestConfect;

        const result = yield* c.action(
          refs.public.groups.runners.getNumberViaRunner,
        );

        expectTypeOf(result).toEqualTypeOf<number>();
        Assert.equals(typeof result, "number");
      });
    },
  );

  yield* Test.suite({ label: "QueryRunner", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("countNotesViaRunner")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.mutation(refs.public.groups.notes.insert, { text: "one" });
        yield* c.mutation(refs.public.groups.notes.insert, { text: "two" });

        const count = yield* c.action(
          refs.public.groups.runners.countNotesViaRunner,
        );

        expectTypeOf(count).toEqualTypeOf<number>();
        Assert.equals(count, 2);
      });
    },
  );

  yield* Test.suite({ label: "paginate", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("paginate without filter")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;

            yield* Effect.forEach(
              Array.range(1, 5),
              (i) => writer.table(notesTable).insert({ text: `note ${i}` }),
              { concurrency: 1 },
            );
          }),
        );

        const result = yield* c.query(
          refs.public.databaseReader.paginateNotes,
          {
            paginationOpts: { cursor: null, numItems: 3 },
          },
        );

        Assert.equals(result.page.length, 3);
        Assert.equals(result.isDone, false);

        const result2 = yield* c.query(
          refs.public.databaseReader.paginateNotes,
          {
            paginationOpts: { cursor: result.continueCursor, numItems: 3 },
          },
        );

        Assert.equals(result2.page.length, 2);
        Assert.equals(result2.isDone, true);
      });

      yield* Test.test("accepts the protocol fields Convex's client sends")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;

              yield* Effect.forEach(
                Array.range(1, 3),
                (i) => writer.table(notesTable).insert({ text: `note ${i}` }),
                { concurrency: 1 },
              );
            }),
          );

          // `usePaginatedQuery` from `convex/react` always includes `id`; the
          // composed args schema must accept it (and the other optional protocol
          // fields) for real requests to pass validation.
          const result = yield* c.query(
            refs.public.databaseReader.paginateNotes,
            {
              paginationOpts: { cursor: null, numItems: 10, id: 1 },
            },
          );

          Assert.equals(result.page.length, 3);
          Assert.equals(result.isDone, true);
        },
      );

      yield* Test.test("paginate with filter")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;

            yield* writer
              .table(notesTable)
              .insert({ text: "a", tag: "important" });
            yield* writer
              .table(notesTable)
              .insert({ text: "b", tag: "trivial" });
            yield* writer
              .table(notesTable)
              .insert({ text: "c", tag: "important" });
            yield* writer
              .table(notesTable)
              .insert({ text: "d", tag: "trivial" });
            yield* writer
              .table(notesTable)
              .insert({ text: "e", tag: "important" });
          }),
        );

        const result = yield* c.query(
          refs.public.databaseReader.paginateNotesWithFilter,
          { paginationOpts: { cursor: null, numItems: 10 }, tag: "important" },
        );

        Assert.equals(result.page.length, 3);
        Assert.equals(result.isDone, true);

        const texts = new Set(Array.map(result.page, (n) => n.text));
        Assert.equals(texts.has("a"), true);
        Assert.equals(texts.has("c"), true);
        Assert.equals(texts.has("e"), true);
      });

      yield* Test.test("paginate with filter returns empty when no matches")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;

              yield* writer
                .table(notesTable)
                .insert({ text: "a", tag: "trivial" });
              yield* writer
                .table(notesTable)
                .insert({ text: "b", tag: "trivial" });
            }),
          );

          const result = yield* c.query(
            refs.public.databaseReader.paginateNotesWithFilter,
            {
              paginationOpts: { cursor: null, numItems: 10 },
              tag: "important",
            },
          );

          Assert.equals(result.page.length, 0);
          Assert.equals(result.isDone, true);
        },
      );

      yield* Test.test("paginate with filter paginates correctly")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;

              yield* Effect.forEach(
                Array.range(1, 10),
                (i) =>
                  writer.table(notesTable).insert({
                    text: `note ${i}`,
                    tag: i % 2 === 0 ? "even" : "odd",
                  }),
                { concurrency: 1 },
              );
            }),
          );

          const page1 = yield* c.query(
            refs.public.databaseReader.paginateNotesWithFilter,
            { paginationOpts: { cursor: null, numItems: 2 }, tag: "even" },
          );

          Assert.equals(page1.page.length, 2);

          for (const note of page1.page) {
            Assert.equals(note.tag, "even");
          }
        },
      );

      yield* Test.test("surfaces the declared typed error")(function* () {
        const c = yield* TestConfect.TestConfect;

        const failure = yield* c
          .query(refs.public.databaseReader.paginateNotesOrFail, {
            paginationOpts: { cursor: null, numItems: 3 },
            shouldFail: true,
          })
          .pipe(Effect.result, Effect.map(expectFailure));

        const matchesSchema = Schema.is(PaginationDenied)(failure);
        Assert.ok(matchesSchema);
        Assert.equals(failure.reason, "denied");

        const result = yield* c.query(
          refs.public.databaseReader.paginateNotesOrFail,
          {
            paginationOpts: { cursor: null, numItems: 3 },
            shouldFail: false,
          },
        );

        Assert.equals(result.page.length, 0);
        Assert.equals(result.isDone, true);
      });
    },
  );

  yield* Test.suite({ label: "typed errors", layer: TestConfect.layer })(
    function* () {
      yield* Test.suite("server-side encoding")(function* () {
        yield* Test.test(
          "query handler typed error surfaces as the typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* Effect.result(
            c.query(refs.public.groups.typedErrors.getNoteOrFail, {
              noteId: missingId,
            }),
          );

          const error = expectFailure(result);
          const matchesSchema2 = Schema.is(NotFound)(error);
          Assert.ok(matchesSchema2);
          Assert.strictEquals(error.id, missingId);
        });

        yield* Test.test(
          "mutation handler typed error (NotFound) surfaces as the typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.deleteNoteOrFail, {
              noteId: missingId,
              asAdmin: true,
            }),
          );

          const error = expectFailure(result);
          const matchesSchema3 = Schema.is(NotFound)(error);
          Assert.ok(matchesSchema3);
          Assert.strictEquals(error.id, missingId);
        });

        yield* Test.test(
          "mutation handler typed error (Forbidden) surfaces as the typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.deleteNoteOrFail, {
              noteId: missingId,
              asAdmin: false,
            }),
          );

          const error = expectFailure(result);
          const matchesSchema4 = Schema.is(Forbidden)(error);
          Assert.ok(matchesSchema4);
          Assert.strictEquals(error.reason, "admin required");
        });

        yield* Test.test(
          "action handler typed error surfaces as the typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.action(refs.public.groups.typedErrors.failingAction, {
              kind: "forbidden",
            }),
          );

          const error = expectFailure(result);
          const matchesSchema5 = Schema.is(Forbidden)(error);
          Assert.ok(matchesSchema5);
          Assert.strictEquals(error.reason, "no access");
        });
      });

      yield* Test.suite("runner decoding")(function* () {
        yield* Test.test(
          "QueryRunner decodes nested typed error to tagged result",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* c.query(
            refs.public.groups.typedErrors.tryGetNote,
            { noteId: missingId },
          );

          assert.deepStrictEqual(result, { _tag: "NotFound", id: missingId });
        });

        yield* Test.test("QueryRunner Ok path: returns the decoded note text")(
          function* () {
            const c = yield* TestConfect.TestConfect;

            const noteId = yield* c.run(
              Effect.gen(function* () {
                const writer = yield* DatabaseWriter;
                return yield* writer
                  .table(notesTable)
                  .insert({ text: "hello" });
              }),
              Id("notes"),
            );

            const result = yield* c.query(
              refs.public.groups.typedErrors.tryGetNote,
              { noteId },
            );

            assert.deepStrictEqual(result, { _tag: "Ok", text: "hello" });
          },
        );

        yield* Test.test("MutationRunner decodes NotFound to tagged result")(
          function* () {
            const c = yield* TestConfect.TestConfect;
            const missingId = yield* insertAndDeleteNote;

            const result = yield* c.action(
              refs.public.groups.typedErrors.tryDeleteNote,
              { noteId: missingId, asAdmin: true },
            );

            assert.deepStrictEqual(result, { _tag: "NotFound", id: missingId });
          },
        );

        yield* Test.test("MutationRunner decodes Forbidden to tagged result")(
          function* () {
            const c = yield* TestConfect.TestConfect;
            const missingId = yield* insertAndDeleteNote;

            const result = yield* c.action(
              refs.public.groups.typedErrors.tryDeleteNote,
              { noteId: missingId, asAdmin: false },
            );

            assert.deepStrictEqual(result, {
              _tag: "Forbidden",
              reason: "admin required",
            });
          },
        );

        yield* Test.test("MutationRunner Ok path: deletes the existing note")(
          function* () {
            const c = yield* TestConfect.TestConfect;

            const noteId = yield* c.run(
              Effect.gen(function* () {
                const writer = yield* DatabaseWriter;
                return yield* writer
                  .table(notesTable)
                  .insert({ text: "to delete" });
              }),
              Id("notes"),
            );

            const result = yield* c.action(
              refs.public.groups.typedErrors.tryDeleteNote,
              { noteId, asAdmin: true },
            );

            assert.deepStrictEqual(result, { _tag: "Ok" });

            const remaining = yield* c.query(
              refs.public.databaseReader.listNotes,
            );
            Assert.equals(remaining.length, 0);
          },
        );

        yield* Test.test("ActionRunner decodes NotFound to tagged result")(
          function* () {
            const c = yield* TestConfect.TestConfect;

            const result = yield* c.action(
              refs.public.groups.typedErrors.tryFailingAction,
              { kind: "notFound" },
            );

            assert.deepStrictEqual(result, { _tag: "NotFound", id: "missing" });
          },
        );

        yield* Test.test("ActionRunner decodes Forbidden to tagged result")(
          function* () {
            const c = yield* TestConfect.TestConfect;

            const result = yield* c.action(
              refs.public.groups.typedErrors.tryFailingAction,
              { kind: "forbidden" },
            );

            assert.deepStrictEqual(result, {
              _tag: "Forbidden",
              reason: "no access",
            });
          },
        );
      });

      yield* Test.suite("round-trip identity")(function* () {
        yield* Test.test(
          "decoded error data round-trips into the original TaggedError class",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const queryResult = yield* Effect.result(
            c.query(refs.public.groups.typedErrors.getNoteOrFail, {
              noteId: missingId,
            }),
          );
          const notFound = expectFailure(queryResult);
          const matchesSchema6 = Schema.is(NotFound)(notFound);
          Assert.ok(matchesSchema6);
          Assert.strictEquals(notFound.id, missingId);

          const mutationResult = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.deleteNoteOrFail, {
              noteId: missingId,
              asAdmin: false,
            }),
          );
          const forbidden = expectFailure(mutationResult);
          const matchesSchema7 = Schema.is(Forbidden)(forbidden);
          Assert.ok(matchesSchema7);
          Assert.strictEquals(forbidden.reason, "admin required");
        });
      });

      yield* Test.suite("mutation rollback")(function* () {
        yield* Test.test(
          "throwing typed error from a mutation rolls back inserted rows",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.insertThenFail, {
              text: "should not persist",
            }),
          );

          const error = expectFailure(result);
          const matchesSchema8 = Schema.is(NotFound)(error);
          Assert.ok(matchesSchema8);
          Assert.strictEquals(error.id, "rolled-back");

          const listedNotes = yield* c.query(
            refs.public.databaseReader.listNotes,
          );
          Assert.equals(listedNotes.length, 0);
        });
      });

      yield* Test.suite("internal visibility")(function* () {
        yield* Test.test(
          "QueryRunner decodes a typed error from an internal query into the typed E channel",
        )(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* c.action(
            refs.public.groups.typedErrors.tryInternalGetNote,
            { noteId: missingId },
          );

          assert.deepStrictEqual(result, { _tag: "NotFound", id: missingId });
        });
      });

      yield* Test.suite("node action")(function* () {
        yield* Test.test(
          "typed error from a publicNodeAction surfaces as the typed error",
        )(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.action(refs.public.typedErrorsNode.failingNodeAction, {
              id: "abc",
            }),
          );

          const error = expectFailure(result);
          const matchesSchema9 = Schema.is(NodeNotFound)(error);
          Assert.ok(matchesSchema9);
          Assert.strictEquals(error.id, "abc");
        });
      });
    },
  );
});
