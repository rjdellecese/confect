import * as GenericId from "@confect/core/GenericId";
import type { SystemTableNames } from "convex/server";
import type tableNames from "./tableNames";

/** Application table names, excluding system tables. */
export type TableNames = (typeof tableNames)[number];
/** Document ID branded with its application or system table name. */
export type Id<TableName extends TableNames | SystemTableNames> = GenericId.GenericId<TableName>;
/** Creates an ID schema without loading a table or checking document existence. */
export const Id = <const TableName extends TableNames | SystemTableNames>(tableName: TableName) =>
  GenericId.GenericId(tableName);
