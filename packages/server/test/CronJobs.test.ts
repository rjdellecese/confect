import { Assert, Test } from "effect/testing";
import { deepStrictEqual, throws as assertThrows } from "node:assert/strict";
import * as Result from "effect/Result";
import * as Record from "effect/Record";
import { FunctionSpec, Ref } from "@confect/core";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { convexDeploymentExport } from "./convexDeploymentExport";
import * as CronJob from "@confect/server/CronJob";
import * as CronJobs from "@confect/server/CronJobs";
import * as CronWindow from "@confect/server/CronWindow";

const utc = DateTime.zoneMakeNamedUnsafe("UTC");
const etcUtc = DateTime.zoneMakeNamedUnsafe("Etc/UTC");
const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York");

export default Test.root("CronJobs")(function* () {
  yield* Test.suite("cronToConvexCronString")(function* () {
    yield* Test.fn("daily at 4:00 UTC")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [4],
        days: [],
        months: [],
        weekdays: [],
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "0 4 * * *");
    });

    yield* Test.fn("every minute")(() => {
      const cron = Cron.make({
        minutes: [],
        hours: [],
        days: [],
        months: [],
        weekdays: [],
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "* * * * *");
    });

    yield* Test.fn("every 15 minutes roundtrips")(() => {
      const cron = Cron.parseUnsafe("*/15 * * * *");
      Assert.strictEquals(
        CronJobs.cronToConvexCronString(cron),
        "0,15,30,45 * * * *",
      );
    });

    yield* Test.fn("specific weekdays")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [1, 3, 5],
      });

      Assert.strictEquals(
        CronJobs.cronToConvexCronString(cron),
        "0 9 * * 1,3,5",
      );
    });

    yield* Test.fn("complex multi-field schedule")(() => {
      const cron = Cron.make({
        minutes: [0, 30],
        hours: [8, 12, 18],
        days: [1, 15],
        months: [1, 6],
        weekdays: [],
      });

      Assert.strictEquals(
        CronJobs.cronToConvexCronString(cron),
        "0,30 8,12,18 1,15 1,6 *",
      );
    });

    yield* Test.fn("sorts unsorted set values")(() => {
      const cron = Cron.make({
        minutes: [45, 15, 30, 0],
        hours: [18, 6, 12],
        days: [],
        months: [],
        weekdays: [5, 1, 3],
      });

      Assert.strictEquals(
        CronJobs.cronToConvexCronString(cron),
        "0,15,30,45 6,12,18 * * 1,3,5",
      );
    });

    yield* Test.fn("throws on non-default seconds (single non-zero)")(() => {
      const cron = Cron.make({
        seconds: [30],
        minutes: [0],
        hours: [],
        days: [],
        months: [],
        weekdays: [],
      });

      assertThrows(() => CronJobs.cronToConvexCronString(cron), {
        name: "Error",
        message: `Convex cron expressions do not support a seconds field. The seconds field must be the default {0}. Sub-minute scheduling is supported only by interval schedules defined using a Duration.`,
      });
    });

    yield* Test.fn("throws on non-default seconds (multiple values)")(() => {
      const cron = Cron.make({
        seconds: [0, 30],
        minutes: [0],
        hours: [],
        days: [],
        months: [],
        weekdays: [],
      });

      assertThrows(() => CronJobs.cronToConvexCronString(cron), {
        name: "Error",
        message: `Convex cron expressions do not support a seconds field. The seconds field must be the default {0}. Sub-minute scheduling is supported only by interval schedules defined using a Duration.`,
      });
    });

    yield* Test.fn("does not throw when seconds is the default {0}")(() => {
      const cron = Cron.make({
        seconds: [0],
        minutes: [0],
        hours: [12],
        days: [],
        months: [],
        weekdays: [],
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "0 12 * * *");
    });

    yield* Test.fn("accepts an explicit UTC offset time zone")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [],
        tz: DateTime.zoneMakeOffset(0),
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "0 9 * * *");
    });

    yield* Test.fn("accepts a named UTC time zone")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [],
        tz: utc,
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "0 9 * * *");
    });

    yield* Test.fn("accepts a named Etc/UTC time zone")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [],
        tz: etcUtc,
      });

      Assert.strictEquals(CronJobs.cronToConvexCronString(cron), "0 9 * * *");
    });

    yield* Test.fn("throws on a non-UTC named time zone")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [],
        tz: newYork,
      });

      assertThrows(() => CronJobs.cronToConvexCronString(cron), {
        name: "Error",
        message: `Convex cron expressions are always evaluated in UTC, but this cron specifies the time zone "America/New_York". Either omit the timezone or specify UTC.`,
      });
    });

    yield* Test.fn("throws on a non-zero offset time zone")(() => {
      const cron = Cron.make({
        minutes: [0],
        hours: [9],
        days: [],
        months: [],
        weekdays: [],
        tz: DateTime.zoneMakeOffset(3 * 60 * 60 * 1000),
      });

      assertThrows(() => CronJobs.cronToConvexCronString(cron), {
        name: "Error",
        message: `Convex cron expressions are always evaluated in UTC, but this cron specifies the time zone "+03:00". Either omit the timezone or specify UTC.`,
      });
    });
  });

  yield* Test.suite("durationToConvexIntervalSchedule")(function* () {
    yield* Test.fn("converts seconds to interval seconds")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.seconds(30)),
        {
          type: "interval",
          seconds: 30,
        },
      );
    });

    yield* Test.fn("converts minutes to interval minutes")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.minutes(5)),
        {
          type: "interval",
          minutes: 5,
        },
      );
    });

    yield* Test.fn("converts hours to interval hours")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.hours(2)),
        {
          type: "interval",
          hours: 2,
        },
      );
    });

    yield* Test.fn("prefers hours when evenly divisible")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.seconds(3600)),
        {
          type: "interval",
          hours: 1,
        },
      );
    });

    yield* Test.fn("prefers minutes over seconds when evenly divisible")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.seconds(120)),
        {
          type: "interval",
          minutes: 2,
        },
      );
    });

    yield* Test.fn("falls back to seconds when not divisible by minutes")(
      () => {
        Assert.equals(
          CronJobs.durationToConvexIntervalSchedule(Duration.seconds(45)),
          {
            type: "interval",
            seconds: 45,
          },
        );
      },
    );

    yield* Test.fn("handles large hour values")(() => {
      Assert.equals(
        CronJobs.durationToConvexIntervalSchedule(Duration.hours(720)),
        {
          type: "interval",
          hours: 720,
        },
      );
    });

    yield* Test.fn("throws on zero duration")(() => {
      assertThrows(
        () => CronJobs.durationToConvexIntervalSchedule(Duration.seconds(0)),
        { name: "Error", message: `Interval must be a positive duration.` },
      );
    });

    yield* Test.fn("throws on sub-second duration")(() => {
      assertThrows(
        () => CronJobs.durationToConvexIntervalSchedule(Duration.millis(500)),
        {
          name: "Error",
          message: `Interval must be a whole number of seconds, minutes, or hours.`,
        },
      );
    });
  });

  yield* Test.suite("CronJobs.make")(function* () {
    yield* Test.fn("produces an empty CronJobs")(() => {
      const jobs = CronJobs.make();

      Assert.strictEquals(CronJobs.isCronJobs(jobs), true);
      Assert.equals(jobs.cronJobs, {});
      Assert.equals(jobs.convexCronJobs.crons, {});
    });
  });

  yield* Test.suite("CronJobs.add")(function* () {
    yield* Test.fn(
      "exports all four windows without minute keys alongside explicit schedules",
    )(() => {
      const builds = { args: 0, returns: 0, error: 0 };
      const ref = Ref.make(
        "tasks/nested",
        FunctionSpec.internalAction({
          name: "count",
          args: () => {
            builds.args++;
            return { count: Schema.FiniteFromString };
          },
          returns: () => {
            builds.returns++;
            return Schema.Void;
          },
          error: () => {
            builds.error++;
            return Schema.String;
          },
        }),
      );
      const args = { count: 42 };
      const options = { dayOfWeek: "monday", hourUtc: 9 } as const;
      const weekly = CronWindow.weekly(options);
      const empty = CronJobs.make();
      const hourly = empty.add(
        CronJob.make("hourly", CronWindow.hourly(), ref, args),
      );
      const jobs = hourly
        .add(
          CronJob.make("daily", CronWindow.daily({ hourUtc: 17 }), ref, args),
        )
        .add(CronJob.make("weekly", weekly, ref, args))
        .add(
          CronJob.make(
            "monthly",
            CronWindow.monthly({ day: 1, hourUtc: 0 }),
            ref,
            args,
          ),
        )
        .add(
          CronJob.make("explicit", Cron.parseUnsafe("23 17 * * *"), ref, args),
        )
        .add(CronJob.make("interval", Duration.hours(1), ref, args));
      const expectedSchedules = {
        hourly: { type: "hourly" },
        daily: { type: "daily", hourUTC: 17 },
        weekly: { type: "weekly", dayOfWeek: "monday", hourUTC: 9 },
        monthly: { type: "monthly", day: 1, hourUTC: 0 },
        explicit: { type: "cron", cron: "23 17 * * *" },
        interval: { type: "interval", hours: 1 },
      } as const;
      for (const [identifier, schedule] of Record.toEntries(
        expectedSchedules,
      )) {
        const exported = jobs.convexCronJobs.crons[identifier];
        Assert.equals(exported, {
          name: "tasks/nested:count",
          args: [{ count: "42" }],
          schedule,
        });
        Assert.notHasProperty(exported.schedule, "minuteUTC");
        Assert.notHasProperty(exported.schedule, "hourUtc");
        Assert.notHasProperty(exported.schedule, "_tag");
      }
      Assert.equals(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          convexDeploymentExport(jobs.convexCronJobs, "export"),
        ).pipe(Result.getOrThrow),
        jobs.convexCronJobs.crons,
      );
      Assert.equals(builds, { args: 1, returns: 0, error: 0 });
      Assert.equals(empty.cronJobs, {});
      Assert.equals(empty.convexCronJobs.crons, {});
      Assert.equals(Record.keys(hourly.cronJobs), ["hourly"]);
      Assert.equals(Record.keys(hourly.convexCronJobs.crons), ["hourly"]);
      Assert.strictEquals(jobs.cronJobs.weekly.schedule, weekly);
      deepStrictEqual(
        { ...weekly },
        {
          _tag: "Weekly",
          dayOfWeek: "monday",
          hourUtc: 9,
        },
      );
      Assert.equals(options, { dayOfWeek: "monday", hourUtc: 9 });
      Assert.equals(args, { count: 42 });
    });

    yield* Test.fn(
      "exports distinct function references and default arguments when chaining jobs",
    )(() => {
      const ref = Ref.make(
        "sessions",
        FunctionSpec.internalMutation({
          name: "clearStale",
          returns: () => Schema.Void,
        }),
      );
      const cron = Cron.make({
        minutes: [0],
        hours: [],
        days: [],
        months: [],
        weekdays: [],
      });
      const cronJob = CronJob.make("clear sessions", cron, ref);

      const ping = CronJob.make(
        "ping",
        Duration.seconds(30),
        Ref.make(
          "health",
          FunctionSpec.internalAction({
            name: "ping",
            returns: () => Schema.Void,
          }),
        ),
      );
      const result = CronJobs.make().add(cronJob).add(ping);

      Assert.equals(result.cronJobs, { "clear sessions": cronJob, ping });
      Assert.strictEquals(
        CronJob.isCronJob(result.cronJobs["clear sessions"]),
        true,
      );
      Assert.strictEquals(CronJob.isCronJob(result.cronJobs.ping), true);
      Assert.equals(result.convexCronJobs.crons, {
        "clear sessions": {
          name: "sessions:clearStale",
          args: [{}],
          schedule: { type: "cron", cron: "0 * * * *" },
        },
        ping: {
          name: "health:ping",
          args: [{}],
          schedule: { type: "interval", seconds: 30 },
        },
      });
    });
  });
});
