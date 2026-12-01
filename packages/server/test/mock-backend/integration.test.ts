import * as RecordEffect from "effect/Record";
import * as Context from "effect/Context";
import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { assertEquals } from "@effect/vitest/utils";
import {
  Component,
  FunctionSpec,
  GenericId,
  GroupSpec,
  IdScope,
  Ref,
  Spec,
} from "@confect/core";
import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import type * as Handler from "@confect/server/Handler";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import { RegisteredNodeFunction } from "@confect/server/node";
import { convexTest } from "convex-test";
import type { TestConvex } from "convex-test";
import {
  componentsGeneric,
  defineSchema,
  makeFunctionReference,
} from "convex/server";
import type { AnyComponents, SignJwtOptions } from "convex/server";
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
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaCompiler from "effect/schema/SchemaCompiler";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import { vi } from "vitest";
import * as DatabaseReader_ from "@confect/server/DatabaseReader";
import * as ActionRunner_ from "@confect/server/ActionRunner";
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

it.layer(TestConfect.layer, { buildPerTest: true })(
  "TestConfect JWT signing",
  (test) => {
    test.effect.each([false, true])(
      "signs through run and shares deployment JWKS with identity=%s",
      (authenticated) =>
        Effect.gen(function* () {
          vi.stubEnv("CONVEX_CLOUD_URL", "https://jwt-tests.convex.cloud");
          const testConfect = yield* TestConfect.TestConfect;
          const identified = testConfect.withIdentity({ subject: "jwt-owner" });
          const c = authenticated ? identified : testConfect;
          const baseJwks = yield* testConfect.jwks();
          expectTypeOf(baseJwks).toEqualTypeOf<TestConfect_.DeploymentJwks>();
          expect(baseJwks.keys.length).toBe(1);
          expect(Array.every(baseJwks.keys, (key) => !("d" in key))).toBe(true);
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
              const identity = yield* Effect.result(
                identityAuth.getUserIdentity,
              );
              if (authenticated) {
                assert(identity._tag === "Success");
                expect(identity.success.subject).toBe("jwt-owner");
              } else {
                assert(identity._tag === "Failure");
                expect(identity.failure._tag).toBe("NoUserIdentityFoundError");
              }
              return yield* auth.signJwt(options);
            }),
            Schema.String,
          );
          const identityJwks = yield* identified.jwks();
          const repeatedJwks = yield* testConfect.jwks();
          expect(identityJwks).toStrictEqual(baseJwks);
          expect(repeatedJwks).toStrictEqual(baseJwks);
          for (const jwks of [baseJwks, identityJwks]) {
            const { payload, protectedHeader } = yield* Effect.promise(() =>
              jwtVerify(token, createLocalJWKSet(jwks), {
                issuer: "https://jwt-tests.convex.cloud",
                audience: "confect-integration",
                algorithms: ["ES256"],
              }),
            );
            expect(protectedHeader.alg).toBe("ES256");
            expect(protectedHeader.typ).toBe("JWT");
            expect(payload.aud).toEqual(options.claims.aud);
            expect(payload.sub).toBe("token-subject");
            expect(payload.jti).toBe("caller-token-id");
            expect(payload.permissions).toEqual(["read", "write"]);
            expect(payload.metadata).toEqual({
              enabled: true,
              count: 2,
              optional: null,
            });
            assert(typeof payload.iat === "number");
            assert(typeof payload.exp === "number");
            expect(payload.exp - payload.iat).toBe(60);
            const expiredAt = DateTime.makeUnsafe(
              (payload.exp + 1) * 1000,
            ).pipe(DateTime.toDateUtc);
            yield* Effect.promise(() =>
              expect(
                jwtVerify(token, createLocalJWKSet(jwks), {
                  audience: "wrong-service",
                }),
              ).rejects.toBeInstanceOf(errors.JWTClaimValidationFailed),
            );
            yield* Effect.promise(() =>
              expect(
                jwtVerify(token, createLocalJWKSet(jwks), {
                  audience: "confect-integration",
                  currentDate: expiredAt,
                }),
              ).rejects.toBeInstanceOf(errors.JWTExpired),
            );
          }
        }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs()))),
    );

    test.effect("rejects tokens from another TestConfect instance", () =>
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
          expect(
            jwtVerify(token, createLocalJWKSet(otherJwks), {
              audience: "confect-integration",
            }),
          ).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey),
        );
      }).pipe(Effect.scoped),
    );

    test.effect.each([1, 3600.9])(
      "accepts lifetime %s and truncates fractional seconds",
      (expiresInSeconds) =>
        Effect.gen(function* () {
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
          assert(typeof payload.iat === "number");
          assert(typeof payload.exp === "number");
          expect(payload.exp - payload.iat).toBe(Math.floor(expiresInSeconds));
        }),
    );

    test.effect.each(["iss", "iat", "exp", "nbf", "CvxRole", "CoNvEx_role"])(
      "keeps reserved claim %s failures as defects",
      (claim) =>
        Effect.gen(function* () {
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
              assert(result._tag === "Failure");
              expect(Cause.hasDies(result.cause)).toBe(true);
              expect(Cause.pretty(result.cause)).toContain(`'${claim}'`);
              expect(Cause.pretty(result.cause)).toContain("can't be provided");
            }),
          );
        }),
    );

    test.effect.each([-1, 0, 0.5, 3601])(
      "keeps invalid lifetime %s failures as defects",
      (expiresInSeconds) =>
        Effect.gen(function* () {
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
              assert(result._tag === "Failure");
              expect(Cause.hasDies(result.cause)).toBe(true);
              expect(Cause.pretty(result.cause)).toContain("expiresIn");
            }),
          );
        }),
    );
  },
);

describe("mock search compatibility", () => {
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
  it.layer(layer, { buildPerTest: true })("non-string fields", (test) => {
    test.effect.each([undefined, null, 123])(
      "skips non-string search field %j through Confect readers",
      (value) =>
        Effect.gen(function* () {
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
                .search("text", (q) => q.search("text", String(value)))
                .collect();
              expect(Array.map(results, (doc) => doc.text)).toEqual([
                "123 null undefined",
              ]);
            }),
          );
        }),
    );
  });
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "mock query compatibility",
  (test) => {
    test.effect("pins the Effect clock inside TestConfect.run", () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ now: 1_750_000_000_000 });
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const before = yield* Clock.currentTimeMillis;
            vi.setSystemTime(1_750_000_001_000);
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;
            const id = yield* writer
              .table(notesTable)
              .insert({ text: "pinned" });
            const doc = yield* reader.table(notesTable).get(id);
            const after = yield* Clock.currentTimeMillis;
            expect(before).toBe(1_750_000_000_000);
            expect(after).toBe(before);
            expect(doc._creationTime).toBeGreaterThanOrEqual(before);
          }),
        );
      }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
    );

    test.effect(
      "enforces search candidate limits without blocking early reads",
      () =>
        Effect.gen(function* () {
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
              expect(taken).toHaveLength(2);
              const page = yield* search().paginate({
                numItems: 2,
                cursor: null,
              });
              expect(page.page).toHaveLength(2);
              const collected = yield* Effect.exit(search().collect());
              assert(collected._tag === "Failure");
              expect(Cause.pretty(collected.cause)).toContain(
                "Search query scanned too many documents",
              );
              const filtered = yield* Effect.exit(
                search().paginate({ numItems: 1, cursor: null }, (q) =>
                  q.eq(q.field("tag"), "keep"),
                ),
              );
              assert(filtered._tag === "Failure");
              expect(Cause.pretty(filtered.cause)).toContain(
                "Search query scanned too many documents",
              );
            }),
          );
        }),
    );

    test.effect(
      "allows multiple native pagination pages in TestConfect.run",
      () =>
        Effect.gen(function* () {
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
              expect(Array.map(first.page, (doc) => doc.text)).toEqual([
                "first",
              ]);
              expect(Array.map(second.page, (doc) => doc.text)).toEqual([
                "second",
              ]);
            }),
          );
        }),
    );
  },
);

describe("mock transaction clocks", () => {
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
          snapshot: yield* metadata.getSnapshotTs(),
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
        expect(time).toBe(clock.time);
        return { ...clock, creationTime: doc._creationTime };
      }),
  });
  assert(read._tag === "Confect");
  assert(insert._tag === "Confect");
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

  it.layer(layer, { buildPerTest: true })("Confect runners", (test) => {
    test.effect.each([1000, -1000])(
      "inherits the parent clock through nested queries and mutations with wall delta %i",
      (delta) =>
        Effect.gen(function* () {
          vi.useFakeTimers({ now });
          const c = yield* TestConfect.TestConfect;
          yield* c.run(Effect.void);
          yield* c.run(Effect.void);
          yield* c.run(
            Effect.gen(function* () {
              const queries = yield* QueryRunner;
              const mutations = yield* MutationRunner;
              const metadata = yield* TransactionMetadata;
              const time = yield* Clock.currentTimeMillis;
              const snapshot = yield* metadata.getSnapshotTs();
              expect(time).toBe(now + 1);
              expect(BigInt(time) * 1_000_000n).toBeGreaterThanOrEqual(
                snapshot,
              );
              vi.setSystemTime(now + delta);
              const nestedQuery = yield* queries.runQuery(readRef);
              expect(nestedQuery).toEqual({
                time,
                snapshot,
              });
              const nestedMutation = yield* mutations.runMutation(insertRef);
              expect(nestedMutation).toEqual({
                time,
                snapshot,
                creationTime: time,
              });
              const after = yield* Clock.currentTimeMillis;
              expect(after).toBe(time);
            }),
          );
        }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
    );

    test.effect(
      "bounds top-level handler clocks across frozen and moving wall time",
      () =>
        Effect.gen(function* () {
          vi.useFakeTimers({ now });
          const c = yield* TestConfect.TestConfect;
          let previous = now;
          for (const delta of [0, 0, -1000, 1000]) {
            vi.setSystemTime(now + delta);
            const query = yield* c.query(readRef);
            expect(query.time).toBeGreaterThanOrEqual(previous);
            expect(query.time).toBeGreaterThanOrEqual(now + delta);
            expect(BigInt(query.time) * 1_000_000n).toBeGreaterThanOrEqual(
              query.snapshot,
            );
            const mutation = yield* c.mutation(insertRef);
            expect(mutation.time).toBeGreaterThanOrEqual(query.time);
            expect(BigInt(mutation.time) * 1_000_000n).toBeGreaterThanOrEqual(
              mutation.snapshot,
            );
            expect(mutation.creationTime).toBeGreaterThanOrEqual(mutation.time);
            previous = mutation.time;
          }
        }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
    );
  });
});

describe("Generated function registration", () => {
  it.effect("retains the single-pagination budget in registered queries", () =>
    Effect.gen(function* () {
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
      assert(item._tag === "Confect");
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
      assert(result._tag === "Failure");
      expect(Cause.pretty(result.cause)).toContain("single paginated query");
    }),
  );

  it.effect("defers validators across generated handler forwarding", () =>
    Effect.gen(function* () {
      const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
      const compileReturns = vi.spyOn(
        SchemaToValidator,
        "compileReturnsSchema",
      );
      try {
        yield* Effect.promise(() => import("./fixtures/convex/groups/notes"));
        expect(compileArgs).not.toHaveBeenCalled();
        expect(compileReturns).not.toHaveBeenCalled();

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
        expect(promiseResult).toEqual([]);
        expect(compileArgs).toHaveBeenCalledOnce();
        expect(compileReturns).toHaveBeenCalledOnce();

        const promiseResult2 = yield* Effect.promise(() =>
          backend.query(list, {}),
        );
        expect(promiseResult2).toEqual([]);
        expect(compileArgs).toHaveBeenCalledOnce();
        expect(compileReturns).toHaveBeenCalledOnce();
      } finally {
        compileArgs.mockRestore();
        compileReturns.mockRestore();
      }
    }),
  );
});

describe("DocumentIds", () => {
  it.layer(TestConfect.layer, { buildPerTest: true })(
    "TestConfect.run",
    (test) => {
      test.effect.each([false, true])(
        "identifies application IDs from the model's table names with identity=%s",
        (authenticated) =>
          Effect.gen(function* () {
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
                expect(identified).toEqual(Option.some({ table: "notes", id }));
              }),
            );
          }),
      );
    },
  );

  type UsersOnly = DatabaseSchema.DatabaseSchema<{ users: typeof usersTable }>;
  const usersOnly = TestConfect_.layer<UsersOnly>(
    [usersTable.tableName],
    convexSchema,
    import.meta.glob([
      "./fixtures/convex/_generated/*.js",
      "./fixtures/convex/groups/notes.ts",
    ]),
  );
  it.layer(usersOnly)("wider Convex deployment", (test) => {
    test.effect(
      "ignores IDs from deployment-only tables in TestConfect.run",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect_.TestConfect<UsersOnly>();
          const noteId = yield* c.mutation(refs.public.groups.notes.insert, {
            text: "native only",
          });
          yield* c.run(
            Effect.gen(function* () {
              const ids = yield* DocumentIds.DocumentIds<UsersOnly>();
              const identified = yield* ids.identify(noteId);
              expect(identified).toEqual(Option.none());
            }),
          );
        }),
    );
  });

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
  it.effect.each(cases)(
    "provides ID operations to a registered $name",
    ({ spec, invoke }) =>
      Effect.gen(function* () {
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
        assert(item._tag === "Confect");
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
        expect(promiseResult3).toBe(true);
      }),
  );
});

describe("Storage", () => {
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
    expect(getUrlResult).toBeInstanceOf(URL);
    const blob = yield* storage.get(id);
    const text = yield* Effect.promise(() => blob.text());
    yield* storage.delete(id);
    expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
    expect((yield* Effect.flip(storage.getUrl(id))).id).toBe(id);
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

  it.effect.each(cases)(
    "provides unified storage to a registered $name",
    ({ spec, handler, expected, register, invoke }) =>
      Effect.gen(function* () {
        const item = FunctionRegistryItem.make({
          functionSpec: spec,
          groupMiddlewareAttachments: [],
          handler: () => handler,
        });
        assert(item._tag === "Confect");
        const registered = register(item);
        const t = convexTest(convexSchema, {
          ...import.meta.glob("./fixtures/convex/_generated/*.js"),
          "./fixtures/convex/storage.ts": () =>
            Promise.resolve({ run: registered }),
        });
        const promiseResult4 = yield* Effect.promise(() => invoke(t));
        expect(promiseResult4).toBe(expected);
      }),
  );
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "TestConfect Blob storage",
  (test) => {
    test.effect.each([false, true])(
      "provides Blob storage through run with identity=%s",
      (authenticated) =>
        Effect.gen(function* () {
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
              expect(text).toBe("TestConfect Blob");
              expect(blob.type).toBe("text/plain");
              yield* storage.delete(id);
              expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
            }),
          );
        }),
    );
  },
);

const start = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const checkpoint = (signal: Promise<void>, operation: Promise<unknown>) =>
  Effect.promise(() =>
    Promise.race([
      signal,
      operation.then(() => assert.fail("Operation finished before checkpoint")),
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

describe("action storage transaction isolation", () => {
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
    const run = FunctionRegistryItem.make({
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
    assert(run._tag === "Confect");
    assert(replace._tag === "Confect");
    const modules = {
      ...import.meta.glob("./fixtures/convex/_generated/*.js"),
      "./fixtures/convex/storageIsolation.ts": () =>
        Promise.resolve({
          run: RegisteredConvexFunction.make(tableNames, run),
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

  const componentScope = IdScope.component("@test/storage-isolation");
  const componentTarget = { kind: "component", scope: componentScope } as const;
  type ComponentSchema = DatabaseSchema.DatabaseSchema<
    Record<never, never>,
    typeof componentTarget
  >;
  const componentFiles = Table.systemTablesForScope(componentScope)._storage;
  const ComponentStorage = Storage.Storage.forScope<typeof componentScope>();
  const ComponentStorageId = GenericId.GenericId("_storage", componentScope);
  const componentActionSpec = FunctionSpec.publicAction({
    name: "run",
    returns: () => ComponentStorageId,
  });
  const componentReplaceSpec = FunctionSpec.publicMutation({
    name: "replace",
    args: () => ({ id: ComponentStorageId }),
    returns: () => ComponentStorageId,
  });
  const componentInventorySpec = FunctionSpec.publicMutation({
    name: "inventory",
    returns: () =>
      Schema.Array(
        Schema.Struct({ id: ComponentStorageId, text: Schema.String }),
      ),
  });
  const componentSpec = {
    [Spec.TypeId]: {
      files: GroupSpec.withName(
        "files",
        GroupSpec.make()
          .addFunction(componentActionSpec)
          .addFunction(componentReplaceSpec)
          .addFunction(componentInventorySpec),
      ),
    },
  };
  const componentContract = Component.make(componentSpec, componentScope, []);
  const parentScope = IdScope.component("@test/storage-parent");
  const parentTarget = { kind: "component", scope: parentScope } as const;
  const nativeChild = componentsGeneric() as AnyComponents & {
    child: Component.Api<typeof componentSpec, "child">;
  };
  const child = Component.bind(componentContract, nativeChild.child, {
    parentScope,
  });
  const parentActionSpec = FunctionSpec.publicAction({
    name: "run",
    returns: () => Component.schema(child, ComponentStorageId),
  });
  const parentReplaceSpec = FunctionSpec.publicMutation({
    name: "replace",
    args: () => ({ id: Component.schema(child, ComponentStorageId) }),
    returns: () => Component.schema(child, ComponentStorageId),
  });
  const parentInventorySpec = FunctionSpec.publicMutation({
    name: "inventory",
    returns: () =>
      Component.schema(
        child,
        componentInventorySpec.functionProvenance.returns,
      ),
  });
  const parentSpec = {
    [Spec.TypeId]: {
      files: GroupSpec.withName(
        "files",
        GroupSpec.make()
          .addFunction(parentActionSpec)
          .addFunction(parentReplaceSpec)
          .addFunction(parentInventorySpec),
      ),
    },
  };
  const parentContract = Component.make(parentSpec, parentScope, []);
  const nativeComponents = componentsGeneric() as AnyComponents & {
    first: Component.Api<typeof componentSpec, "first">;
    parent: Component.Api<typeof parentSpec, "parent">;
  };
  const firstComponent = Component.bind(
    componentContract,
    nativeComponents.first,
  );
  const nestedComponent = Component.bind(
    parentContract,
    nativeComponents.parent,
  );
  const makeComponentTest = <E>(
    action: Effect.Effect<
      GenericId.GenericId<"_storage", typeof componentScope>,
      E,
      Handler.ActionServices<ComponentSchema>
    >,
  ) =>
    Effect.gen(function* () {
      const run = FunctionRegistryItem.make({
        functionSpec: componentActionSpec,
        groupMiddlewareAttachments: [],
        handler: () => action,
      });
      const replace = FunctionRegistryItem.make({
        functionSpec: componentReplaceSpec,
        groupMiddlewareAttachments: [],
        handler: ({ id }) =>
          Effect.gen(function* () {
            const storage = yield* ComponentStorage;
            yield* storage.delete(id);
            return yield* storage.store(new Blob(["replacement"]));
          }),
      });
      const inventory = FunctionRegistryItem.make({
        functionSpec: componentInventorySpec,
        groupMiddlewareAttachments: [],
        handler: () =>
          Effect.gen(function* () {
            const reader =
              yield* DatabaseReader_.DatabaseReader<ComponentSchema>();
            const storage = yield* ComponentStorage;
            const rows = yield* reader
              .table(componentFiles)
              .index("by_creation_time")
              .collect();
            return yield* Effect.forEach(
              rows,
              (row) =>
                Effect.gen(function* () {
                  const blob = yield* storage.get(row._id);
                  return {
                    id: row._id,
                    text: yield* Effect.promise(() => blob.text()),
                  };
                }),
              { concurrency: 1 },
            );
          }),
      });
      assert(run._tag === "Confect");
      assert(replace._tag === "Confect");
      assert(inventory._tag === "Confect");
      const modules = {
        "_generated/server.ts": () => Promise.resolve({}),
        "files.ts": () =>
          Promise.resolve({
            run: RegisteredConvexFunction.make(
              [],
              run,
              undefined,
              componentTarget,
            ),
            replace: RegisteredConvexFunction.make(
              [],
              replace,
              undefined,
              componentTarget,
            ),
            inventory: RegisteredConvexFunction.make(
              [],
              inventory,
              undefined,
              componentTarget,
            ),
          }),
      };
      const t = yield* makeTest(store(new Blob(["host"])));
      const parentRun = FunctionRegistryItem.make({
        functionSpec: parentActionSpec,
        groupMiddlewareAttachments: [],
        handler: () =>
          Effect.flatMap(ActionRunner_.ActionRunner, (runner) =>
            runner.runAction(child.files.run),
          ),
      });
      const parentReplace = FunctionRegistryItem.make({
        functionSpec: parentReplaceSpec,
        groupMiddlewareAttachments: [],
        handler: ({ id }) =>
          Effect.flatMap(MutationRunner, (runner) =>
            runner.runMutation(child.files.replace, { id }),
          ),
      });
      const parentInventory = FunctionRegistryItem.make({
        functionSpec: parentInventorySpec,
        groupMiddlewareAttachments: [],
        handler: () =>
          Effect.flatMap(MutationRunner, (runner) =>
            runner.runMutation(child.files.inventory),
          ),
      });
      assert(parentRun._tag === "Confect");
      assert(parentReplace._tag === "Confect");
      assert(parentInventory._tag === "Confect");
      yield* t.registerComponent("parent", defineSchema({}), {
        "_generated/server.ts": () => Promise.resolve({}),
        "files.ts": () =>
          Promise.resolve({
            run: RegisteredConvexFunction.make(
              [],
              parentRun,
              undefined,
              parentTarget,
            ),
            replace: RegisteredConvexFunction.make(
              [],
              parentReplace,
              undefined,
              parentTarget,
            ),
            inventory: RegisteredConvexFunction.make(
              [],
              parentInventory,
              undefined,
              parentTarget,
            ),
          }),
      });
      for (const path of ["first", "parent/child"]) {
        yield* t.registerComponent(path, defineSchema({}), modules);
      }
      return t;
    });

  it.effect.each([
    { name: "direct", component: firstComponent },
    { name: "nested", component: nestedComponent },
  ])(
    "$name component action storage survives an unrelated host rollback",
    ({ component }) =>
      Effect.gen(function* () {
        const mutating = Promise.withResolvers<void>();
        const rollback = Promise.withResolvers<void>();
        const requested = Promise.withResolvers<void>();
        const blob = new PausedBlob(["component"]);
        const t = yield* makeComponentTest(
          request(
            Effect.flatMap(ComponentStorage, (storage) => storage.store(blob)),
            requested,
          ),
        );
        const mutation = start(
          t.run(
            Effect.gen(function* () {
              yield* store(new Blob(["rolled back"]));
              mutating.resolve();
              yield* Effect.promise(() => rollback.promise);
              return yield* Effect.die("host rollback");
            }),
          ),
        );
        let action: Promise<unknown> | undefined;
        yield* Effect.gen(function* () {
          yield* checkpoint(mutating.promise, mutation);
          const pending = start(t.action(component.files.run));
          action = pending;
          yield* checkpoint(requested.promise, pending);
          rollback.resolve();
          yield* Effect.promise(() =>
            expect(mutation).rejects.toThrow("host rollback"),
          );
          blob.release.resolve();
          const id = yield* wait(pending);
          const rows = yield* t.mutation(component.files.inventory);
          expect(rows).toEqual([{ id, text: "component" }]);
          const other =
            component === firstComponent ? nestedComponent : firstComponent;
          const otherRows = yield* t.mutation(other.files.inventory);
          expect(otherRows).toEqual([]);
          yield* t.run(
            Effect.gen(function* () {
              const hostFiles = yield* files;
              expect(hostFiles).toEqual([]);
            }),
          );
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              rollback.resolve();
              blob.release.resolve();
              yield* Effect.promise(() =>
                Promise.allSettled([mutation, action]),
              );
            }),
          ),
        );
      }),
  );

  it.effect(
    "component storage mutations roll back across nested mounts without touching sibling blobs",
    () =>
      Effect.gen(function* () {
        const t = yield* makeComponentTest(
          Effect.flatMap(ComponentStorage, (storage) =>
            storage.store(new Blob(["original"])),
          ),
        );
        const firstId = yield* t.action(firstComponent.files.run);
        const nestedId = yield* t.action(nestedComponent.files.run);
        expectTypeOf(firstId).not.toEqualTypeOf<typeof nestedId>();
        yield* Effect.promise(() =>
          expect(
            start(
              t.run(
                Effect.gen(function* () {
                  const runner = yield* MutationRunner;
                  const replacement = yield* runner.runMutation(
                    nestedComponent.files.replace,
                    { id: nestedId },
                  );
                  const nestedRows = yield* runner.runMutation(
                    nestedComponent.files.inventory,
                  );
                  expect(nestedRows).toEqual([
                    { id: replacement, text: "replacement" },
                  ]);
                  const firstRows = yield* runner.runMutation(
                    firstComponent.files.inventory,
                  );
                  expect(firstRows).toEqual([
                    { id: firstId, text: "original" },
                  ]);
                  return yield* Effect.die("parent rollback");
                }),
              ),
            ),
          ).rejects.toThrow("parent rollback"),
        );
        const firstRows = yield* t.mutation(firstComponent.files.inventory);
        const nestedRows = yield* t.mutation(nestedComponent.files.inventory);
        expect(firstRows).toEqual([{ id: firstId, text: "original" }]);
        expect(nestedRows).toEqual([{ id: nestedId, text: "original" }]);
      }),
  );

  it.effect.each(["direct", "scheduled"])(
    "%s action stores wait for an unrelated mutation to commit",
    (invocation) =>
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
            vi.useFakeTimers();
            const job = yield* t.run(
              Effect.gen(function* () {
                const scheduler = yield* Scheduler;
                return yield* scheduler.runAfter(Duration.zero, actionRef);
              }),
              Id("_scheduled_functions"),
            );
            vi.runAllTimers();
            action = start(t.finishInProgressScheduledFunctions()).then(() =>
              start(
                t.run(
                  Effect.gen(function* () {
                    const reader = yield* DatabaseReader;
                    expect(
                      (yield* reader.table(Table._scheduled_functions).get(job))
                        .state.kind,
                    ).toBe("success");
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
              expect(stored).toHaveLength(1);
              const file = stored[0];
              assert(file !== undefined);
              const content = yield* readBlobText(file._id);
              expect(content).toBe("action");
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
              vi.useRealTimers();
            }),
          ),
        );
      }),
  );

  it.effect("concurrent actions store blobs in separate transactions", () =>
    Effect.gen(function* () {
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
            expect(firstText).toBe("first");
            const secondText = yield* readBlobText(secondId);
            expect(secondText).toBe("second");
            const stored = yield* files;
            expect(stored).toHaveLength(2);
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
    }),
  );

  it.effect("action deletion survives an unrelated mutation rollback", () =>
    Effect.gen(function* () {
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
        expect(settled).toEqual({
          status: "rejected",
          reason: "unrelated rollback",
        });
        yield* wait(action);
        yield* t.run(
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            expect((yield* Effect.flip(storage.get(existing))).id).toBe(
              existing,
            );
            expect((yield* Effect.flip(storage.getUrl(existing))).id).toBe(
              existing,
            );
            const stored = yield* files;
            expect(stored).toEqual([]);
          }),
        );
      }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            rollback.resolve();
            yield* Effect.promise(() => Promise.allSettled([mutation, action]));
          }),
        ),
      );
    }),
  );

  it.effect("nested mutation storage rolls back with its parent", () =>
    Effect.gen(function* () {
      const t = yield* makeTest(store(new Blob(["existing"])));
      const existing = yield* t.action(actionRef);
      const created: Array<Id<"_storage">> = [];
      yield* Effect.promise(() =>
        expect(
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
                expect(nestedText).toBe("nested");
                expect((yield* Effect.flip(storage.get(existing))).id).toBe(
                  existing,
                );
                return yield* Effect.die("parent rollback");
              }),
            ),
          ),
        ).rejects.toThrow("parent rollback"),
      );
      yield* t.run(
        Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          const restoredText = yield* readBlobText(existing);
          expect(restoredText).toBe("existing");
          expect(created).toHaveLength(1);
          for (const id of created) {
            expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
            expect((yield* Effect.flip(storage.getUrl(id))).id).toBe(id);
          }
          const stored = yield* files;
          expect(Array.map(stored, (file) => file._id)).toEqual([existing]);
        }),
      );
    }),
  );

  it.effect(
    "storage uses its own test instance, not the caller's transaction",
    () =>
      Effect.gen(function* () {
        const inner = yield* makeTest(store(new Blob(["inner"])));
        const outer = yield* makeTest(store(new Blob(["outer"])));
        const id = yield* outer.run(inner.action(actionRef), Id("_storage"));
        yield* inner.run(
          Effect.gen(function* () {
            const content = yield* readBlobText(id);
            expect(content).toBe("inner");
          }),
        );
        yield* outer.run(
          Effect.gen(function* () {
            const stored = yield* files;
            expect(stored).toEqual([]);
          }),
        );
      }),
  );

  it.effect(
    "storage reenters a live ancestor transaction and rolls back with it",
    () =>
      Effect.gen(function* () {
        const outer = yield* makeTest(store(new Blob(["ancestor"])));
        const inner = yield* makeTest(store(new Blob(["inner"])));
        const created: Array<Id<"_storage">> = [];
        yield* Effect.promise(() =>
          expect(
            start(
              outer.run(
                Effect.gen(function* () {
                  const id = yield* inner.run(
                    outer.action(actionRef),
                    Id("_storage"),
                  );
                  created.push(id);
                  const content = yield* readBlobText(id);
                  expect(content).toBe("ancestor");
                  return yield* Effect.die("ancestor rollback");
                }),
              ),
            ),
          ).rejects.toThrow("ancestor rollback"),
        );
        for (const t of [outer, inner]) {
          yield* t.run(
            Effect.gen(function* () {
              const stored = yield* files;
              expect(stored).toEqual([]);
            }),
          );
        }
        expect(created).toHaveLength(1);
        yield* outer.run(
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            for (const id of created) {
              expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
            }
          }),
        );
      }),
  );

  it.effect.each(["foreign", "expired idle", "expired busy"])(
    "%s markers cannot join an unrelated transaction",
    (state) =>
      Effect.gen(function* () {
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
          assert(action !== undefined);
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
              expect(content).toBe("isolated");
              const stored = yield* files;
              expect(Array.map(stored, (file) => file._id)).toEqual([id]);
            }),
          );
          yield* outer.run(
            Effect.gen(function* () {
              const stored = yield* files;
              expect(stored).toEqual([]);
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
      }),
  );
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

describe("mutation Blob transactions", () => {
  const modules = import.meta.glob("./fixtures/convex/_generated/*.js");

  it.effect.each(["application/octet-stream", ""])(
    "preserves bytes, SHA256 and MIME type %j",
    (type) =>
      Effect.gen(function* () {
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
            expect(blob.type).toBe(type);
            const buffer = yield* Effect.promise(() => blob.arrayBuffer());
            expect(new Uint8Array(buffer)).toEqual(new Uint8Array([12, 0]));
            return storageId;
          }),
        );
        yield* run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const reader = yield* DatabaseReader;
            const blob = yield* storage.get(id);
            expect(blob.size).toBe(2);
            expect(blob.type).toBe(type);
            const metadata = yield* reader.table(Table._storage).get(id);
            expect(metadata.sha256).toBe(
              "v2DkNJys5rzg1VLo14NCjbZtDWSb2eQwo2J+LuFKyDk=",
            );
            expect(metadata.contentType).toBe(type || undefined);
          }),
        );
      }),
  );

  it.effect("rejects a mismatched SHA256 without persisting a file", () =>
    Effect.gen(function* () {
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
      assert(result._tag === "Failure");
      expect(Cause.pretty(result.cause)).toMatch(/Sha256 mismatch/);
      yield* run(
        t,
        Effect.gen(function* () {
          const reader = yield* DatabaseReader;
          const files = yield* reader
            .table(Table._storage)
            .index("by_creation_time")
            .collect();
          expect(files).toEqual([]);
        }),
      );
    }),
  );

  it.effect(
    "rolls back stored bytes and restores deleted files on failure",
    () =>
      Effect.gen(function* () {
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
              expect((yield* Effect.flip(storage.get(existingId))).id).toBe(
                existingId,
              );
              return yield* Effect.die("storage rollback");
            }),
          ),
        );
        assert(result._tag === "Failure");
        expect(Cause.pretty(result.cause)).toContain("storage rollback");
        expect(createdIds).toHaveLength(1);
        yield* run(
          t,
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const reader = yield* DatabaseReader;
            const blob = yield* storage.get(existingId);
            const text = yield* Effect.promise(() => blob.text());
            expect(text).toBe("existing");
            for (const id of createdIds) {
              expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
              expect((yield* Effect.flip(storage.getUrl(id))).id).toBe(id);
            }
            const files = yield* reader
              .table(Table._storage)
              .index("by_creation_time")
              .collect();
            expect(Array.map(files, (file) => file._id)).toEqual([existingId]);
          }),
        );
      }),
  );

  it.effect.each([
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
  ])(
    "preserves write accounting after caught limit failures: $limits",
    ({ limits, oversized, error }) =>
      Effect.gen(function* () {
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
              assert(result._tag === "Failure");
              expect(Cause.pretty(result.cause)).toMatch(error);
            }
            const beforeDelete = yield* transaction.getMetrics();
            expect(beforeDelete.filesWritten.used).toBe(1);
            expect(beforeDelete.fileWriteBytes.used).toBe(3);
            expect(beforeDelete.filesRead.used).toBe(0);
            expect(beforeDelete.fileReadBytes.used).toBe(0);
            yield* storage.delete(id);
            expect((yield* Effect.flip(storage.get(id))).id).toBe(id);
            const afterDelete = yield* transaction.getMetrics();
            expect(afterDelete.filesWritten.used).toBe(0);
            expect(afterDelete.fileWriteBytes.used).toBe(0);
            yield* storage.store(new Blob([new Uint8Array(4)]));
            const after = yield* transaction.getMetrics();
            expect(after.filesWritten.used).toBe(1);
            expect(after.fileWriteBytes.used).toBe(4);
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
            expect(files).toHaveLength(1);
            expect(files[0]?.size).toBe(4);
          }),
        );
      }),
  );

  it.effect.each([
    { limits: { filesRead: 1 }, error: /Too many files read/ },
    {
      limits: { fileReadBytes: 4 },
      error: /Too large total size of the files read/,
    },
  ])(
    "counts distinct reads and excludes caught failures: $limits",
    ({ limits, error }) =>
      Effect.gen(function* () {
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
            expect((yield* Effect.flip(storage.get(ids.missing))).id).toBe(
              ids.missing,
            );
            yield* storage.get(ids.first);
            yield* storage.get(ids.first);
            for (let i = 0; i < 2; i++) {
              const result = yield* Effect.exit(storage.get(ids.second));
              assert(result._tag === "Failure");
              expect(Cause.pretty(result.cause)).toMatch(error);
            }
            const metrics = yield* transaction.getMetrics();
            expect(metrics.filesRead.used).toBe(1);
            expect(metrics.fileReadBytes.used).toBe(4);
            expect(metrics.filesWritten.used).toBe(0);
            expect(metrics.fileWriteBytes.used).toBe(0);
          }),
        );
      }),
  );
});

describe("function logging", () => {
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

  it.effect.each(cases)(
    "installs the default logger for a registered $name",
    ({ name, spec, register, invoke }) =>
      Effect.gen(function* () {
        const console = {
          ...(yield* TestConsole.make),
          warn: vi.fn<Console.Console["warn"]>(),
          log: vi.fn<Console.Console["log"]>(),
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
        assert(item._tag === "Confect");
        const registered = register(item);
        const t = convexTest(convexSchema, {
          ...import.meta.glob("./fixtures/convex/_generated/*.js"),
          "./fixtures/convex/logging.ts": () =>
            Promise.resolve({ run: registered }),
        });
        const promiseResult5 = yield* Effect.promise(() => invoke(t));
        expect(promiseResult5).toBeNull();
        expect(console.warn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ level: "WARN", message: name }),
        );
        expect(console.log).not.toHaveBeenCalled();
      }),
  );
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "TransactionMetadata",
  (test) => {
    test.effect.each([false, true])(
      "keeps snapshot timestamps fixed across writes with identity=%s",
      (authenticated) =>
        Effect.gen(function* () {
          const testConfect = yield* TestConfect.TestConfect;
          const c = authenticated
            ? testConfect.withIdentity({ subject: "snapshot-owner" })
            : testConfect;
          const before = yield* c.run(
            Effect.gen(function* () {
              const transaction = yield* TransactionMetadata;
              const writer = yield* DatabaseWriter;
              const snapshot = transaction.getSnapshotTs();
              const timestamp = yield* snapshot;
              expect(typeof timestamp).toBe("bigint");
              yield* writer.table(notesTable).insert({ text: "snapshot" });
              const repeated = yield* snapshot;
              expect(repeated).toBe(timestamp);
              return timestamp;
            }),
            Schema.BigInt,
          );
          const after = yield* c.run(
            Effect.gen(function* () {
              const transaction = yield* TransactionMetadata;
              return yield* transaction.getSnapshotTs();
            }),
            Schema.BigInt,
          );
          expect(after).toBeGreaterThan(before);
        }),
    );

    test.effect("reads updated metrics after database operations", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const transaction = yield* TransactionMetadata;
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;
            const getMetrics = transaction.getMetrics();
            const before = yield* getMetrics;

            const id = yield* writer
              .table(notesTable)
              .insert({ text: "metrics" });
            yield* reader.table(notesTable).get(id);
            const after = yield* getMetrics;

            expect(after.documentsWritten.used).toBeGreaterThan(
              before.documentsWritten.used,
            );
            expect(after.documentsRead.used).toBeGreaterThan(
              before.documentsRead.used,
            );
          }),
        );
      }),
    );
  },
);

it.layer(TestConfect.layer, { buildPerTest: true })("Scheduler", (test) => {
  test.effect.each(["runAfter", "runAt"] as const)(
    "%s executes an already-due job using wall time rather than pinned transaction time",
    (method) =>
      Effect.gen(function* () {
        const now = 1_750_000_000_000;
        vi.useFakeTimers({ now });
        const c = yield* TestConfect.TestConfect;
        const job = yield* c.run(
          Effect.gen(function* () {
            const scheduler = yield* Scheduler;
            const reader = yield* DatabaseReader;
            const time = yield* Clock.currentTimeMillis;
            vi.setSystemTime(now + 1000);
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
            expect(time).toBe(now);
            const after = yield* Clock.currentTimeMillis;
            expect(after).toBe(time);
            expect(scheduled.scheduledTime).toBe(now + 500);
            expect(scheduled.state.kind).toBe("pending");
            return id;
          }),
          Id("_scheduled_functions"),
        );
        vi.advanceTimersByTime(0);
        yield* c.finishInProgressScheduledFunctions();
        const listedNotes = yield* c.query(refs.public.groups.notes.list);
        expect(Array.map(listedNotes, (note) => note.text)).toEqual([
          "already due",
        ]);
        yield* c.run(
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            expect(
              (yield* reader.table(Table._scheduled_functions).get(job)).state
                .kind,
            ).toBe("success");
          }),
        );
      }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
  );

  test.effect("cancels a pending function without executing it", () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const scheduler = yield* Scheduler;
          const reader = yield* DatabaseReader;
          const id = yield* scheduler.runAfter(
            Duration.minutes(5),
            refs.public.groups.notes.insert,
            { text: "This function must not run" },
          );

          yield* scheduler.cancel(id);

          const scheduled = yield* reader
            .table(Table._scheduled_functions)
            .get(id);
          expect(scheduled.state.kind).toBe("canceled");
        }),
      );

      yield* c.finishAllScheduledFunctions(() => vi.runAllTimers());

      const queryResult2 = yield* c.query(refs.public.groups.notes.list);
      expect(queryResult2).toEqual([]);
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers()))),
  );
});

describe("DatabaseReader table isolation", () => {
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

  it.layer(layer, { buildPerTest: true })("table reads", (test) => {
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

    test.effect.each(["commit", "rollback"] as const)(
      "isolates ordered, indexed and search reads across pending writes and %s",
      (outcome) =>
        Effect.gen(function* () {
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
              expect(actual).toEqual(original);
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
                expect(pending.ascending).toEqual([
                  ...original.ascending,
                  inserted,
                  temporary,
                ]);
                expect(pending.descending).toEqual([
                  temporary,
                  inserted,
                  ...original.descending,
                ]);
                expect(pending.indexed).toEqual([
                  ...original.indexed,
                  temporary,
                ]);
                expect(pending.searched).toEqual([
                  ...original.searched,
                  temporary,
                ]);
                expect(pending.users).toEqual(["pending"]);
                expect(pending.events).toEqual([ids.event]);
                expect(pending.otherNotes).toEqual([
                  "hello foreign",
                  "hello match",
                ]);
                expect(pending.tags).toEqual([]);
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
                expect(pendingChanges).toEqual(changed(inserted));
                if (outcome === "rollback") {
                  return yield* Effect.die("table-read rollback");
                }
                return inserted;
              }),
              Id("notes"),
            ),
          );
          if (outcome === "rollback") {
            assert(result._tag === "Failure");
            expect(Cause.pretty(result.cause)).toContain("table-read rollback");
          } else {
            assert(result._tag === "Success");
          }
          yield* c.run(
            Effect.gen(function* () {
              const after = yield* readTables;
              expect(after).toEqual(
                result._tag === "Success" ? changed(result.value) : original,
              );
            }),
          );
        }),
    );
  });
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "DatabaseReader",
  (test) => {
    test.effect(
      "uses the canonical Doc decoder across database read paths",
      () =>
        Effect.gen(function* () {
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

              expect(evaluations).toBe(0);

              const encoded = yield* Effect.promise(() => ctx.db.get(id));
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
              expect(getResult).toEqual(encoded);
              const getByIndexResult = yield* getByIndex;
              expect(getByIndexResult).toEqual(encoded);
              const firstResult = yield* first;
              expect(firstResult).toEqual(Option.some(encoded));
              const takeResult = yield* take;
              expect(takeResult).toEqual([encoded]);
              const collectResult = yield* collect;
              expect(collectResult).toEqual([encoded]);
              const runCollectResult = yield* Stream.runCollect(orderedStream);
              expect(runCollectResult).toEqual([encoded]);
              expect((yield* paginate).page).toEqual([encoded]);
              const collectResult2 = yield* search.collect();
              expect(collectResult2).toEqual([encoded]);
              const runCollectResult2 = yield* Stream.runCollect(stream);
              expect(runCollectResult2).toEqual([encoded]);
              expect(
                (yield* QueryStream.paginate(stream, {
                  numItems: 1,
                  cursor: null,
                })).page,
              ).toEqual([encoded]);
              expect(calls).toBe(10);

              yield* writer.patch(id, { text: "patched" });
              expect(calls).toBe(11);
              expect(evaluations).toBe(1);
              expect(table.Doc).toBe(doc);
              expect(encoded?.text).toBe("hello");
              expect((yield* Effect.promise(() => ctx.db.get(id)))?.text).toBe(
                "patched",
              );
            }),
          );
        }),
    );

    test.effect("get", () =>
      Effect.gen(function* () {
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

        assertEquals(retrievedText, text);
      }),
    );

    test.effect("collect", () =>
      Effect.gen(function* () {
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

        assertEquals(listedNotes.length, 10);
        assertEquals(listedNotes[0]?.text, "10");
        assertEquals(listedNotes[9]?.text, "1");
      }),
    );

    test.effect("take uses Convex count validation", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const reader = yield* DatabaseReader;
            const take = (n: number) =>
              reader.table(notesTable).index("by_text").take(n);

            const takeResult2 = yield* take(0);
            expect(takeResult2).toEqual([]);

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
              assert.instanceOf(error, TypeError);
              expect(error.message).toBe(
                "Arg 1 `n` to `take` must be a non-negative integer",
              );
            }
          }).pipe(Effect.orDie),
        );
      }),
    );
  },
);

const patchNote = (writer: DatabaseWriter) => writer.table(notesTable).patch;

it.layer(TestConfect.layer, { buildPerTest: true })(
  "DatabaseWriter",
  (test) => {
    test.effect("patch unsets optional fields set to undefined", () =>
      Effect.gen(function* () {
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

        assertEquals(note.text, "patched");
        assert.isFalse(RecordEffect.has<string, unknown>(note, "tag"));
      }),
    );

    test("patch accepts undefined according to field types and compiler optionality", () => {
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

it.layer(TestConfect.layer, { buildPerTest: true })(
  "MutationRunner",
  (test) => {
    test.effect("insertNoteViaRunner", () =>
      Effect.gen(function* () {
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
        assertEquals(note.text, text);
      }),
    );
  },
);

it.layer(TestConfect.layer, { buildPerTest: true })("ActionRunner", (test) => {
  test.effect("getNumberViaRunner", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      const result = yield* c.action(
        refs.public.groups.runners.getNumberViaRunner,
      );

      expectTypeOf(result).toEqualTypeOf<number>();
      assertEquals(typeof result, "number");
    }),
  );
});

it.layer(TestConfect.layer, { buildPerTest: true })("QueryRunner", (test) => {
  test.effect("countNotesViaRunner", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.mutation(refs.public.groups.notes.insert, { text: "one" });
      yield* c.mutation(refs.public.groups.notes.insert, { text: "two" });

      const count = yield* c.action(
        refs.public.groups.runners.countNotesViaRunner,
      );

      expectTypeOf(count).toEqualTypeOf<number>();
      assertEquals(count, 2);
    }),
  );
});

it.layer(TestConfect.layer, { buildPerTest: true })("paginate", (test) => {
  test.effect("paginate without filter", () =>
    Effect.gen(function* () {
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

      const result = yield* c.query(refs.public.databaseReader.paginateNotes, {
        paginationOpts: { cursor: null, numItems: 3 },
      });

      assertEquals(result.page.length, 3);
      assertEquals(result.isDone, false);

      const result2 = yield* c.query(refs.public.databaseReader.paginateNotes, {
        paginationOpts: { cursor: result.continueCursor, numItems: 3 },
      });

      assertEquals(result2.page.length, 2);
      assertEquals(result2.isDone, true);
    }),
  );

  test.effect("accepts the protocol fields Convex's client sends", () =>
    Effect.gen(function* () {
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
      const result = yield* c.query(refs.public.databaseReader.paginateNotes, {
        paginationOpts: { cursor: null, numItems: 10, id: 1 },
      });

      assertEquals(result.page.length, 3);
      assertEquals(result.isDone, true);
    }),
  );

  test.effect("paginate with filter", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;

          yield* writer
            .table(notesTable)
            .insert({ text: "a", tag: "important" });
          yield* writer.table(notesTable).insert({ text: "b", tag: "trivial" });
          yield* writer
            .table(notesTable)
            .insert({ text: "c", tag: "important" });
          yield* writer.table(notesTable).insert({ text: "d", tag: "trivial" });
          yield* writer
            .table(notesTable)
            .insert({ text: "e", tag: "important" });
        }),
      );

      const result = yield* c.query(
        refs.public.databaseReader.paginateNotesWithFilter,
        { paginationOpts: { cursor: null, numItems: 10 }, tag: "important" },
      );

      assertEquals(result.page.length, 3);
      assertEquals(result.isDone, true);

      const texts = new Set(Array.map(result.page, (n) => n.text));
      assertEquals(texts.has("a"), true);
      assertEquals(texts.has("c"), true);
      assertEquals(texts.has("e"), true);
    }),
  );

  test.effect("paginate with filter returns empty when no matches", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;

          yield* writer.table(notesTable).insert({ text: "a", tag: "trivial" });
          yield* writer.table(notesTable).insert({ text: "b", tag: "trivial" });
        }),
      );

      const result = yield* c.query(
        refs.public.databaseReader.paginateNotesWithFilter,
        { paginationOpts: { cursor: null, numItems: 10 }, tag: "important" },
      );

      assertEquals(result.page.length, 0);
      assertEquals(result.isDone, true);
    }),
  );

  test.effect("paginate with filter paginates correctly", () =>
    Effect.gen(function* () {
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

      assertEquals(page1.page.length, 2);

      for (const note of page1.page) {
        assertEquals(note.tag, "even");
      }
    }),
  );

  test.effect("surfaces the declared typed error", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      const failure = yield* c
        .query(refs.public.databaseReader.paginateNotesOrFail, {
          paginationOpts: { cursor: null, numItems: 3 },
          shouldFail: true,
        })
        .pipe(Effect.result, Effect.map(expectFailure));

      const matchesSchema = Schema.is(PaginationDenied)(failure);
      assert(matchesSchema);
      assertEquals(failure.reason, "denied");

      const result = yield* c.query(
        refs.public.databaseReader.paginateNotesOrFail,
        {
          paginationOpts: { cursor: null, numItems: 3 },
          shouldFail: false,
        },
      );

      assertEquals(result.page.length, 0);
      assertEquals(result.isDone, true);
    }),
  );
});

const expectFailure = <A, E>(result: Result.Result<A, E>): E => {
  const isFailure2 = Result.isFailure(result);
  assert(isFailure2);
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

it.layer(TestConfect.layer, { buildPerTest: true })("typed errors", (test) => {
  describe("server-side encoding", () => {
    test.effect("query handler typed error surfaces as the typed error", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const missingId = yield* insertAndDeleteNote;

        const result = yield* Effect.result(
          c.query(refs.public.groups.typedErrors.getNoteOrFail, {
            noteId: missingId,
          }),
        );

        const error = expectFailure(result);
        const matchesSchema2 = Schema.is(NotFound)(error);
        assert(matchesSchema2);
        expect(error.id).toBe(missingId);
      }),
    );

    test.effect(
      "mutation handler typed error (NotFound) surfaces as the typed error",
      () =>
        Effect.gen(function* () {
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
          assert(matchesSchema3);
          expect(error.id).toBe(missingId);
        }),
    );

    test.effect(
      "mutation handler typed error (Forbidden) surfaces as the typed error",
      () =>
        Effect.gen(function* () {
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
          assert(matchesSchema4);
          expect(error.reason).toBe("admin required");
        }),
    );

    test.effect("action handler typed error surfaces as the typed error", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        const result = yield* Effect.result(
          c.action(refs.public.groups.typedErrors.failingAction, {
            kind: "forbidden",
          }),
        );

        const error = expectFailure(result);
        const matchesSchema5 = Schema.is(Forbidden)(error);
        assert(matchesSchema5);
        expect(error.reason).toBe("no access");
      }),
    );
  });

  describe("runner decoding", () => {
    test.effect("QueryRunner decodes nested typed error to tagged result", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const missingId = yield* insertAndDeleteNote;

        const result = yield* c.query(
          refs.public.groups.typedErrors.tryGetNote,
          { noteId: missingId },
        );

        expect(result).toStrictEqual({ _tag: "NotFound", id: missingId });
      }),
    );

    test.effect("QueryRunner Ok path: returns the decoded note text", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        const noteId = yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            return yield* writer.table(notesTable).insert({ text: "hello" });
          }),
          Id("notes"),
        );

        const result = yield* c.query(
          refs.public.groups.typedErrors.tryGetNote,
          { noteId },
        );

        expect(result).toStrictEqual({ _tag: "Ok", text: "hello" });
      }),
    );

    test.effect("MutationRunner decodes NotFound to tagged result", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const missingId = yield* insertAndDeleteNote;

        const result = yield* c.action(
          refs.public.groups.typedErrors.tryDeleteNote,
          { noteId: missingId, asAdmin: true },
        );

        expect(result).toStrictEqual({ _tag: "NotFound", id: missingId });
      }),
    );

    test.effect("MutationRunner decodes Forbidden to tagged result", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;
        const missingId = yield* insertAndDeleteNote;

        const result = yield* c.action(
          refs.public.groups.typedErrors.tryDeleteNote,
          { noteId: missingId, asAdmin: false },
        );

        expect(result).toStrictEqual({
          _tag: "Forbidden",
          reason: "admin required",
        });
      }),
    );

    test.effect("MutationRunner Ok path: deletes the existing note", () =>
      Effect.gen(function* () {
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

        expect(result).toStrictEqual({ _tag: "Ok" });

        const remaining = yield* c.query(refs.public.databaseReader.listNotes);
        assertEquals(remaining.length, 0);
      }),
    );

    test.effect("ActionRunner decodes NotFound to tagged result", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        const result = yield* c.action(
          refs.public.groups.typedErrors.tryFailingAction,
          { kind: "notFound" },
        );

        expect(result).toStrictEqual({ _tag: "NotFound", id: "missing" });
      }),
    );

    test.effect("ActionRunner decodes Forbidden to tagged result", () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        const result = yield* c.action(
          refs.public.groups.typedErrors.tryFailingAction,
          { kind: "forbidden" },
        );

        expect(result).toStrictEqual({
          _tag: "Forbidden",
          reason: "no access",
        });
      }),
    );
  });

  describe("round-trip identity", () => {
    test.effect(
      "decoded error data round-trips into the original TaggedError class",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const queryResult = yield* Effect.result(
            c.query(refs.public.groups.typedErrors.getNoteOrFail, {
              noteId: missingId,
            }),
          );
          const notFound = expectFailure(queryResult);
          const matchesSchema6 = Schema.is(NotFound)(notFound);
          assert(matchesSchema6);
          expect(notFound.id).toBe(missingId);

          const mutationResult = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.deleteNoteOrFail, {
              noteId: missingId,
              asAdmin: false,
            }),
          );
          const forbidden = expectFailure(mutationResult);
          const matchesSchema7 = Schema.is(Forbidden)(forbidden);
          assert(matchesSchema7);
          expect(forbidden.reason).toBe("admin required");
        }),
    );
  });

  describe("mutation rollback", () => {
    test.effect(
      "throwing typed error from a mutation rolls back inserted rows",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.mutation(refs.public.groups.typedErrors.insertThenFail, {
              text: "should not persist",
            }),
          );

          const error = expectFailure(result);
          const matchesSchema8 = Schema.is(NotFound)(error);
          assert(matchesSchema8);
          expect(error.id).toBe("rolled-back");

          const listedNotes = yield* c.query(
            refs.public.databaseReader.listNotes,
          );
          assertEquals(listedNotes.length, 0);
        }),
    );
  });

  describe("internal visibility", () => {
    test.effect(
      "QueryRunner decodes a typed error from an internal query into the typed E channel",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;
          const missingId = yield* insertAndDeleteNote;

          const result = yield* c.action(
            refs.public.groups.typedErrors.tryInternalGetNote,
            { noteId: missingId },
          );

          expect(result).toStrictEqual({ _tag: "NotFound", id: missingId });
        }),
    );
  });

  describe("node action", () => {
    test.effect(
      "typed error from a publicNodeAction surfaces as the typed error",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;

          const result = yield* Effect.result(
            c.action(refs.public.typedErrorsNode.failingNodeAction, {
              id: "abc",
            }),
          );

          const error = expectFailure(result);
          const matchesSchema9 = Schema.is(NodeNotFound)(error);
          assert(matchesSchema9);
          expect(error.id).toBe("abc");
        }),
    );
  });
});
