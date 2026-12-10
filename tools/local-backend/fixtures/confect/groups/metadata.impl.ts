import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import refs from "../_generated/refs";
import { FunctionImpl, GroupImpl, MiddlewareImpl } from "../_generated/server";
import {
  DatabaseWriter,
  ExecutionMetadata,
  MutationRunner,
  QueryRunner,
  RequestMetadata,
  TransactionMetadata,
} from "../_generated/services";
import transactionNotesTable from "../_generated/tables/transactionNotes";
import metadataSpec, { ObserveExecution } from "./metadata.spec";

const readExecution = Effect.gen(function* () {
  const execution = yield* ExecutionMetadata;
  const fn = yield* execution.getFunction();
  const deployment = yield* execution.getDeployment();
  return {
    functionName: fn.name,
    functionType: fn.type,
    deploymentName: deployment.name,
  };
});

const readRequest = Effect.gen(function* () {
  const request = yield* RequestMetadata;
  const info = yield* request.get();
  return {
    requestId: info.requestId,
    ip: info.ip,
    scheduledFunctionId: info.scheduledFunctionId,
  };
});

const queryMetadata = FunctionImpl.make(metadataSpec, "queryMetadata", () =>
  Effect.gen(function* () {
    const execution = yield* readExecution;
    const transaction = yield* TransactionMetadata;
    const metrics = yield* transaction.metrics;
    return {
      ...execution,
      remainingReads: metrics.documentsRead.remaining,
      snapshotTs: yield* transaction.snapshotTimestamp,
      repeatedSnapshotTs: yield* transaction.snapshotTimestamp,
    };
  }),
);

const mutationMetadata = FunctionImpl.make(
  metadataSpec,
  "mutationMetadata",
  () =>
    Effect.gen(function* () {
      const execution = yield* readExecution;
      const request = yield* readRequest;
      const transaction = yield* TransactionMetadata;
      const queries = yield* QueryRunner;
      const mutations = yield* MutationRunner;
      const snapshotTs = yield* transaction.snapshotTimestamp;
      const nestedQuery = yield* queries.runQuery(
        refs.public.groups.metadata.queryMetadata,
      );
      const staleQuery = yield* queries.runQuery(
        refs.public.groups.metadata.queryMetadata,
        {},
        { useStaleSnapshot: true },
      );
      const nestedMutation = yield* mutations.runMutation(
        refs.internal.groups.metadata.snapshotMutation,
      );
      const metrics = yield* transaction.metrics;
      return {
        ...execution,
        ...request,
        remainingWrites: metrics.documentsWritten.remaining,
        snapshotTs,
        repeatedSnapshotTs: yield* transaction.snapshotTimestamp,
        nestedQueryTs: nestedQuery.snapshotTs,
        staleQueryTs: staleQuery.snapshotTs,
        nestedMutationTs: nestedMutation.before,
        nestedMutationAfterWriteTs: nestedMutation.after,
      };
    }).pipe(Effect.orDie),
);

const snapshotMutation = FunctionImpl.make(
  metadataSpec,
  "snapshotMutation",
  () =>
    Effect.gen(function* () {
      const transaction = yield* TransactionMetadata;
      const writer = yield* DatabaseWriter;
      const before = yield* transaction.snapshotTimestamp;
      yield* writer
        .table(transactionNotesTable)
        .insert({ caseId: "snapshot-metadata", value: "pending" });
      return { before, after: yield* transaction.snapshotTimestamp };
    }).pipe(Effect.orDie),
);

const actionMetadata = FunctionImpl.make(metadataSpec, "actionMetadata", () =>
  Effect.gen(function* () {
    return { ...(yield* readExecution), ...(yield* readRequest) };
  }),
);

const observeExecution = MiddlewareImpl.make(ObserveExecution, (handler) =>
  Effect.gen(function* () {
    const execution = yield* ExecutionMetadata;
    yield* execution.getFunction();
    return yield* handler;
  }),
);

export default GroupImpl.make(metadataSpec).pipe(
  Layer.provide(queryMetadata),
  Layer.provide(mutationMetadata),
  Layer.provide(snapshotMutation),
  Layer.provide(actionMetadata),
  Layer.provide(observeExecution),
  GroupImpl.finalize,
);
