import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Api from "./_generated/DeploymentApi.js";

// Convex reports these timestamps as int64 nanoseconds, which exceed the
// integers a JSON number parses to exactly. The generated schemas accept only
// safe integers, so the sync responses decode with these fields as bigints.
const Timestamp = Schema.BigInt.check(
  Schema.isBetweenBigInt({ minimum: -(2n ** 63n), maximum: 2n ** 63n - 1n }),
);
const oneOf = { mode: "oneOf" } as const;

/**
 * @internal
 */
export const DataSyncResponse = Schema.Struct({
  ...Api.DataSyncResponse.fields,
  // A data sync never ends: every page reports another one and its cursor.
  pagination: Schema.Struct({
    hasMore: Schema.Literal(true),
    nextCursor: Schema.String.check(Schema.isMinLength(1)),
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

type Tick = "ts" | "snapshotTs" | "syncedTs";

/**
 * @internal
 */
export const decode =
  <A>(shape: "page" | "active" | "list", schema: Schema.Decoder<A>) =>
  (body: string) =>
    Effect.gen(function* () {
      const sources = {
        ts: new WeakMap<object, string>(),
        snapshotTs: new WeakMap<object, string>(),
        syncedTs: new WeakMap<object, string>(),
      };
      const json = Schema.fromJsonString(Schema.Unknown, {
        reviver(
          this: Schema.JsonObject | Schema.JsonArray,
          key: string,
          value: unknown,
          context?: { source?: string },
        ) {
          if (
            (key === "ts" || key === "snapshotTs" || key === "syncedTs") &&
            typeof value === "number" &&
            context?.source !== undefined
          ) {
            sources[key].set(this, context.source);
          }
          return value;
        },
      });
      const response = yield* Schema.decodeEffect(json)(body);
      const restore = (holder: unknown, key: Tick) => {
        if (!Predicate.isObject(holder)) {
          return;
        }
        const source = sources[key].get(holder);
        if (source !== undefined && /^-?\d{1,19}$/.test(source)) {
          holder[key] = BigInt(source);
        }
      };
      if (Predicate.isObject(response)) {
        if (shape === "page") {
          restore(response.status, "snapshotTs");
          if (Array.isArray(response.values)) {
            for (const entry of response.values) {
              restore(entry, "ts");
            }
          }
        } else if (shape === "active") {
          restore(response.status, "syncedTs");
        } else if (Array.isArray(response.syncs)) {
          for (const sync of response.syncs) {
            if (Predicate.isObject(sync)) {
              restore(sync.status, "syncedTs");
            }
          }
        }
      }
      return yield* Schema.decodeUnknownEffect(schema)(response);
    });
