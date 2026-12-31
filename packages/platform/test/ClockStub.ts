import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

/**
 * Makes a clock whose sleeps return at once and record their delays in
 * milliseconds, so a retrying operation finishes without advancing time.
 */
export const recordDelays = TestClock.testClockWith((clock) =>
  Effect.gen(function* () {
    const recorded = yield* Ref.make<ReadonlyArray<number>>([]);
    const skipDelays = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.provideService(effect, Clock.Clock, {
        ...clock,
        sleep: (duration) =>
          Ref.update(recorded, (delays) => [
            ...delays,
            Duration.toMillis(duration),
          ]),
      });
    return { delays: Ref.get(recorded), skipDelays };
  }),
);

/**
 * Runs `effect` on the test clock and offers each delay to `delays` as the
 * sleep starts, so a test can advance the clock by exactly that delay.
 */
export const announceDelays =
  (delays: Queue.Enqueue<Duration.Duration>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    TestClock.testClockWith((clock) =>
      Effect.provideService(effect, Clock.Clock, {
        ...clock,
        sleep: (duration) =>
          Queue.offer(delays, duration).pipe(
            Effect.andThen(clock.sleep(duration)),
          ),
      }),
    );
