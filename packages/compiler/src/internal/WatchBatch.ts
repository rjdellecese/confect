import type * as Source from "../Source.ts";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import type * as ConfectApp from "../ConfectApp";
import type * as Project from "../Project";
import type * as Bootstrap from "./Bootstrap";
import * as WatchInputs from "./WatchInputs";

/**
 * @internal
 */
export interface Declarations extends Omit<Project.Project, "groups"> {
  readonly groups: ReadonlyArray<
    Pick<Project.Group, "groupName" | "groupSpec">
  >;
}

/**
 * @internal
 */
export type Recovery = Data.TaggedEnum<{
  Unavailable: Record<never, never>;
  Unpaired: { readonly declarations: Declarations };
  Helpers: { readonly bootstrap: Bootstrap.Bootstrap<Declarations> };
}>;
const Recovery = Data.taggedEnum<Recovery>();

/**
 * @internal
 */
export interface Revision {
  readonly confectApp: ConfectApp.ConfectApp;
  readonly changedPaths: ReadonlyArray<Source.FileSystemPath>;
  readonly loaderOnlyPaths: ReadonlyArray<Source.FileSystemPath>;
}

/**
 * @internal
 */
export interface WatchBatch {
  readonly target: typeof Bootstrap.Target.Type;
  readonly inputs: WatchInputs.Recorder;
  readonly revision: Revision | undefined;
  readonly recovery: Effect.Effect<Recovery>;
  readonly recordUnpaired: (declarations: Declarations) => Effect.Effect<void>;
  readonly recordBootstrap: (
    bootstrap: Bootstrap.Bootstrap<Declarations>,
  ) => Effect.Effect<void>;
}

/**
 * @internal
 */
export const make = Effect.fnUntraced(function* (
  target: typeof Bootstrap.Target.Type,
  revision?: Revision,
): Effect.fn.Return<
  WatchBatch,
  never,
  Effect.Services<typeof WatchInputs.make>
> {
  const inputs = yield* WatchInputs.make;
  const recovery = yield* Ref.make<Recovery>(Recovery.Unavailable());
  return {
    target,
    inputs,
    revision,
    recovery: Ref.get(recovery),
    recordUnpaired: (declarations: Declarations) =>
      Ref.set(recovery, Recovery.Unpaired({ declarations })),
    recordBootstrap: (bootstrap: Bootstrap.Bootstrap<Declarations>) =>
      Ref.set(recovery, Recovery.Helpers({ bootstrap })),
  };
});

/**
 * @internal
 */
export const current = Context.Reference<WatchBatch | undefined>(
  "@confect/compiler/WatchBatch",
  { defaultValue: () => undefined },
);

/**
 * @internal
 */
export const bundleInputs = Effect.map(current, (batch) =>
  batch?.target === "Bundle" ? batch.inputs : undefined,
);

interface Attempt<Build> {
  readonly baseline: Effect.Effect<WatchInputs.WatchInputs>;
  readonly settledSnapshot: Effect.Effect<WatchInputs.WatchInputs>;
  readonly build: Option.Option<Build>;
}

/**
 * @internal
 */
export const evaluate = Effect.fnUntraced(function* <Build, Requirements>(
  batch: WatchBatch,
  previousInputs: WatchInputs.WatchInputs,
  prepare: Effect.Effect<Build, never, Requirements>,
): Effect.fn.Return<Attempt<Build>, never, Requirements> {
  const { snapshot } = batch.inputs;
  const build = yield* Effect.raceFirst(
    prepare.pipe(Effect.provideService(current, batch), Effect.asSome),
    WatchInputs.awaitChange(snapshot, previousInputs).pipe(
      Effect.as(Option.none()),
    ),
  );
  return {
    baseline: snapshot.pipe(
      Effect.map((inputs) => HashMap.union(inputs, previousInputs)),
    ),
    settledSnapshot: snapshot.pipe(
      Effect.map((inputs) => HashMap.union(previousInputs, inputs)),
    ),
    build:
      Option.isNone(build) ||
      (yield* WatchInputs.hasChanged(snapshot, previousInputs))
        ? Option.none<Build>()
        : build,
  };
});

type State = Data.TaggedEnum<{
  Initial: Record<never, never>;
  Settled: { readonly inputs: WatchInputs.WatchInputs };
  Superseded: { readonly inputs: WatchInputs.WatchInputs };
}>;
const State = Data.taggedEnum<State>();

const nextInputs = Match.typeTags<State>()({
  Initial: () => Effect.succeed(WatchInputs.empty),
  Settled: ({ inputs }) =>
    Effect.succeed(inputs).pipe(
      WatchInputs.awaitChange,
      Effect.andThen(WatchInputs.refreshAfterEdits(inputs)),
    ),
  Superseded: ({ inputs }) => WatchInputs.refreshAfterEdits(inputs),
});

/**
 * @internal
 */
export const watchBuilds = <
  Build,
  Failure,
  Requirements,
  WriteError = never,
  WriteRequirements = never,
>(
  build: Effect.Effect<Build, Failure, Requirements>,
  publish?: (
    build: Build,
  ) => Effect.Effect<unknown, WriteError, WriteRequirements>,
) =>
  Stream.unfold<
    State,
    Result.Result<Build, Failure | WriteError> | undefined,
    never,
    Requirements | WriteRequirements | FileSystem.FileSystem
  >(State.Initial(), (state) =>
    Effect.gen(function* () {
      const previousInputs = yield* nextInputs(state);
      const batch = yield* make("Bundle");
      const attempt = yield* evaluate(
        batch,
        previousInputs,
        Effect.result(build),
      );
      if (Option.isNone(attempt.build)) {
        return [
          undefined,
          State.Superseded({ inputs: yield* attempt.baseline }),
        ] as const;
      }
      const prepared = attempt.build.value;
      const result =
        publish !== undefined && Result.isSuccess(prepared)
          ? yield* publish(prepared.success).pipe(
              Effect.provideService(current, batch),
              Effect.as(prepared.success),
              Effect.result,
            )
          : prepared;
      if (
        publish !== undefined &&
        Result.isSuccess(prepared) &&
        (yield* WatchInputs.hasChanged(batch.inputs.snapshot))
      ) {
        return [
          undefined,
          State.Superseded({ inputs: yield* attempt.baseline }),
        ] as const;
      }
      const inputs = yield* Match.valueTags(result, {
        Success: () => batch.inputs.snapshot,
        Failure: () => attempt.settledSnapshot,
      });
      return [result, State.Settled({ inputs })] as const;
    }),
  ).pipe(Stream.filter(Predicate.isNotUndefined));
