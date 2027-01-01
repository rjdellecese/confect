import type * as SyncId from "@confect/platform/SyncId";
import type * as UsageLimitId from "@confect/platform/UsageLimitId";
import { expectTypeOf, it } from "@effect/vitest";

it("brands a usage limit's ID apart from a data sync's", () => {
  expectTypeOf<UsageLimitId.UsageLimitId>().not.toExtend<SyncId.SyncId>();
  expectTypeOf<string>().not.toExtend<UsageLimitId.UsageLimitId>();
});
