import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as HashSet from "effect/HashSet";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import { Kind } from "./EntryPoint";
import type { Declaration, OptionalFile } from "./EntryPoint";
import type { ImplModulePath } from "./ImplModulePath";
import type { GenerationSnapshot } from "./GenerationSnapshot";

export type Work = Data.TaggedEnum<{
  None: object;
  Reconcile: object;
  Full: object;
  Impls: { readonly paths: Array.NonEmptyReadonlyArray<ImplModulePath> };
  Declarations: {
    readonly entries: Array.NonEmptyReadonlyArray<Declaration>;
    readonly paths: ReadonlyArray<ImplModulePath>;
  };
}>;
export const Work = Data.taggedEnum<Work>();

export interface Pending {
  readonly work: Work;
  readonly optional: HashSet.HashSet<OptionalFile>;
}

export const empty: Pending = { work: Work.None(), optional: HashSet.empty() };
export const isDirty = (pending: Pending): boolean =>
  !Work.$is("None")(pending.work) || !HashSet.isEmpty(pending.optional);
export const full = (pending: Pending): Pending => ({
  ...pending,
  work: Work.Full(),
});

export const reconcile = (pending: Pending): Pending => ({
  ...pending,
  work: Work.$is("None")(pending.work) ? Work.Reconcile() : pending.work,
});

export const add = (
  pending: Pending,
  entries: ReadonlyArray<Kind>,
  forceFull: boolean = false,
): Pending => {
  const next = Array.reduce(
    entries,
    {
      needsFull: forceFull || Work.$is("Full")(pending.work),
      needsReconcile: Work.$is("Reconcile")(pending.work),
      paths: Work.$match(pending.work, {
        None: () => HashSet.empty<ImplModulePath>(),
        Reconcile: () => HashSet.empty<ImplModulePath>(),
        Full: () => HashSet.empty<ImplModulePath>(),
        Impls: ({ paths }) => HashSet.fromIterable(paths),
        Declarations: ({ paths }) => HashSet.fromIterable(paths),
      }),
      declarations: Work.$match(pending.work, {
        None: () => HashMap.empty<string, Declaration>(),
        Reconcile: () => HashMap.empty<string, Declaration>(),
        Full: () => HashMap.empty<string, Declaration>(),
        Impls: () => HashMap.empty<string, Declaration>(),
        Declarations: ({ entries: declarations }) =>
          HashMap.fromIterable(
            Array.map(
              declarations,
              (entry) =>
                [`${entry._tag}:${entry.relativePath}`, entry] as const,
            ),
          ),
      }),
      optional: pending.optional,
    },
    (state, entry) =>
      Match.value(entry).pipe(
        Match.tag("Impl", ({ relativePath }) => ({
          ...state,
          paths: HashSet.add(state.paths, relativePath),
        })),
        Match.tag("Http", "Crons", "Auth", ({ _tag }) => ({
          ...state,
          optional: HashSet.add(state.optional, _tag),
        })),
        Match.tag("Spec", "Table", (declaration) => ({
          ...state,
          declarations: HashMap.set(
            state.declarations,
            `${declaration._tag}:${declaration.relativePath}`,
            declaration,
          ),
        })),
        Match.tag("RootDependencies", () => ({
          ...state,
          needsReconcile: true,
        })),
        Match.tag("Config", () => ({
          ...state,
          needsFull: true,
        })),
        Match.exhaustive,
      ),
  );
  const impls = Array.fromIterable(next.paths);
  const declarations = next.declarations.pipe(
    HashMap.values,
    Array.fromIterable,
  );
  return {
    work: next.needsFull
      ? Work.Full()
      : Array.isReadonlyArrayNonEmpty(declarations)
        ? Work.Declarations({ entries: declarations, paths: impls })
        : Array.isReadonlyArrayNonEmpty(impls)
          ? Work.Impls({ paths: impls })
          : next.needsReconcile
            ? Work.Reconcile()
            : Work.None(),
    optional: next.optional,
  };
};

export type Phase = Data.TaggedEnum<{
  Bootstrapping: object;
  NeedsFullSync: object;
  Incremental: {
    readonly failed: ReadonlyArray<Kind>;
    readonly snapshot: GenerationSnapshot;
  };
}>;
export const Phase = Data.taggedEnum<Phase>();

export type Outcome = Data.TaggedEnum<{
  Succeeded: { readonly snapshot: GenerationSnapshot };
  GenerationFailed: object;
  UpdateFailed: {
    readonly snapshot: GenerationSnapshot;
    readonly declarations: Array.NonEmptyReadonlyArray<Declaration>;
    readonly paths: ReadonlyArray<ImplModulePath>;
  };
  ReconciliationFailed: object;
  ValidationFailed: {
    readonly snapshot: GenerationSnapshot;
    readonly paths: Array.NonEmptyReadonlyArray<ImplModulePath>;
  };
}>;
export const Outcome = Data.taggedEnum<Outcome>();

const impls = (paths: ReadonlyArray<ImplModulePath>): ReadonlyArray<Kind> =>
  Array.map(paths, (relativePath) => Kind.Impl({ relativePath }));

export const transition = (outcome: Outcome): Phase =>
  Outcome.$match(outcome, {
    Succeeded: ({ snapshot }) => Phase.Incremental({ snapshot, failed: [] }),
    GenerationFailed: () => Phase.NeedsFullSync(),
    UpdateFailed: ({ snapshot, declarations, paths }) =>
      Phase.Incremental({
        snapshot,
        failed: [...declarations, ...impls(paths)],
      }),
    ReconciliationFailed: () => Phase.NeedsFullSync(),
    ValidationFailed: ({ snapshot, paths }) =>
      Phase.Incremental({ snapshot, failed: impls(paths) }),
  });

export const shouldRetry = (phase: Phase, outcome: Outcome): boolean =>
  Phase.$is("Bootstrapping")(phase) && Outcome.$is("GenerationFailed")(outcome);

export const needsDeploymentNotification = (phase: Phase): boolean =>
  Phase.$match(phase, {
    Bootstrapping: () => true,
    NeedsFullSync: () => true,
    Incremental: ({ failed }) => Array.isReadonlyArrayNonEmpty(failed),
  });

export type Operation = Data.TaggedEnum<{
  Generate: object;
  Validate: {
    readonly snapshot: GenerationSnapshot;
    readonly paths: ReadonlyArray<ImplModulePath>;
  };
  Update: {
    readonly snapshot: GenerationSnapshot;
    readonly declarations: Array.NonEmptyReadonlyArray<Declaration>;
    readonly paths: ReadonlyArray<ImplModulePath>;
  };
}>;
export const Operation = Data.taggedEnum<Operation>();

export const plan = (phase: Phase, pending: Pending): Operation =>
  Phase.$match(phase, {
    Bootstrapping: () => Operation.Generate(),
    NeedsFullSync: () => Operation.Generate(),
    Incremental: ({ snapshot, failed }) =>
      Work.$match(add(pending, failed).work, {
        Full: () => Operation.Generate(),
        None: () => Operation.Validate({ snapshot, paths: [] }),
        Reconcile: () => Operation.Validate({ snapshot, paths: [] }),
        Impls: ({ paths }) => Operation.Validate({ snapshot, paths }),
        Declarations: ({ entries, paths }) =>
          Operation.Update({ snapshot, declarations: entries, paths }),
      }),
  });
