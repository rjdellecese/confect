import type { GenericId } from "@confect/core/GenericId";
import type * as Effect from "effect/Effect";
import type { ScopedService } from "../DatabaseSchema";

type StorageResult<A, Owner extends string> =
  A extends Effect.Effect<infer Value, infer E, infer R>
    ? Effect.Effect<
        Value extends GenericId<"_storage">
          ? GenericId<"_storage", Owner>
          : Value,
        E,
        ScopedService<R, Owner>
      >
    : A;

export type ScopedStorage<Service, Owner extends string> = {
  [K in keyof Service]: Service[K] extends (...args: infer Args) => infer Result
    ? (
        ...args: Args extends [GenericId<"_storage">]
          ? [storageId: GenericId<"_storage", Owner>]
          : Args
      ) => StorageResult<Result, Owner>
    : StorageResult<Service[K], Owner>;
};
