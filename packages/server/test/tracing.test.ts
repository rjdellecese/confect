import { deepStrictEqual } from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Number from "effect/Number";
import * as Array from "effect/Array";
import { identity } from "effect/Function";
import * as Result from "effect/Result";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import * as QueryStreamCursor from "@confect/server/QueryStreamCursor";
import { FunctionSpec, Ref, Table } from "@confect/core";
import * as ActionRunner from "@confect/server/ActionRunner";
import type * as DataModel from "@confect/server/DataModel";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as DatabaseWriter from "@confect/server/DatabaseWriter";
import * as Document from "@confect/server/Document";
import * as MutationRunner from "@confect/server/MutationRunner";
import * as OrderedQuery from "@confect/server/OrderedQuery";
import * as QueryRunner from "@confect/server/QueryRunner";
import * as QueryStream from "@confect/server/QueryStream";
import type {
  DefaultFunctionArgs,
  GenericActionCtx,
  GenericDatabaseWriter,
  GenericDataModel,
  OrderedQuery as OrderedQuery_,
} from "convex/server";
import { ConvexError } from "convex/values";
import { GenericId } from "@confect/core/GenericId";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";

class OperationFailure extends Schema.TaggedError<OperationFailure>()(
  "OperationFailure",
  { reason: Schema.String },
) {}

const queryRef = Ref.make(
  "operations",
  FunctionSpec.internalQuery({
    name: "query",
    args: () => ({ value: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
    error: () => OperationFailure,
  }),
);
const mutationRef = Ref.make(
  "operations",
  FunctionSpec.internalMutation({
    name: "mutation",
    args: () => ({ value: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
    error: () => OperationFailure,
  }),
);
const actionRef = Ref.make(
  "operations",
  FunctionSpec.internalAction({
    name: "action",
    args: () => ({ value: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
    error: () => OperationFailure,
  }),
);

const makeRecorder = Effect.gen(function* () {
  const baseTracer = yield* Effect.service(Tracer.Tracer);
  const spans: Array<Tracer.Span> = [];
  const tracer = Tracer.make({
    span(options) {
      const span = baseTracer.span(options);
      spans.push(span);
      return span;
    },
  });
  return { spans, tracer };
});

const notes = Table.make(() =>
  Schema.Struct({ value: Schema.FiniteFromString }),
)("notes");
const databaseSchema = DatabaseSchema.make({ notes });
type ConvexDataModel = DataModel.ToConvexDataModel<
  DataModel.FromDatabaseSchema<typeof databaseSchema>
>;
const noteId = GenericId("notes").make("note-id");

type NativeCall = (
  ref: Parameters<
    GenericActionCtx<GenericDataModel>["runQuery" | "runMutation" | "runAction"]
  >[0],
  args?: DefaultFunctionArgs,
) => Promise<string>;

const unexpectedOperation = () =>
  Assert.fail("Unexpected native database operation");

const makeNativeWriter = () => {
  const native = {
    insert: Spy.make((table) => Promise.resolve(GenericId(table).make(noteId))),
    replace: Spy.make(() => Promise.resolve()),
    get: Spy.make(() =>
      Promise.resolve({ _id: noteId, _creationTime: 1, value: "1" }),
    ),
    delete: unexpectedOperation,
    patch: unexpectedOperation,
    query: unexpectedOperation,
    normalizeId: unexpectedOperation,
    system: {
      get: unexpectedOperation,
      query: unexpectedOperation,
      normalizeId: unexpectedOperation,
    },
    get vars() {
      return unexpectedOperation();
    },
  } satisfies GenericDatabaseWriter<ConvexDataModel>;
  const { insert, replace, get } = native;
  return {
    writer: DatabaseWriter.make<ConvexDataModel>(native).table(notes),
    insert,
    replace,
    get,
  };
};

const predicate: Parameters<
  OrderedQuery_<ConvexDataModel["notes"]>["filter"]
>[0] = (q) => q.eq(q.field("value"), "7");

export default Test.root("tracing")(function* () {
  yield* Test.suite("server operation tracing")(function* () {
    yield* Test.test(
      "traces lazy, repeatable query stream consumers without per-element spans",
    )(function* () {
      const recorder = yield* makeRecorder;
      let reads = 0;
      const source = new QueryStream.QueryStream(
        "asc",
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Stream.suspend(() => {
          reads++;
          return Stream.make(
            new QueryStream.Element({
              doc: Option.some(7),
              keyValues: ["note"],
            }),
          );
        }),
      ).pipe(QueryStream.map(Number.increment));
      const unique = QueryStream.unique(source);
      const paginate = QueryStream.paginate(source, {
        numItems: 2,
        cursor: null,
      });
      const curried = source.pipe(
        QueryStream.paginate({ numItems: 2, cursor: null }),
      );

      expectTypeOf(unique).toEqualTypeOf<
        Effect.Effect<Option.Option<number>, QueryStream.NotUniqueError>
      >();
      expectTypeOf(paginate).toEqualTypeOf<
        Effect.Effect<
          QueryStream.PaginationResult<number>,
          QueryStream.ReadBudgetExceededError
        >
      >();
      expectTypeOf(curried).toEqualTypeOf<typeof paginate>();
      Assert.strictEquals(reads, 0);
      Assert.equals(recorder.spans, []);

      const results = yield* Effect.all(
        [unique, paginate, curried, unique, paginate, curried],
        { concurrency: 1 },
      ).pipe(Effect.withSpan("caller"), Effect.withTracer(recorder.tracer));

      const page = {
        page: [8],
        isDone: true,
        continueCursor: QueryStreamCursor.END_CURSOR,
      };
      Assert.equals(results, [
        Option.some(8),
        page,
        page,
        Option.some(8),
        page,
        page,
      ]);
      Assert.strictEquals(reads, 6);
      Assert.equals(
        Array.map(recorder.spans, (span) => span.name),
        [
          "caller",
          "QueryStream.unique",
          "QueryStream.paginate",
          "QueryStream.paginate",
          "QueryStream.unique",
          "QueryStream.paginate",
          "QueryStream.paginate",
        ],
      );
      const [parent, ...children] = recorder.spans;
      for (const child of children) {
        Assert.strictEquals(Option.getOrThrow(child.parent), parent);
        Assert.ok(child.status._tag === "Ended");
        Assert.strictEquals(Exit.isSuccess(child.status.exit), true);
      }
      Assert.notStrictEquals(children[0], children[3]);
    });

    yield* Test.test(
      "ends the unique span with its original typed cardinality error",
    )(function* () {
      const recorder = yield* makeRecorder;
      const source = new QueryStream.QueryStream(
        "asc",
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Stream.make(
          new QueryStream.Element({ doc: Option.some(1), keyValues: [1] }),
          new QueryStream.Element({ doc: Option.some(2), keyValues: [2] }),
        ),
      );
      const error = yield* QueryStream.unique(source).pipe(
        Effect.flip,
        Effect.withTracer(recorder.tracer),
      );

      Assert.instanceOf(error, QueryStream.NotUniqueError);
      Assert.strictEquals(recorder.spans.length, 1);
      const span = recorder.spans[0];
      Assert.strictEquals(span.name, "QueryStream.unique");
      Assert.ok(span.status._tag === "Ended");
      const spanExit = span.status.exit;
      const isFailure2 = Exit.isFailure(spanExit);
      Assert.ok(isFailure2);
      Assert.strictEquals(
        spanExit.cause.pipe(Cause.findErrorOption, Option.getOrThrow),
        error,
      );
      Assert.includes(Cause.pretty(spanExit.cause), "QueryStream.unique");
    });

    yield* Test.test(
      "preserves typed stream failures inside the pagination span",
    )(function* () {
      const recorder = yield* makeRecorder;
      const failure = OperationFailure.make({ reason: "query failed" });
      const source = new QueryStream.QueryStream(
        "asc",
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Stream.fail(failure),
      );
      const error = yield* QueryStream.paginate(source, {
        numItems: 1,
        cursor: null,
      }).pipe(Effect.flip, Effect.withTracer(recorder.tracer));

      Assert.strictEquals(error, failure);
      Assert.strictEquals(recorder.spans.length, 1);
      const span = recorder.spans[0];
      Assert.strictEquals(span.name, "QueryStream.paginate");
      Assert.ok(span.status._tag === "Ended");
      const spanExit = span.status.exit;
      const isFailure3 = Exit.isFailure(spanExit);
      Assert.ok(isFailure3);
      Assert.strictEquals(
        spanExit.cause.pipe(Cause.findErrorOption, Option.getOrThrow),
        failure,
      );
      Assert.includes(Cause.pretty(spanExit.cause), "QueryStream.paginate");
    });

    yield* Test.test(
      "traces lazy, repeatable RPC calls without a codec child span",
    )(function* () {
      const recorder = yield* makeRecorder;
      const invoke = Spy.make<NativeCall>(() => Promise.resolve("7"));

      yield* Effect.gen(function* () {
        const { runQuery } = yield* QueryRunner.QueryRunner;
        const { runMutation } = yield* MutationRunner.MutationRunner;
        const { runAction } = yield* ActionRunner.ActionRunner;
        const query = runQuery(queryRef, { value: 2 });
        const mutation = runMutation(mutationRef, { value: 3 });
        const action = runAction(actionRef, { value: 4 });

        expectTypeOf(query).toEqualTypeOf<
          Effect.Effect<number, OperationFailure | Schema.SchemaError>
        >();
        expectTypeOf(mutation).toEqualTypeOf<typeof query>();
        expectTypeOf(action).toEqualTypeOf<typeof query>();
        Assert.strictEquals(Spy.calls(invoke).length, 0);
        Assert.equals(recorder.spans, []);

        const result = yield* Effect.all([query, mutation, action, query], {
          concurrency: 1,
        }).pipe(Effect.withSpan("caller"), Effect.withTracer(recorder.tracer));
        Assert.equals(result, [7, 7, 7, 7]);
      }).pipe(
        Effect.provide([
          QueryRunner.layer(invoke),
          MutationRunner.layer(invoke),
          ActionRunner.layer(invoke),
        ]),
      );

      Assert.equals(
        Array.map(Spy.args(invoke), ([, args]) => args),
        [{ value: "2" }, { value: "3" }, { value: "4" }, { value: "2" }],
      );
      Assert.equals(
        Array.map(recorder.spans, (span) => span.name),
        [
          "caller",
          "QueryRunner.runQuery",
          "MutationRunner.runMutation",
          "ActionRunner.runAction",
          "QueryRunner.runQuery",
        ],
      );
      for (const span of recorder.spans.slice(1)) {
        Assert.strictEquals(Option.getOrThrow(span.parent), recorder.spans[0]);
        Assert.ok(span.status._tag === "Ended");
        Assert.isTrue(Exit.isSuccess(span.status.exit));
      }
    });

    yield* Test.test(
      "records RPC failure before caller recovery and preserves typed errors",
    )(function* () {
      const recorder = yield* makeRecorder;
      const invoke = Spy.make<NativeCall>(() =>
        Promise.reject(
          new ConvexError({ _tag: "OperationFailure", reason: "rejected" }),
        ),
      );
      const error = yield* Effect.gen(function* () {
        const services = yield* Layer.build(QueryRunner.layer(invoke));
        return yield* Effect.gen(function* () {
          const { runQuery } = yield* QueryRunner.QueryRunner;
          return yield* Effect.flip(runQuery(queryRef, { value: 2 }));
        }).pipe(Effect.provideContext(services));
      }).pipe(Effect.scoped, Effect.withTracer(recorder.tracer));

      Assert.instanceOf(error, OperationFailure);
      Assert.strictEquals(error.reason, "rejected");
      Assert.strictEquals(recorder.spans.length, 1);
      const span = recorder.spans[0];
      Assert.strictEquals(span.name, "QueryRunner.runQuery");
      Assert.ok(span.status._tag === "Ended");
      Assert.isTrue(Exit.isFailure(span.status.exit));
    });

    yield* Test.test(
      "traces complete database writes and keeps encoding and reads lazy",
    )(function* () {
      const recorder = yield* makeRecorder;
      const { writer, insert, replace, get } = makeNativeWriter();
      const insertEffect = writer.insert({ value: 2 });
      const patchEffect = writer.patch(noteId, { value: 3 });
      const replaceEffect = writer.replace(noteId, { value: 4 });

      Assert.strictEquals(Spy.calls(insert).length, 0);
      Assert.strictEquals(Spy.calls(replace).length, 0);
      Assert.strictEquals(Spy.calls(get).length, 0);
      Assert.equals(recorder.spans, []);

      yield* Effect.all(
        [insertEffect, patchEffect, replaceEffect, insertEffect],
        { concurrency: 1 },
      ).pipe(Effect.withTracer(recorder.tracer));

      deepStrictEqual(Spy.args(insert), [
        ["notes", { value: "2" }],
        ["notes", { value: "2" }],
      ]);
      deepStrictEqual(Spy.args(get), [[noteId]]);
      deepStrictEqual(Spy.args(replace), [
        [noteId, { value: "3" }],
        [noteId, { value: "4" }],
      ]);
      Assert.equals(
        Array.map(recorder.spans, (span) => span.name),
        [
          "DatabaseWriter.insert",
          "DatabaseWriter.patch",
          "DatabaseWriter.replace",
          "DatabaseWriter.insert",
        ],
      );
    });

    yield* Test.test("keeps document encoding failures inside the write span")(
      function* () {
        const recorder = yield* makeRecorder;
        const { writer, replace } = makeNativeWriter();
        const error = yield* writer
          .patch(noteId, { value: globalThis.Number.NaN })
          .pipe(Effect.flip, Effect.withTracer(recorder.tracer));

        Assert.instanceOf(error, Document.DocumentEncodeError);
        Assert.strictEquals(Spy.calls(replace).length, 0);
        Assert.strictEquals(recorder.spans.length, 1);
        const span = recorder.spans[0];
        Assert.strictEquals(span.name, "DatabaseWriter.patch");
        Assert.ok(span.status._tag === "Ended");
        Assert.isTrue(Exit.isFailure(span.status.exit));
      },
    );

    yield* Test.test(
      "traces pagination through decoding and preserves lazy filter execution",
    )(function* () {
      const recorder = yield* makeRecorder;
      const paginate = Spy.make<
        OrderedQuery_<ConvexDataModel["notes"]>["paginate"]
      >(() =>
        Promise.resolve({
          page: [{ _id: noteId, _creationTime: 1, value: "7" }],
          isDone: true,
          continueCursor: "done",
        }),
      );
      const filter = Spy.make<
        OrderedQuery_<ConvexDataModel["notes"]>["filter"]
      >(() => query);
      const query: OrderedQuery_<ConvexDataModel["notes"]> = {
        paginate,
        filter,
        collect: unexpectedOperation,
        first: unexpectedOperation,
        take: unexpectedOperation,
        unique: unexpectedOperation,
        [Symbol.asyncIterator]: unexpectedOperation,
      };

      const operation = OrderedQuery.make(query, notes);
      const options = { numItems: 1, cursor: null };
      const page = operation.paginate(options, predicate);

      Assert.strictEquals(Spy.calls(filter).length, 0);
      Assert.strictEquals(Spy.calls(paginate).length, 0);
      const results = yield* Effect.all([page, page], {
        concurrency: 1,
      }).pipe(Effect.withTracer(recorder.tracer));
      Assert.equals(results[0]?.page, [
        { _id: noteId, _creationTime: 1, value: 7 },
      ]);
      Assert.equals(results[1], results[0]);
      Assert.equals(Spy.args(filter), [[predicate], [predicate]]);
      Assert.equals(Spy.args(paginate), [[options], [options]]);
      Assert.equals(
        Array.map(recorder.spans, (span) => span.name),
        ["OrderedQuery.paginate", "OrderedQuery.paginate"],
      );
    });
  });
});
