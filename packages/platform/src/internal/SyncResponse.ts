import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Api from "./_generated/DeploymentApi.js";

// Convex reports these timestamps as int64 nanoseconds, which exceed the
// integers a JSON number parses to exactly. The generated schemas accept only
// safe integers, so the sync responses decode with these fields as bigints.
const Timestamp = Schema.BigInt.check(
  Schema.isBetweenBigInt({ minimum: -(2n ** 63n), maximum: 2n ** 63n - 1n }),
).pipe(Schema.brand("@confect/platform/SyncTimestamp"));
const oneOf = { mode: "oneOf" } as const;

/**
 * @internal
 */
export const DataSyncResponse = Schema.Struct({
  ...Api.DataSyncResponse.fields,
  // A data sync never ends: every page reports another one and its cursor.
  pagination: Schema.Struct({
    hasMore: Schema.Literal(true),
    nextCursor: Api.SyncCursor.check(Schema.isMinLength(1)),
  }),
  status: Schema.Union(
    [
      Api.DataSyncSnapshotting,
      Schema.Struct({ ...Api.DataSyncStale.fields, snapshotTs: Timestamp }),
      Schema.Struct({ ...Api.DataSyncUpToDate.fields, snapshotTs: Timestamp }),
    ],
    oneOf,
  ),
  values: Schema.Array(
    Schema.Struct({ ...Api.DataSyncValue.fields, ts: Timestamp }),
  ),
});

/**
 * @internal
 */
export const ActiveDataSync = Schema.Struct({
  ...Api.ActiveDataSync.fields,
  status: Schema.Union(
    [
      Api.ActiveDataSyncSnapshotting,
      Schema.Struct({ ...Api.ActiveDataSyncStale.fields, syncedTs: Timestamp }),
      Schema.Struct({
        ...Api.ActiveDataSyncUpToDate.fields,
        syncedTs: Timestamp,
      }),
    ],
    oneOf,
  ),
});

/**
 * @internal
 */
export const ListActiveSyncsResponse = Schema.Struct({
  ...Api.ListActiveSyncsResponse.fields,
  syncs: Schema.Array(ActiveDataSync),
});

const documentNumbers = (value: unknown): Schema.Json => {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (Array.isArray(value)) {
    return Array.map(value, documentNumbers);
  }
  if (Predicate.isObject(value)) {
    return Record.map(value, documentNumbers);
  }
  return typeof value === "boolean" ||
    typeof value === "string" ||
    typeof value === "number"
    ? value
    : null;
};

const revisionJson = Schema.fromJsonString(Schema.Unknown, {
  reviver(key: string, value: unknown, context?: { source?: string }) {
    if (
      (key === "ts" || key === "snapshotTs" || key === "syncedTs") &&
      typeof value === "number" &&
      context?.source !== undefined &&
      /^-?\d{1,19}$/.test(context.source)
    ) {
      return BigInt(context.source);
    }
    return value;
  },
});

/**
 * @internal
 */
export const decode =
  <A>(schema: Schema.Decoder<A>) =>
  (body: string) =>
    Schema.decodeEffect(revisionJson)(body).pipe(
      Effect.map((response) =>
        Predicate.isObject(response) && Array.isArray(response.values)
          ? {
              ...response,
              values: Array.map(response.values, (entry: unknown) =>
                Predicate.isObject(entry)
                  ? { ...entry, value: documentNumbers(entry.value) }
                  : entry,
              ),
            }
          : response,
      ),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    );
