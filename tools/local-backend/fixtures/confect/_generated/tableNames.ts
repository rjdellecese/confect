/**
 * Names of the application's declared tables, excluding Convex system tables. Use
 * this list in test setup to supply table names without importing their schemas.
 *
 * @category constants
 */
export default ["commitLog", "httpVectors", "pagedItems", "queryStreamNotes", "receipts", "transactionNotes"] as const;
