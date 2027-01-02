import * as Bundler from "@confect/cli/Bundler";
import * as Effect from "effect/Effect";
import { Spy } from "effect/testing";

export {
  bundleWorkspacePlugin,
  check,
  directlyImports,
  importersOfPackage,
  resolveModule,
} from "@confect/cli/Bundler";

export let bundle = Bundler.bundle;
export let withBatch = Bundler.withBatch;

export const observeBundle = (implementation = Bundler.bundle) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      bundle = Spy.make(implementation);
      return bundle;
    }),
    () =>
      Effect.sync(() => {
        bundle = Bundler.bundle;
      }),
  );

export const disableBatching = Effect.acquireRelease(
  Effect.sync(() => {
    withBatch = (_entries, effect) => effect;
  }),
  () =>
    Effect.sync(() => {
      withBatch = Bundler.withBatch;
    }),
);
