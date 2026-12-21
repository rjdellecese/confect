import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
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
  readonly changedPaths: ReadonlyArray<string>;
  readonly loaderOnlyPaths: ReadonlyArray<string>;
}

/**
 * @internal
 */
export interface WatchBatch {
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
  revision: Revision | undefined,
): Effect.fn.Return<
  WatchBatch,
  never,
  Effect.Services<typeof WatchInputs.make>
> {
  const inputs = yield* WatchInputs.make;
  const recovery = yield* Ref.make<Recovery>(Recovery.Unavailable());
  return {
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
