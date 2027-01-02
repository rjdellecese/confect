/// <reference types="vite/client" />

/**
 * Regression test for Effect's cooperative fiber yielding inside Convex's
 * query/mutation isolate, which bans `setTimeout` and has no `setImmediate`.
 * The fixture handlers run well past `MaxOpsBeforeYield` (2048) fiber
 * operations, forcing scheduler yields mid-handler; they only succeed if every
 * yield dispatches through the microtask queue rather than timer APIs.
 *
 * Use `Test.fn` with `convexTest` directly so the test runs outside an Effect
 * fiber. An outer fiber could resolve `globalThis.setImmediate` at dispatch
 * time while the timer ban is in effect.
 */

import { Assert, Test } from "effect/testing";
import { Ref } from "@confect/core";
import { convexTest } from "convex-test";
import convexSchema from "./fixtures/confect/_generated/convexSchema";
import refs from "./fixtures/confect/_generated/refs";

// Same module glob as TestConfect.ts.
const modules = import.meta.glob([
  "./fixtures/convex/**/*.ts",
  "./fixtures/convex/**/*.js",
  "!./fixtures/convex/**/*.*.*",
]);

// The fixtures sum 1..5000.
const expectedSum = (5000 * 5001) / 2;

const ban = (name: string) => () => {
  throw new Error(
    `Can't use ${name} in queries and mutations. Please consider using an action.`,
  );
};

/**
 * Simulate the Convex query/mutation isolate for the duration of `run`:
 * `setTimeout` throws Convex's error, and `setImmediate` (absent in the
 * isolate, so Effect's default scheduler would fall back to `setTimeout`)
 * throws too, so any timer use surfaces as a test failure. Effect resolves both
 * via `globalThis` property lookup at dispatch time, so swapping the properties
 * intercepts it.
 */
const withConvexIsolateTimers = <A>(run: () => Promise<A>): Promise<A> => {
  const { setTimeout, setImmediate } = globalThis;
  Object.assign(globalThis, {
    setTimeout: ban("setTimeout"),
    setImmediate: ban("setImmediate"),
  });
  return run().finally(() => {
    Object.assign(globalThis, { setTimeout, setImmediate });
  });
};

export default Test.root("schedulerIsolation")(function* () {
  yield* Test.suite("Effect scheduler inside the Convex isolate")(function* () {
    yield* Test.fn(
      "runs a query handler exceeding the fiber op budget without timers",
    )(() => {
      const t = convexTest(convexSchema, modules);
      return withConvexIsolateTimers(() =>
        t.query(
          Ref.getFunctionReference(refs.public.groups.scheduling.manyOpsQuery),
          {},
        ),
      ).then((result) => Assert.strictEquals(result, expectedSum));
    });

    yield* Test.fn(
      "runs a mutation handler exceeding the fiber op budget without timers",
    )(() => {
      const t = convexTest(convexSchema, modules);
      return withConvexIsolateTimers(() =>
        t.mutation(
          Ref.getFunctionReference(
            refs.public.groups.scheduling.manyOpsMutation,
          ),
          {},
        ),
      ).then((result) => Assert.strictEquals(result, expectedSum));
    });
  });
});
