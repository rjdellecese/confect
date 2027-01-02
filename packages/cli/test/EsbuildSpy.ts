import * as Effect from "effect/Effect";
import { Spy } from "effect/testing";
import * as esbuild from "esbuild";

type Build = (options: esbuild.BuildOptions) => Promise<esbuild.BuildResult>;
type Context = (options: esbuild.BuildOptions) => Promise<esbuild.BuildContext>;

export let build: Build = esbuild.build;
export let context: Context = esbuild.context;

export const observeBuild = (implementation: Build = esbuild.build) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      build = Spy.make(implementation);
      return build;
    }),
    () =>
      Effect.sync(() => {
        build = esbuild.build;
      }),
  );

export const observeContext = (implementation: Context) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      context = Spy.make(implementation);
      return context;
    }),
    () =>
      Effect.sync(() => {
        context = esbuild.context;
      }),
  );
