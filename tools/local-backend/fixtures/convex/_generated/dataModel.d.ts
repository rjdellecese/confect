/* eslint-disable */
/**
 * Generated data model types.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  DocumentByName,
  TableNamesInDataModel,
  SystemTableNames,
  AnyDataModel,
} from "convex/server";
import type { GenericId } from "convex/values";

/**
 * A type describing your Convex data model.
 *
 * This type includes information about what tables you have, the type of
 * documents stored in those tables, and the indexes defined on them.
 *
 * This type is used to parameterize methods like `queryGeneric` and
 * `mutationGeneric` to make them type-safe.
 */

export type DataModel = {
  commitLog: {
    document: {
      caseId: string;
      committedAt: bigint | import("convex/values").CommitTsPlaceholder;
      label: string;
      _id: Id<"commitLog">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "caseId" | "committedAt" | "label";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_caseId_and_committedAt: ["caseId", "committedAt", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  httpVectors: {
    document: {
      caseId: string;
      embedding: Array<number>;
      _id: Id<"httpVectors">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "caseId" | "embedding";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {
      embedding: {
        vectorField: "embedding";
        dimensions: number;
        filterFields: "caseId";
      };
    };
  };
  pagedItems: {
    document: {
      caseId: string;
      rank: number;
      _id: Id<"pagedItems">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "caseId" | "rank";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_caseId_rank: ["caseId", "rank", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  queryStreamNotes: {
    document: {
      caseId: string;
      constructor?: number;
      label: string;
      _id: Id<"queryStreamNotes">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "caseId" | "constructor" | "label";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_caseId_and_constructor: ["caseId", "constructor", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  transactionNotes: {
    document: {
      caseId: string;
      value: string;
      _id: Id<"transactionNotes">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "caseId" | "value";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_caseId: ["caseId", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
};

/**
 * The names of all of your Convex tables.
 */
export type TableNames = TableNamesInDataModel<DataModel>;

/**
 * The type of a document stored in Convex.
 *
 * @typeParam TableName - A string literal type of the table name (like "users").
 */
export type Doc<TableName extends TableNames> = DocumentByName<
  DataModel,
  TableName
>;

/**
 * An identifier for a document in Convex.
 *
 * Convex documents are uniquely identified by their `Id`, which is accessible
 * on the `_id` field. To learn more, see [Document IDs](https://docs.convex.dev/using/document-ids).
 *
 * Documents can be loaded using `db.get(tableName, id)` in query and mutation functions.
 *
 * IDs are just strings at runtime, but this type can be used to distinguish them from other
 * strings when type checking.
 *
 * @typeParam TableName - A string literal type of the table name (like "users").
 */
export type Id<TableName extends TableNames | SystemTableNames> =
  GenericId<TableName>;
