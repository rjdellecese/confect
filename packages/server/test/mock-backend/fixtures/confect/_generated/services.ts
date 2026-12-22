import type * as DataModel from "@confect/server/DataModel";
import type { Docs } from "./docs";
import type schema from "./schema";
import * as AuthModule from "@confect/server/Auth";
import * as MutationAuthModule from "@confect/server/MutationAuth";
import * as ExecutionMetadataModule from "@confect/server/ExecutionMetadata";
import * as RequestMetadataModule from "@confect/server/RequestMetadata";
import * as TransactionMetadataModule from "@confect/server/TransactionMetadata";
import * as SchedulerModule from "@confect/server/Scheduler";
import * as StorageModule from "@confect/server/Storage";
import * as StorageReaderModule from "@confect/server/StorageReader";
import * as StorageWriterModule from "@confect/server/StorageWriter";
import * as StorageActionWriterModule from "@confect/server/StorageActionWriter";
import * as QueryTransactionContextModule from "@confect/server/QueryTransactionContext";
import * as MutationTransactionContextModule from "@confect/server/MutationTransactionContext";
import * as QueryRunnerModule from "@confect/server/QueryRunner";
import * as MutationRunnerModule from "@confect/server/MutationRunner";
import * as ActionRunnerModule from "@confect/server/ActionRunner";
import * as DatabaseReaderModule from "@confect/server/DatabaseReader";
import * as DatabaseWriterModule from "@confect/server/DatabaseWriter";
import * as DocumentIdsModule from "@confect/server/DocumentIds";
import * as VectorSearchModule from "@confect/server/VectorSearch";
import * as QueryCtxModule from "@confect/server/QueryCtx";
import * as MutationCtxModule from "@confect/server/MutationCtx";
import * as ActionCtxModule from "@confect/server/ActionCtx";

/** Service tag for Auth. */
export const Auth = AuthModule.Auth;
/** Effect requirement for Auth. */
export type Auth = typeof Auth.Identifier;
/** Service tag for MutationAuth. */
export const MutationAuth = MutationAuthModule.MutationAuth;
/** Effect requirement for MutationAuth. */
export type MutationAuth = typeof MutationAuth.Identifier;
/** Service tag for ExecutionMetadata. */
export const ExecutionMetadata = ExecutionMetadataModule.ExecutionMetadata;
/** Effect requirement for ExecutionMetadata. */
export type ExecutionMetadata = typeof ExecutionMetadata.Identifier;
/** Service tag for RequestMetadata. */
export const RequestMetadata = RequestMetadataModule.RequestMetadata;
/** Effect requirement for RequestMetadata. */
export type RequestMetadata = typeof RequestMetadata.Identifier;
/** Service tag for TransactionMetadata. */
export const TransactionMetadata = TransactionMetadataModule.TransactionMetadata;
/** Effect requirement for TransactionMetadata. */
export type TransactionMetadata = typeof TransactionMetadata.Identifier;
/** Service tag for Scheduler. */
export const Scheduler = SchedulerModule.Scheduler;
/** Effect requirement for Scheduler. */
export type Scheduler = typeof Scheduler.Identifier;
/** Service tag for Storage. */
export const Storage = StorageModule.Storage;
/** Effect requirement for Storage. */
export type Storage = typeof Storage.Identifier;
/** Service tag for StorageReader. */
export const StorageReader = StorageReaderModule.StorageReader;
/** Effect requirement for StorageReader. */
export type StorageReader = typeof StorageReader.Identifier;
/** Service tag for StorageWriter. */
export const StorageWriter = StorageWriterModule.StorageWriter;
/** Effect requirement for StorageWriter. */
export type StorageWriter = typeof StorageWriter.Identifier;
/** Service tag for StorageActionWriter. */
export const StorageActionWriter = StorageActionWriterModule.StorageActionWriter;
/** Effect requirement for StorageActionWriter. */
export type StorageActionWriter = typeof StorageActionWriter.Identifier;
/** Service tag for QueryTransactionContext. */
export const QueryTransactionContext = QueryTransactionContextModule.QueryTransactionContext;
/** Effect requirement for QueryTransactionContext. */
export type QueryTransactionContext = typeof QueryTransactionContext.Identifier;
/** Service tag for MutationTransactionContext. */
export const MutationTransactionContext = MutationTransactionContextModule.MutationTransactionContext;
/** Effect requirement for MutationTransactionContext. */
export type MutationTransactionContext = typeof MutationTransactionContext.Identifier;
/** Service tag for QueryRunner. */
export const QueryRunner = QueryRunnerModule.QueryRunner;
/** Effect requirement for QueryRunner. */
export type QueryRunner = typeof QueryRunner.Identifier;
/** Service tag for MutationRunner. */
export const MutationRunner = MutationRunnerModule.MutationRunner;
/** Effect requirement for MutationRunner. */
export type MutationRunner = typeof MutationRunner.Identifier;
/** Service tag for ActionRunner. */
export const ActionRunner = ActionRunnerModule.ActionRunner;
/** Effect requirement for ActionRunner. */
export type ActionRunner = typeof ActionRunner.Identifier;
/** Service tag for DatabaseReader specialized to this database. */
export const DatabaseReader: DatabaseReaderModule.DatabaseReaderTag<typeof schema, Docs> = DatabaseReaderModule.DatabaseReader<typeof schema, Docs>();
/** Effect requirement for DatabaseReader. */
export type DatabaseReader = typeof DatabaseReader.Identifier;
/** Service tag for DatabaseWriter specialized to this database. */
export const DatabaseWriter: DatabaseWriterModule.DatabaseWriterTag<typeof schema, Docs> = DatabaseWriterModule.DatabaseWriter<typeof schema, Docs>();
/** Effect requirement for DatabaseWriter. */
export type DatabaseWriter = typeof DatabaseWriter.Identifier;
/** Service tag for DocumentIds specialized to this database. */
export const DocumentIds: DocumentIdsModule.DocumentIdsTag<typeof schema> = DocumentIdsModule.DocumentIds<typeof schema>();
/** Effect requirement for DocumentIds. */
export type DocumentIds = typeof DocumentIds.Identifier;
/** Service tag for VectorSearch specialized to this database. */
export const VectorSearch: VectorSearchModule.VectorSearchTag<DataModel.FromDatabaseSchema<typeof schema>> = VectorSearchModule.VectorSearch<DataModel.FromDatabaseSchema<typeof schema>>();
/** Effect requirement for VectorSearch. */
export type VectorSearch = typeof VectorSearch.Identifier;
/** Service tag for QueryCtx specialized to this database. */
export const QueryCtx: QueryCtxModule.QueryCtxTag<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>> = QueryCtxModule.QueryCtx<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>>();
/** Effect requirement for QueryCtx. */
export type QueryCtx = typeof QueryCtx.Identifier;
/** Service tag for MutationCtx specialized to this database. */
export const MutationCtx: MutationCtxModule.MutationCtxTag<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>> = MutationCtxModule.MutationCtx<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>>();
/** Effect requirement for MutationCtx. */
export type MutationCtx = typeof MutationCtx.Identifier;
/** Service tag for ActionCtx specialized to this database. */
export const ActionCtx: ActionCtxModule.ActionCtxTag<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>> = ActionCtxModule.ActionCtx<DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<typeof schema>>>();
/** Effect requirement for ActionCtx. */
export type ActionCtx = typeof ActionCtx.Identifier;
