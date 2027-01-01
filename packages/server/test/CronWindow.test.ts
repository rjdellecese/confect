import { Assert, Test } from "effect/testing";
import { deepStrictEqual } from "node:assert/strict";
import { expectTypeOf } from "expect-type";
import { format } from "node:util";
import * as CronWindow from "@confect/server/CronWindow";
import type { CronJob as ConvexCronJob } from "convex/server";
import * as Match from "effect/Match";

export default Test.root("CronWindow")(function* () {
  yield* Test.suite("CronWindow")(function* () {
    for (const [window, fields] of [
      [CronWindow.hourly(), { _tag: "Hourly" }],
      [CronWindow.daily({ hourUtc: 17 }), { _tag: "Daily", hourUtc: 17 }],
      [
        CronWindow.weekly({ dayOfWeek: "monday", hourUtc: 9 }),
        { _tag: "Weekly", dayOfWeek: "monday", hourUtc: 9 },
      ],
      [
        CronWindow.monthly({ day: 1, hourUtc: 0 }),
        { _tag: "Monthly", day: 1, hourUtc: 0 },
      ],
    ] as const) {
      yield* Test.fn(
        `owns a calendar window with Confect field names: ${format("%j", window)}`,
      )(() => {
        Assert.strictEquals(CronWindow.isCronWindow(window), true);
        Assert.strictEquals(window[CronWindow.TypeId], CronWindow.TypeId);
        deepStrictEqual({ ...window }, fields);
        Assert.notHasProperty(window, "minuteUTC");
        Assert.notHasProperty(window, "hourUTC");
        Assert.notHasProperty(window, "type");
      });
    }

    yield* Test.fn("does not recognize unowned records")(() => {
      for (const value of [
        null,
        undefined,
        {},
        { type: "hourly" },
        { _tag: "Hourly" },
      ]) {
        Assert.strictEquals(CronWindow.isCronWindow(value), false);
      }
    });

    yield* Test.fn("preserves input options and only constructs window fields")(
      () => {
        const options = { hourUtc: 17, minuteUTC: 23, hourUTC: 4 };
        const window = CronWindow.daily(options);
        Assert.equals(options, { hourUtc: 17, minuteUTC: 23, hourUTC: 4 });
        deepStrictEqual({ ...window }, { _tag: "Daily", hourUtc: 17 });
        Assert.notStrictEquals(CronWindow.hourly(), CronWindow.hourly());
      },
    );

    yield* Test.fn("supports exhaustive Effect tag matching and narrowing")(
      () => {
        const describeWindow = Match.type<CronWindow.CronWindow>().pipe(
          Match.tag("Hourly", (window) => {
            expectTypeOf(window._tag).toEqualTypeOf<"Hourly">();
            expectTypeOf(window).not.toHaveProperty("hourUtc");
            return "hourly";
          }),
          Match.tag("Daily", (window) => {
            expectTypeOf(window._tag).toEqualTypeOf<"Daily">();
            expectTypeOf(window.hourUtc).toEqualTypeOf<number>();
            return `daily ${window.hourUtc}`;
          }),
          Match.tag("Weekly", (window) => {
            expectTypeOf(window._tag).toEqualTypeOf<"Weekly">();
            expectTypeOf(window.dayOfWeek).toEqualTypeOf<
              Parameters<typeof CronWindow.weekly>[0]["dayOfWeek"]
            >();
            return `weekly ${window.dayOfWeek} ${window.hourUtc}`;
          }),
          Match.tag("Monthly", (window) => {
            expectTypeOf(window._tag).toEqualTypeOf<"Monthly">();
            expectTypeOf(window.day).toEqualTypeOf<number>();
            return `monthly ${window.day} ${window.hourUtc}`;
          }),
          Match.exhaustive,
        );
        Assert.strictEquals(describeWindow(CronWindow.hourly()), "hourly");
        Assert.strictEquals(
          describeWindow(CronWindow.daily({ hourUtc: 17 })),
          "daily 17",
        );
        Assert.strictEquals(
          describeWindow(
            CronWindow.weekly({ dayOfWeek: "monday", hourUtc: 9 }),
          ),
          "weekly monday 9",
        );
        Assert.strictEquals(
          describeWindow(CronWindow.monthly({ day: 1, hourUtc: 0 })),
          "monthly 1 0",
        );
      },
    );

    yield* Test.fn(
      "retains native calendar constraints without exposing native casing",
    )(() => {
      expectTypeOf(CronWindow.hourly).parameters.toEqualTypeOf<[]>();
      expectTypeOf(CronWindow.daily).parameter(0).toEqualTypeOf<{
        readonly hourUtc: number;
      }>();
      expectTypeOf(CronWindow.weekly).parameter(0).toEqualTypeOf<{
        readonly hourUtc: number;
        readonly dayOfWeek: Extract<
          ConvexCronJob["schedule"],
          { type: "weekly" }
        >["dayOfWeek"];
      }>();
      expectTypeOf(CronWindow.monthly).parameter(0).toEqualTypeOf<{
        readonly hourUtc: number;
        readonly day: number;
      }>();
      expectTypeOf<{ type: "hourly" }>().not.toExtend<CronWindow.CronWindow>();
      expectTypeOf<{ _tag: "Hourly" }>().not.toExtend<CronWindow.CronWindow>();
      expectTypeOf<CronWindow.CronWindow>().not.toHaveProperty("type");
      expectTypeOf<"Monday">().not.toExtend<
        Parameters<typeof CronWindow.weekly>[0]["dayOfWeek"]
      >();
      expectTypeOf<typeof CronWindow>().not.toHaveProperty("make");
    });
  });
});
