import { Assert, Test } from "effect/testing";
import * as SyncState from "@confect/cli/SyncState";
import * as EntryPoint from "@confect/cli/EntryPoint";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import * as HashSet from "effect/HashSet";
import * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import * as Result from "effect/Result";
import { SpecModulePath } from "@confect/cli/SpecModulePath";
import { TableModulePath } from "@confect/cli/TableModulePath";

const validated = (phase: SyncState.Phase, pending: SyncState.Pending) => {
  const operation = SyncState.plan(phase, pending);
  return SyncState.Operation.$is("Generate")(operation) ? [] : operation.paths;
};

export default Test.root("SyncState")(function* () {
  yield* Test.fn(
    "requires deployment notification only for bootstrap and recovery",
  )(() => {
    const snapshot = Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([]));
    Assert.strictEquals(
      SyncState.needsDeploymentNotification(SyncState.Phase.Bootstrapping()),
      true,
    );
    Assert.strictEquals(
      SyncState.needsDeploymentNotification(SyncState.Phase.NeedsFullSync()),
      true,
    );
    Assert.strictEquals(
      SyncState.needsDeploymentNotification(
        SyncState.Phase.Incremental({
          snapshot,
          failed: [
            EntryPoint.Kind.Impl({
              relativePath: ImplModulePath.make("notes.impl.ts"),
            }),
          ],
        }),
      ),
      true,
    );
    Assert.strictEquals(
      SyncState.needsDeploymentNotification(
        SyncState.transition(SyncState.Outcome.Succeeded({ snapshot })),
      ),
      false,
    );
  });

  yield* Test.fn(
    "transitions successful operations to incremental work with no failed implementations",
  )(() => {
    const snapshot = Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([]));
    const next = SyncState.transition(
      SyncState.Outcome.Succeeded({ snapshot }),
    );
    Assert.ok(SyncState.Phase.$is("Incremental")(next));
    Assert.strictEquals(next.snapshot, snapshot);
    Assert.equals(next.failed, []);
  });

  yield* Test.fn(
    "preserves snapshot and failed paths after implementation validation fails",
  )(() => {
    const snapshot = Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([]));
    const first = ImplModulePath.make("first.impl.ts");
    const second = ImplModulePath.make("second.impl.ts");
    const next = SyncState.transition(
      SyncState.Outcome.ValidationFailed({
        snapshot,
        paths: [first, second],
      }),
    );
    Assert.ok(SyncState.Phase.$is("Incremental")(next));
    Assert.strictEquals(next.snapshot, snapshot);
    Assert.equals(next.failed, [
      EntryPoint.Kind.Impl({ relativePath: first }),
      EntryPoint.Kind.Impl({ relativePath: second }),
    ]);
  });

  for (const outcome of [
    SyncState.Outcome.GenerationFailed(),
    SyncState.Outcome.ReconciliationFailed(),
  ]) {
    yield* Test.fn(`requires full synchronization after ${outcome._tag}`)(
      () => {
        Assert.equals(
          SyncState.transition(outcome),
          SyncState.Phase.NeedsFullSync(),
        );
      },
    );
  }

  yield* Test.fn("automatically retries only failed bootstrap generation")(
    () => {
      const snapshot = Result.getOrThrow(
        GenerationSnapshot.fromLoadedLeaves([]),
      );
      const outcomes = [
        SyncState.Outcome.Succeeded({ snapshot }),
        SyncState.Outcome.ReconciliationFailed(),
        SyncState.Outcome.ValidationFailed({
          snapshot,
          paths: [ImplModulePath.make("notes.impl.ts")],
        }),
      ];
      const bootstrapping = SyncState.Phase.Bootstrapping();
      Assert.strictEquals(
        SyncState.shouldRetry(
          bootstrapping,
          SyncState.Outcome.GenerationFailed(),
        ),
        true,
      );
      for (const outcome of outcomes) {
        Assert.strictEquals(
          SyncState.shouldRetry(bootstrapping, outcome),
          false,
        );
      }
      for (const phase of [
        SyncState.Phase.NeedsFullSync(),
        SyncState.Phase.Incremental({
          snapshot,
          failed: [],
        }),
      ]) {
        for (const outcome of [
          ...outcomes,
          SyncState.Outcome.GenerationFailed(),
        ]) {
          Assert.strictEquals(SyncState.shouldRetry(phase, outcome), false);
        }
      }
    },
  );

  for (const entry of [EntryPoint.Kind.Config()]) {
    yield* Test.fn(`requests full generation for ${entry._tag} entries`)(() => {
      const optional = SyncState.add(SyncState.empty, [
        EntryPoint.Kind.Http({ relativePath: "http.ts" }),
        EntryPoint.Kind.Crons({ relativePath: "crons.ts" }),
        EntryPoint.Kind.Auth({ relativePath: "auth.ts" }),
      ]);
      const pending = SyncState.add(optional, [entry]);
      Assert.strictEquals(pending.work._tag, "Full");
      Assert.equals(pending.optional, HashSet.make("Http", "Crons", "Auth"));
      Assert.strictEquals(optional.work._tag, "None");
      Assert.strictEquals(SyncState.isDirty(optional), true);
      Assert.strictEquals(SyncState.isDirty(SyncState.empty), false);
    });
  }

  for (const relativePath of [
    "dependencies.ts",
    "dependencies.query.ts",
    "dependencies.mutation.ts",
    "dependencies.action.ts",
    "dependencies.nodeAction.ts",
  ] as const) {
    yield* Test.fn(
      `reconciles the root dependencies entry ${relativePath} without requesting generation or optional outputs`,
    )(() => {
      const rootDependencies = EntryPoint.Kind.RootDependencies({
        relativePath,
      });
      const pending = SyncState.add(SyncState.empty, [rootDependencies]);
      Assert.strictEquals(pending.work._tag, "Reconcile");
      Assert.strictEquals(HashSet.size(pending.optional), 0);
      Assert.strictEquals(SyncState.isDirty(pending), true);
      const implementation = ImplModulePath.make("notes.impl.ts");
      const coalesced = SyncState.add(pending, [
        EntryPoint.Kind.Impl({ relativePath: implementation }),
        rootDependencies,
      ]);
      Assert.equals(
        coalesced.work,
        SyncState.Work.Impls({ paths: [implementation] }),
      );
      Assert.strictEquals(
        SyncState.add(SyncState.full(SyncState.empty), [rootDependencies]).work
          ._tag,
        "Full",
      );
    });
  }

  yield* Test.fn(
    "coalesces implementation work without mutating earlier requests",
  )(() => {
    const first = ImplModulePath.make("first.impl.ts");
    const second = ImplModulePath.make("second.impl.ts");
    const pending = SyncState.add(SyncState.empty, [
      EntryPoint.Kind.Impl({ relativePath: first }),
    ]);
    const next = SyncState.add(pending, [
      EntryPoint.Kind.Impl({ relativePath: first }),
      EntryPoint.Kind.Impl({ relativePath: second }),
    ]);
    Assert.ok(pending.work._tag === "Impls");
    Assert.ok(next.work._tag === "Impls");
    Assert.equals(pending.work.paths, [first]);
    Assert.strictEquals(next.work.paths.length, 2);
    Assert.containsAll(next.work.paths, [first, second]);
    Assert.strictEquals(SyncState.empty.work._tag, "None");
  });

  yield* Test.fn(
    "reconciles recovered observations without losing required generation or failed implementations",
  )(() => {
    const pending = SyncState.reconcile(SyncState.empty);
    Assert.strictEquals(pending.work._tag, "Reconcile");
    Assert.strictEquals(SyncState.isDirty(pending), true);
    Assert.equals(SyncState.add(pending, []), pending);
    Assert.strictEquals(SyncState.empty.work._tag, "None");
    for (const phase of [
      SyncState.Phase.Bootstrapping(),
      SyncState.Phase.NeedsFullSync(),
    ]) {
      Assert.strictEquals(SyncState.plan(phase, pending)._tag, "Generate");
    }
    const snapshot = Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([]));
    const phase = SyncState.Phase.Incremental({
      snapshot,
      failed: [],
    });
    Assert.equals(
      SyncState.plan(phase, pending),
      SyncState.Operation.Validate({ snapshot, paths: [] }),
    );
    const failed = ImplModulePath.make("failed.impl.ts");
    Assert.equals(
      validated(
        SyncState.Phase.Incremental({
          snapshot,
          failed: [EntryPoint.Kind.Impl({ relativePath: failed })],
        }),
        pending,
      ),
      [failed],
    );
    for (const work of [
      SyncState.full(SyncState.empty),
      SyncState.add(SyncState.empty, [
        EntryPoint.Kind.Impl({ relativePath: failed }),
      ]),
      SyncState.add(SyncState.empty, [
        EntryPoint.Kind.Spec({
          relativePath: SpecModulePath.make("notes.spec.ts"),
        }),
      ]),
    ]) {
      Assert.equals(SyncState.reconcile(work), work);
    }
    const optional = EntryPoint.Kind.Http({ relativePath: "http.ts" });
    Assert.strictEquals(
      SyncState.add(pending, [optional]).work._tag,
      "Reconcile",
    );
    Assert.strictEquals(
      HashSet.has(SyncState.add(pending, [optional]).optional, "Http"),
      true,
    );
    Assert.strictEquals(
      SyncState.add(pending, [EntryPoint.Kind.Impl({ relativePath: failed })])
        .work._tag,
      "Impls",
    );
  });

  yield* Test.fn(
    "full work subsumes impl work but preserves independent optional cleanup",
  )(() => {
    const pending = SyncState.add(SyncState.empty, [
      EntryPoint.Kind.Http({ relativePath: "http.ts" }),
      EntryPoint.Kind.Impl({
        relativePath: ImplModulePath.make("notes.impl.ts"),
      }),
    ]);
    const full = SyncState.add(pending, [EntryPoint.Kind.Config()]);
    Assert.strictEquals(full.work._tag, "Full");
    Assert.strictEquals(HashSet.has(full.optional, "Http"), true);
    Assert.strictEquals(
      SyncState.add(full, [
        EntryPoint.Kind.Impl({
          relativePath: ImplModulePath.make("other.impl.ts"),
        }),
      ]).work._tag,
      "Full",
    );
    Assert.strictEquals(pending.work._tag, "Impls");
  });

  yield* Test.fn(
    "requires full generation until bootstrap or full-sync recovery succeeds",
  )(() => {
    Assert.strictEquals(
      SyncState.Operation.$is("Generate")(
        SyncState.plan(SyncState.Phase.Bootstrapping(), SyncState.empty),
      ),
      true,
    );
    Assert.strictEquals(
      SyncState.Operation.$is("Generate")(
        SyncState.plan(SyncState.Phase.NeedsFullSync(), SyncState.empty),
      ),
      true,
    );
    const incremental = SyncState.Phase.Incremental({
      failed: [],
      snapshot: Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([])),
    });
    Assert.strictEquals(
      SyncState.plan(incremental, SyncState.empty)._tag,
      "Validate",
    );
    Assert.strictEquals(
      SyncState.Operation.$is("Generate")(
        SyncState.plan(incremental, SyncState.full(SyncState.empty)),
      ),
      true,
    );
  });

  yield* Test.fn("revalidates failed implementations alongside new work")(
    () => {
      const first = ImplModulePath.make("first.impl.ts");
      const second = ImplModulePath.make("second.impl.ts");
      const phase = SyncState.Phase.Incremental({
        failed: [EntryPoint.Kind.Impl({ relativePath: first })],
        snapshot: Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([])),
      });
      const pending = SyncState.add(SyncState.empty, [
        EntryPoint.Kind.Impl({ relativePath: second }),
      ]);
      Assert.containsAll(validated(phase, pending), [first, second]);
      Assert.equals(validated(phase, SyncState.empty), [first]);
      Assert.strictEquals(
        SyncState.isDirty(
          SyncState.add(SyncState.empty, [
            EntryPoint.Kind.Auth({ relativePath: "auth.ts" }),
          ]),
        ),
        true,
      );
    },
  );

  yield* Test.fn(
    "coalesces dependency-aware declarations and impls without mutating previous work",
  )(() => {
    const spec = EntryPoint.Kind.Spec({
      relativePath: SpecModulePath.make("notes.spec.ts"),
    });
    const table = EntryPoint.Kind.Table({
      relativePath: TableModulePath.make("tables/notes.ts"),
    });
    const impl = ImplModulePath.make("notes.impl.ts");
    const first = SyncState.add(SyncState.empty, [spec]);
    const pending = SyncState.add(first, [
      spec,
      table,
      EntryPoint.Kind.Impl({ relativePath: impl }),
      EntryPoint.Kind.Http({ relativePath: "http.ts" }),
    ]);
    Assert.ok(SyncState.Work.$is("Declarations")(first.work));
    Assert.ok(SyncState.Work.$is("Declarations")(pending.work));
    Assert.equals(first.work.entries, [spec]);
    Assert.strictEquals(pending.work.entries.length, 2);
    Assert.containsAll(pending.work.entries, [spec, table]);
    Assert.equals(pending.work.paths, [impl]);
    Assert.strictEquals(HashSet.has(pending.optional, "Http"), true);
    const ready = SyncState.Phase.Incremental({
      failed: [],
      snapshot: Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([])),
    });
    const operation = SyncState.plan(ready, pending);
    Assert.ok(SyncState.Operation.$is("Update")(operation));
    Assert.equals(operation.declarations, pending.work.entries);
    Assert.strictEquals(operation.snapshot, ready.snapshot);
    Assert.equals(operation.paths, [impl]);
    Assert.equals(validated(ready, pending), [impl]);
    Assert.strictEquals(SyncState.full(pending).work._tag, "Full");
    Assert.strictEquals(
      SyncState.add(SyncState.full(pending), [spec]).work._tag,
      "Full",
    );
    Assert.strictEquals(SyncState.add(pending, [], true).work._tag, "Full");
  });

  yield* Test.fn(
    "keeps the snapshot after a failed update and retries its declarations with later work",
  )(() => {
    const snapshot = Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves([]));
    const spec = EntryPoint.Kind.Spec({
      relativePath: SpecModulePath.make("notes.spec.ts"),
    });
    const impl = ImplModulePath.make("notes.impl.ts");
    const next = SyncState.transition(
      SyncState.Outcome.UpdateFailed({
        snapshot,
        declarations: [spec],
        paths: [impl],
      }),
    );
    Assert.ok(SyncState.Phase.$is("Incremental")(next));
    Assert.strictEquals(SyncState.needsDeploymentNotification(next), true);
    Assert.equals(
      SyncState.plan(next, SyncState.empty),
      SyncState.Operation.Update({
        snapshot,
        declarations: [spec],
        paths: [impl],
      }),
    );
  });
});
