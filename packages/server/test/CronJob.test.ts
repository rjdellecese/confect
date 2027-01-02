import { Assert, Test } from "effect/testing";
import { FunctionSpec, Ref } from "@confect/core";
import * as Cron from "effect/Cron";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as CronJob from "@confect/server/CronJob";
import * as CronWindow from "@confect/server/CronWindow";

const makeMutationRef = (functionNamespace: string, name: string) =>
  Ref.make(
    functionNamespace,
    FunctionSpec.internalMutation({
      name,
      returns: () => Schema.Void,
    }),
  );

export default Test.root("CronJob")(function* () {
  yield* Test.suite("CronJob.make")(function* () {
    yield* Test.fn(
      "keeps window, ref and args identities without evaluating schemas",
    )(() => {
      const builds = { args: 0, returns: 0, error: 0 };
      const ref = Ref.make(
        "tasks",
        FunctionSpec.internalMutation({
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
      const schedule = CronWindow.daily({ hourUtc: 17 });
      const args = { count: 42 };
      const job = CronJob.make("count", schedule, ref, args);

      Assert.strictEquals(job.schedule, schedule);
      Assert.strictEquals(job.ref, ref);
      Assert.strictEquals(job.args, args);
      Assert.equals(builds, { args: 0, returns: 0, error: 0 });
    });

    yield* Test.fn("creates a CronJob with a Cron schedule")(() => {
      const ref = makeMutationRef("tasks", "cleanup");
      const cron = Cron.make({
        minutes: [0],
        hours: [4],
        days: [],
        months: [],
        weekdays: [],
      });

      const job = CronJob.make("cleanup", cron, ref);

      Assert.strictEquals(job.identifier, "cleanup");
      Assert.strictEquals(Cron.isCron(job.schedule), true);
      Assert.strictEquals(job.ref, ref);
      Assert.equals(job.args, {});
    });

    yield* Test.fn("creates a CronJob with a Duration schedule")(() => {
      const ref = makeMutationRef("health", "ping");
      const schedule = Duration.seconds(30);

      const job = CronJob.make("ping", schedule, ref);

      Assert.strictEquals(job.identifier, "ping");
      Assert.strictEquals(Duration.isDuration(job.schedule), true);
      Assert.strictEquals(job.ref, ref);
      Assert.equals(job.args, {});
    });
  });

  yield* Test.suite("CronJob.isCronJob")(function* () {
    yield* Test.fn("returns true for a CronJob")(() => {
      const ref = makeMutationRef("tasks", "cleanup");
      const job = CronJob.make("cleanup", Duration.seconds(10), ref);

      Assert.strictEquals(CronJob.isCronJob(job), true);
    });

    yield* Test.fn("returns false for a plain object")(() => {
      Assert.strictEquals(CronJob.isCronJob({ identifier: "x" }), false);
    });

    yield* Test.fn("returns false for null")(() => {
      Assert.strictEquals(CronJob.isCronJob(null), false);
    });

    yield* Test.fn("returns false for undefined")(() => {
      Assert.strictEquals(CronJob.isCronJob(undefined), false);
    });
  });
});
