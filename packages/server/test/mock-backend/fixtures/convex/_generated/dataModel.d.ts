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
      committedAt: bigint | import("convex/values").CommitTsPlaceholder;
      label: string;
      _id: Id<"commitLog">;
      _creationTime: number;
    };
    fieldPaths: "_creationTime" | "_id" | "committedAt" | "label";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_committedAt: ["committedAt", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  events: {
    document:
      | { a: string; kind: "a"; _id: Id<"events">; _creationTime: number }
      | { b: number; kind: "b"; _id: Id<"events">; _creationTime: number };
    fieldPaths: "_creationTime" | "_id" | "a" | "b" | "kind";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  notes: {
    document: {
      author?: { name: string; role: "admin" | "user" };
      embedding?: Array<number>;
      tag?: string;
      text: string;
      userId?: Id<"users">;
      _id: Id<"notes">;
      _creationTime: number;
    };
    fieldPaths:
      | "_creationTime"
      | "_id"
      | "author"
      | "author.name"
      | "author.role"
      | "embedding"
      | "tag"
      | "text"
      | "userId";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_role: ["author.role", "_creationTime"];
      by_text: ["text", "_creationTime"];
    };
    searchIndexes: {
      text: {
        searchField: "text";
        filterFields: "tag";
      };
    };
    vectorIndexes: {
      embedding: {
        vectorField: "embedding";
        dimensions: number;
        filterFields: "author.name" | "tag";
      };
    };
  };
  parcels: {
    document: {
      dimensions: string | { length?: number };
      label: string;
      _id: Id<"parcels">;
      _creationTime: number;
    };
    fieldPaths:
      "_creationTime" | "_id" | "dimensions" | "dimensions.length" | "label";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
      by_length: ["dimensions.length", "_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  tags: {
    document: any;
    fieldPaths: "";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
    };
    searchIndexes: {};
    vectorIndexes: {};
  };
  users: {
    document: { username: string; _id: Id<"users">; _creationTime: number };
    fieldPaths: "_creationTime" | "_id" | "username";
    indexes: {
      by_id: ["_id"];
      by_creation_time: ["_creationTime"];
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
