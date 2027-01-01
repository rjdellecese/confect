import type * as SyncId from "@confect/platform/SyncId";
import { expectTypeOf, it } from "@effect/vitest";

it("requires a data sync's ID to be branded", () => {
  expectTypeOf<string>().not.toExtend<SyncId.SyncId>();
});
