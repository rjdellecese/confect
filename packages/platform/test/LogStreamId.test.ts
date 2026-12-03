import * as LogStreamId from "@confect/platform/LogStreamId";
import { expect, expectTypeOf, it } from "@effect/vitest";

it("brands each log stream type's ID separately", () => {
  const webhook = LogStreamId.LogStreamId("webhook").make("hook");
  expect(webhook).toBe("hook");
  expectTypeOf(webhook).toEqualTypeOf<LogStreamId.LogStreamId<"webhook">>();
  expectTypeOf(webhook).toExtend<LogStreamId.LogStreamId>();
  expectTypeOf(webhook).not.toExtend<LogStreamId.LogStreamId<"datadog">>();
  expect(LogStreamId.LogStreamId("s3Export")).not.toBe(
    LogStreamId.LogStreamId("datadog"),
  );
});
