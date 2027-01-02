import assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as WatchBuild from "@confect/cli/WatchBuild";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import type * as esbuild from "esbuild";
import type * as WatchGraph from "@confect/cli/WatchGraph";

const crypto = Digest.Digest.of({
  digest: () => Effect.succeed(new Uint8Array([1, 2])),
  digestHex: () => Effect.succeed("0102"),
});
const result = (): esbuild.BuildResult => ({
  errors: [],
  warnings: [],
  mangleCache: undefined,
  metafile: { inputs: {}, outputs: {} },
  outputFiles: [
    {
      path: "out.js",
      contents: new Uint8Array([3]),
      hash: "hash",
      text: "output",
    },
  ],
});

const snapshot = (
  fingerprints: WatchBuild.Fingerprints,
  graph: WatchGraph.WatchGraph = HashMap.empty(),
  outputHash = "output",
): WatchBuild.State =>
  WatchBuild.State.Succeeded({
    snapshot: { fingerprints, graph, outputHash, unstable: HashSet.empty() },
    warnings: [],
  });

const successfulOutcome = WatchBuild.Outcome.Succeeded({
  snapshot: {
    unstable: HashSet.empty(),
    fingerprints: HashMap.empty(),
    graph: HashMap.empty(),
    outputHash: "output",
  },
  warnings: [],
});

const request = (progress: WatchBuild.Progress) =>
  WatchBuild.request(progress, WatchBuild.makeRequestId());

const failedBuild = (inputs: WatchBuild.Fingerprints) =>
  WatchBuild.Outcome.Failed({
    unstable: HashSet.empty(),
    fingerprints: inputs,
    failures: [WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" })],
    warnings: [],
  });

export default Test.root("WatchBuild")(function* () {
  yield* Test.suite({
    label: "runtime services",
    shared: NodeCrypto.layerDigest,
  })(function* () {
    yield* Test.test(
      "fingerprints inputs and outputs with the Node SHA-256 service",
    )(function* () {
      const digest = yield* Digest.Digest;
      const contents = new TextEncoder().encode("abc");
      const expected =
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
      const input = {
        ...result(),
        outputFiles: [{ path: "out.js", contents, hash: "hash", text: "abc" }],
      };
      const capture = {
        ...WatchBuild.emptyCapture,
        fingerprints: HashMap.make(["input.ts", expected]),
      };
      const outcome = yield* WatchBuild.parse(
        input,
        capture,
        (file) => file,
        digest,
      );
      Assert.ok(outcome._tag === "Succeeded");
      Assert.strictEquals(outcome.snapshot.outputHash, expected);
      const actual = yield* WatchBuild.verifyInputs(
        outcome.snapshot,
        FileSystem.makeNoop({ readFile: () => Effect.succeed(contents) }),
        digest,
      );
      Assert.strictEquals(actual, true);
      Assert.equals(contents, new TextEncoder().encode("abc"));
    });
  });

  yield* Test.fn(
    "combines configuration snapshots without losing shared-helper dependents",
  )(() => {
    const first = WatchBuild.Outcome.Succeeded({
      snapshot: {
        unstable: HashSet.empty(),
        fingerprints: HashMap.make(
          ["shared.ts", "shared"],
          ["first.ts", "first"],
        ),
        graph: HashMap.make(["shared.ts", HashSet.make("first.ts")]),
        outputHash: "first",
      },
      warnings: [],
    });
    const second = WatchBuild.Outcome.Succeeded({
      snapshot: {
        unstable: HashSet.empty(),
        fingerprints: HashMap.make(
          ["shared.ts", "shared"],
          ["second.ts", "second"],
        ),
        graph: HashMap.make(["shared.ts", HashSet.make("second.ts")]),
        outputHash: "second",
      },
      warnings: [],
    });
    const combined = WatchBuild.combine([first, second]);
    Assert.ok(combined._tag === "Succeeded");
    Assert.strictEquals(
      Equal.equals(
        HashMap.get(combined.snapshot.graph, "shared.ts"),
        Option.some(HashSet.make("first.ts", "second.ts")),
      ),
      true,
    );
    Assert.strictEquals(HashMap.size(combined.snapshot.fingerprints), 3);
    Assert.strictEquals(combined.snapshot.outputHash, "first:second");
    Assert.equals(
      HashMap.get(first.snapshot.graph, "shared.ts"),
      Option.some(HashSet.make("first.ts")),
    );
  });

  yield* Test.fn(
    "retains failed configuration groups beside successful groups",
  )(() => {
    const failed = WatchBuild.Outcome.Failed({
      unstable: HashSet.empty(),
      fingerprints: HashMap.make(["broken.ts", "broken"]),
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    });
    Assert.equals(WatchBuild.combine([failed, successfulOutcome]), failed);
    Assert.equals(WatchBuild.combine([successfulOutcome, failed]), failed);
  });

  yield* Test.test(
    "checks captured inputs against current files without changing the snapshot",
  )(function* () {
    const captured = {
      unstable: HashSet.empty(),
      fingerprints: HashMap.make(["input.ts", "0102"]),
      graph: HashMap.empty<string, HashSet.HashSet<string>>(),
      outputHash: "output",
    };
    const fs = FileSystem.makeNoop({
      readFile: () => Effect.succeed(new Uint8Array([1, 2])),
    });
    const hashing = Digest.Digest.of({
      ...crypto,
      digest: (_algorithm, contents) => Effect.succeed(contents),
    });
    const actual2 = yield* WatchBuild.verifyInputs(captured, fs, hashing);
    Assert.strictEquals(actual2, true);
    const actual3 = yield* WatchBuild.verifyInputs(
      captured,
      FileSystem.makeNoop({
        readFile: () => Effect.succeed(new Uint8Array([3])),
      }),
      hashing,
    );
    Assert.strictEquals(actual3, false);
    Assert.equals(captured.fingerprints, HashMap.make(["input.ts", "0102"]));
  });

  yield* Test.test(
    "fingerprints inputs again after the build and records the ones that changed",
  )(function* () {
    const capture = {
      ...WatchBuild.emptyCapture,
      fingerprints: HashMap.make(
        ["stable.ts", "0102"],
        ["edited.ts", "0102"],
        ["removed.ts", "0102"],
      ),
    };
    const fs = FileSystem.makeNoop({
      readFile: (file) =>
        file === "removed.ts"
          ? Effect.fail(
              PlatformError.badArgument({
                module: "FileSystem",
                method: "readFile",
                description: "unavailable",
              }),
            )
          : Effect.succeed(new Uint8Array(file === "stable.ts" ? [1, 2] : [3])),
    });
    const hashing = Digest.Digest.of({
      ...crypto,
      digest: (_algorithm, contents) => Effect.succeed(contents),
    });
    const confirmed = yield* WatchBuild.confirmCapture(capture, fs, hashing);
    Assert.equals(confirmed, {
      ...capture,
      fingerprints: HashMap.make(
        ["stable.ts", "0102"],
        ["edited.ts", "03"],
        ["removed.ts", "unreadable"],
      ),
      unstable: HashSet.make("edited.ts", "removed.ts"),
    });
    Assert.equals(
      capture.fingerprints,
      HashMap.make(
        ["stable.ts", "0102"],
        ["edited.ts", "0102"],
        ["removed.ts", "0102"],
      ),
    );
  });

  for (const operation of ["read", "digest"] as const) {
    yield* Test.test(
      `retains the structured ${operation} failure during input verification`,
    )(function* () {
      const cause = PlatformError.badArgument({
        module: "FileSystem",
        method: "readFile",
        description: "unavailable",
      });
      const captured = {
        ...successfulOutcome.snapshot,
        fingerprints: HashMap.make(["input.ts", "0102"]),
      };
      const verified = yield* WatchBuild.verifyInputs(
        captured,
        FileSystem.makeNoop({
          readFile: () =>
            operation === "read"
              ? Effect.fail(cause)
              : Effect.succeed(new Uint8Array([1, 2])),
        }),
        Digest.Digest.of({
          ...crypto,
          digest: () => Effect.die(cause),
        }),
      ).pipe(Effect.exit);
      Assert.ok(verified._tag === "Failure");
      Assert.strictEquals(verified.cause.reasons.length, 1);
      assert.partialDeepStrictEqual(verified.cause.reasons, [
        operation === "read"
          ? {
              _tag: "Fail",
              error: WatchBuild.Failure.InputCaptureFailed({
                file: "input.ts",
                cause,
              }),
            }
          : { _tag: "Die", defect: cause },
      ]);
    });
  }

  yield* Test.fn(
    "recognizes a joined request after its earlier observer was canceled",
  )(() => {
    const id = WatchBuild.makeRequestId();
    const requested = WatchBuild.request(WatchBuild.initialProgress, id);
    const ended = WatchBuild.endRequest(requested);
    const joined = WatchBuild.request(ended, id);
    Assert.strictEquals(WatchBuild.joinedWithoutCompletion(joined), true);
    Assert.equals(WatchBuild.getCompletion(joined), Option.none());
    Assert.strictEquals(
      WatchBuild.joinedWithoutCompletion(request(ended)),
      false,
    );
    const completed = WatchBuild.complete(joined, {
      generation: joined.generation,
      outcome: successfulOutcome,
    });
    Assert.strictEquals(WatchBuild.joinedWithoutCompletion(completed), false);
    Assert.strictEquals(WatchBuild.getCompletion(completed)._tag, "Some");
  });

  yield* Test.fn("joins a request that follows an unrequested completion")(
    () => {
      const started = WatchBuild.start(WatchBuild.initialProgress);
      const completion = {
        generation: started.generation,
        outcome: successfulOutcome,
      };
      const unclaimed = WatchBuild.complete(started, completion);
      Assert.equals(WatchBuild.getCompletion(unclaimed), Option.none());
      const joined = request(unclaimed);
      Assert.strictEquals(WatchBuild.joinedWithoutCompletion(joined), true);
      Assert.equals(
        WatchBuild.getCompletion(WatchBuild.complete(joined, completion)),
        Option.some(completion),
      );
      Assert.strictEquals(
        WatchBuild.joinedWithoutCompletion(
          request(WatchBuild.endRequest(unclaimed)),
        ),
        false,
      );
    },
  );

  yield* Test.fn(
    "requires a completion from beyond the refresh barrier, not just a newer start",
  )(() => {
    const started = WatchBuild.start(WatchBuild.initialProgress);
    const barrier = WatchBuild.captureBarrier(started);
    const requested = request(started);
    const stale = {
      generation: started.generation,
      outcome: successfulOutcome,
    };
    const completed = WatchBuild.complete(requested, stale);
    const newer = WatchBuild.start(completed);
    Assert.equals(WatchBuild.getCompletion(newer), Option.some(stale));
    Assert.strictEquals(WatchBuild.isFresh(barrier, stale), false);
    const fresh = {
      generation: newer.generation,
      outcome: successfulOutcome,
    };
    Assert.equals(
      WatchBuild.getCompletion(WatchBuild.complete(newer, fresh)),
      Option.some(stale),
    );
    const retried = request(WatchBuild.endRequest(newer));
    Assert.equals(
      WatchBuild.getCompletion(WatchBuild.complete(retried, fresh)),
      Option.some(fresh),
    );
    Assert.strictEquals(WatchBuild.isFresh(barrier, fresh), true);
    Assert.equals(WatchBuild.getCompletion(requested), Option.none());
    Assert.equals(WatchBuild.getCompletion(started), Option.none());
    Assert.strictEquals(WatchBuild.captureBarrier(started), barrier);
  });

  yield* Test.fn(
    "does not retain unrelated completions after ending a request or across contexts",
  )(() => {
    const requested = request(WatchBuild.start(WatchBuild.initialProgress));
    const completion = {
      generation: requested.generation,
      outcome: successfulOutcome,
    };
    const ended = WatchBuild.endRequest(requested);
    Assert.equals(
      WatchBuild.getCompletion(WatchBuild.complete(ended, completion)),
      Option.none(),
    );
    Assert.equals(
      WatchBuild.getCompletion(WatchBuild.initialProgress),
      Option.none(),
    );
    const replacement = WatchBuild.start(request(WatchBuild.initialProgress));
    const fresh = { ...completion, generation: replacement.generation };
    Assert.strictEquals(
      WatchBuild.isFresh(
        WatchBuild.captureBarrier(WatchBuild.initialProgress),
        fresh,
      ),
      true,
    );
    Assert.equals(
      WatchBuild.getCompletion(WatchBuild.complete(replacement, fresh)),
      Option.some(fresh),
    );
  });

  yield* Test.fn(
    "diffs transitive dependencies through both old and new graphs",
  )(() => {
    const oldGraph = HashMap.make(
      ["shared.ts", HashSet.make("old-helper.ts")],
      ["old-helper.ts", HashSet.make("old.impl.ts")],
    );
    const newGraph = HashMap.make(
      ["shared.ts", HashSet.make("new-helper.ts")],
      ["new-helper.ts", HashSet.make("new.impl.ts")],
    );
    const previous = snapshot(HashMap.make(["shared.ts", "before"]), oldGraph);
    const current = snapshot(HashMap.make(["shared.ts", "after"]), newGraph);
    const change = WatchBuild.diff(previous, current, "_generated/");
    Assert.ok(change._tag === "Affected");
    Assert.equals(
      change.paths,
      HashSet.make(
        "shared.ts",
        "old-helper.ts",
        "old.impl.ts",
        "new-helper.ts",
        "new.impl.ts",
      ),
    );
    Assert.equals(
      WatchBuild.fingerprints(previous),
      HashMap.make(["shared.ts", "before"]),
    );
    Assert.equals(
      WatchBuild.lastSuccessful(previous),
      Option.some({
        unstable: HashSet.empty(),
        fingerprints: HashMap.make(["shared.ts", "before"]),
        graph: oldGraph,
        outputHash: "output",
      }),
    );
  });

  yield* Test.fn(
    "ignores generated-file echoes but not similarly named source directories",
  )(() => {
    const previous = snapshot(
      HashMap.make(
        ["_generated/spec.ts", "before"],
        ["_generatedOther/source.ts", "source"],
      ),
    );
    const generatedOnly = snapshot(
      HashMap.make(
        ["_generated/spec.ts", "after"],
        ["_generatedOther/source.ts", "source"],
      ),
      HashMap.empty(),
      "new output",
    );
    Assert.equals(
      WatchBuild.diff(previous, generatedOnly, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.empty() }),
    );
    const sourceEdit = snapshot(
      HashMap.make(
        ["_generated/spec.ts", "after"],
        ["_generatedOther/source.ts", "changed"],
      ),
    );
    Assert.equals(
      WatchBuild.diff(generatedOnly, sourceEdit, "_generated/"),
      WatchBuild.Change.Affected({
        paths: HashSet.make("_generatedOther/source.ts"),
      }),
    );
  });

  yield* Test.fn(
    "requires full work for the first snapshot and untracked output changes, and affected work for failed source edits",
  )(() => {
    const previous = snapshot(HashMap.make(["source.ts", "before"]));
    Assert.equals(
      WatchBuild.diff(WatchBuild.State.Initial(), previous, "_generated/"),
      WatchBuild.Change.Full(),
    );
    Assert.equals(
      WatchBuild.diff(
        previous,
        snapshot(WatchBuild.fingerprints(previous), HashMap.empty(), "changed"),
        "_generated/",
      ),
      WatchBuild.Change.Full(),
    );
    const failed = WatchBuild.observe(
      previous,
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: HashMap.empty(),
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      }),
    );
    Assert.equals(
      WatchBuild.diff(previous, failed, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.make("source.ts") }),
    );
    Assert.equals(
      WatchBuild.diff(failed, failed, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.empty() }),
    );
  });

  yield* Test.fn("reports an input that changed during a build once")(() => {
    const inputs = HashMap.make(["source.ts", "source"], ["other.ts", "other"]);
    const built = (outputHash: string, unstable: HashSet.HashSet<string>) =>
      WatchBuild.State.Succeeded({
        snapshot: {
          fingerprints: inputs,
          graph: HashMap.empty(),
          outputHash,
          unstable,
        },
        warnings: [],
      });
    const before = built("before", HashSet.empty());
    const unsettled = built("before", HashSet.make("source.ts"));
    const after = built("after", HashSet.empty());
    Assert.equals(
      WatchBuild.diff(before, unsettled, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.make("source.ts") }),
    );
    Assert.equals(
      WatchBuild.diff(unsettled, after, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.empty() }),
    );
    Assert.equals(
      WatchBuild.diff(before, after, "_generated/"),
      WatchBuild.Change.Full(),
    );
    const failure = WatchBuild.Outcome.Failed({
      fingerprints: inputs,
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
      unstable: HashSet.empty(),
    });
    Assert.equals(
      WatchBuild.diff(
        WatchBuild.observe(unsettled, failure),
        after,
        "_generated/",
      ),
      WatchBuild.Change.Recovered({ paths: HashSet.empty() }),
    );
    Assert.equals(
      WatchBuild.diff(
        WatchBuild.observe(before, failure),
        after,
        "_generated/",
      ),
      WatchBuild.Change.Full(),
    );
    Assert.equals(
      WatchBuild.diff(
        unsettled,
        WatchBuild.observe(unsettled, failure),
        "_generated/",
      ),
      WatchBuild.Change.Full(),
    );
  });

  yield* Test.fn(
    "distinguishes generated-only recovery from an unexplained output change",
  )(() => {
    const before = snapshot(
      HashMap.make(["source.ts", "source"], ["_generated/schema.ts", "before"]),
      HashMap.empty(),
      "before",
    );
    const inputs = HashMap.make(
      ["source.ts", "source"],
      ["_generated/schema.ts", "after"],
    );
    const failed = WatchBuild.observe(
      before,
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: inputs,
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      }),
    );
    Assert.equals(
      WatchBuild.diff(before, failed, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.empty() }),
    );
    Assert.equals(
      WatchBuild.diff(
        failed,
        snapshot(inputs, HashMap.empty(), "after"),
        "_generated/",
      ),
      {
        _tag: "Recovered",
        paths: HashSet.empty(),
      },
    );
    const unexplained = WatchBuild.observe(
      before,
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: WatchBuild.fingerprints(before),
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      }),
    );
    Assert.equals(
      WatchBuild.diff(
        unexplained,
        snapshot(
          WatchBuild.fingerprints(before),
          HashMap.empty(),
          "unexplained",
        ),
        "_generated/",
      ),
      WatchBuild.Change.Full(),
    );
  });

  yield* Test.fn(
    "signals initial build recovery without inventing a second full generation",
  )(() => {
    const inputs = HashMap.make(["source.ts", "source"]);
    const failed = WatchBuild.observe(
      WatchBuild.State.Initial(),
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: inputs,
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      }),
    );
    Assert.equals(WatchBuild.diff(failed, snapshot(inputs), "_generated/"), {
      _tag: "Recovered",
      paths: HashSet.empty(),
    });
  });

  yield* Test.fn(
    "defers newly discovered dependencies until a successful graph can identify their consumers",
  )(() => {
    const initialInputs = HashMap.make(["group.impl.ts", "source"]);

    const initial = WatchBuild.observe(
      WatchBuild.State.Initial(),
      failedBuild(initialInputs),
    );
    const discoveredInputs = HashMap.set(
      initialInputs,
      "library.ts",
      "library",
    );
    const discovered = WatchBuild.observe(
      initial,
      failedBuild(discoveredInputs),
    );
    Assert.strictEquals(
      WatchBuild.diff(initial, discovered, "_generated/")._tag,
      "Affected",
    );
    const unchanged = WatchBuild.observe(
      discovered,
      failedBuild(discoveredInputs),
    );
    const current = snapshot(
      HashMap.set(discoveredInputs, "_generated/schema.ts", "generated"),
      HashMap.make(
        ["library.ts", HashSet.make("_generated/schema.ts")],
        ["_generated/schema.ts", HashSet.make("group.impl.ts")],
      ),
    );
    Assert.equals(WatchBuild.diff(unchanged, current, "_generated/"), {
      _tag: "Recovered",
      paths: HashSet.make(
        "library.ts",
        "_generated/schema.ts",
        "group.impl.ts",
      ),
    });
    const edited = WatchBuild.observe(
      discovered,
      discoveredInputs.pipe(HashMap.set("library.ts", "edited"), failedBuild),
    );
    Assert.equals(
      WatchBuild.diff(discovered, edited, "_generated/"),
      WatchBuild.Change.Affected({ paths: HashSet.make("library.ts") }),
    );
    Assert.strictEquals(WatchBuild.fingerprints(initial), initialInputs);
  });

  yield* Test.fn(
    "preserves source edits observed alongside a generated-file recovery",
  )(() => {
    const graph = HashMap.make(["source.ts", HashSet.make("group.impl.ts")]);
    const before = snapshot(HashMap.make(["source.ts", "before"]), graph);
    const failed = WatchBuild.observe(
      before,
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: HashMap.make(
          ["source.ts", "before"],
          ["_generated/schema.ts", "generated"],
        ),
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      }),
    );
    const current = snapshot(
      HashMap.make(
        ["source.ts", "after"],
        ["_generated/schema.ts", "generated"],
      ),
      graph,
    );
    Assert.equals(WatchBuild.diff(failed, current, "_generated/"), {
      _tag: "Recovered",
      paths: HashSet.make("source.ts", "group.impl.ts"),
    });
  });

  yield* Test.fn(
    "reads diagnostics without exposing historical errors as current errors",
  )(() => {
    Assert.equals(WatchBuild.diagnostics(WatchBuild.State.Initial()), {
      errors: [],
      warnings: [],
    });
    const warning: esbuild.Message = {
      id: "",
      pluginName: "",
      text: "warning",
      location: null,
      notes: [],
      detail: undefined,
    };
    const failed = WatchBuild.observe(
      WatchBuild.State.Initial(),
      WatchBuild.Outcome.Failed({
        unstable: HashSet.empty(),
        fingerprints: HashMap.empty(),
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [warning],
      }),
    );
    Assert.strictEquals(
      WatchBuild.diagnostics(failed).errors[0]?.text,
      "esbuild completed without metafile",
    );
    Assert.equals(WatchBuild.diagnostics(failed).warnings, [warning]);
    Assert.equals(
      HashMap.empty<string, string>().pipe(snapshot, WatchBuild.diagnostics),
      {
        errors: [],
        warnings: [],
      },
    );
  });

  yield* Test.test(
    "parses successful snapshots without changing the build result or captured inputs",
  )(function* () {
    const input = result();
    const capture = {
      unstable: HashSet.empty(),
      fingerprints: HashMap.make(["input.ts", "source"]),
      failures: HashMap.empty<string, WatchBuild.Failure>(),
    };
    const outcome = yield* WatchBuild.parse(
      input,
      capture,
      (file) => file,
      crypto,
    );
    Assert.ok(outcome._tag === "Succeeded");
    Assert.strictEquals(outcome.snapshot.fingerprints, capture.fingerprints);
    Assert.strictEquals(outcome.snapshot.outputHash, "0102");
    Assert.equals(input, result());
    Assert.strictEquals(HashMap.isEmpty(capture.failures), true);
  });

  for (const field of ["metafile", "outputFiles"] as const) {
    yield* Test.test(
      `does not represent missing ${field} as a successful empty snapshot`,
    )(function* () {
      const input = result();
      delete input[field];
      const outcome = yield* WatchBuild.parse(
        input,
        WatchBuild.emptyCapture,
        (file) => file,
        crypto,
      );
      Assert.ok(outcome._tag === "Failed");
      Assert.equals(outcome.failures, [
        WatchBuild.Failure.InvalidBuildResult({ missing: field }),
      ]);
    });
  }

  yield* Test.test(
    "preserves the last successful graph separately from failed input observations",
  )(function* () {
    const outcome = yield* WatchBuild.parse(
      result(),
      WatchBuild.emptyCapture,
      (file) => file,
      crypto,
    );
    Assert.ok(outcome._tag === "Succeeded");
    const successful = WatchBuild.observe(WatchBuild.State.Initial(), outcome);
    const changed = HashMap.make(["input.ts", "changed"]);
    const failure = WatchBuild.Outcome.Failed({
      unstable: HashSet.empty(),
      fingerprints: changed,
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    });
    const failed = WatchBuild.observe(successful, failure);
    Assert.ok(failed._tag === "Failed");
    Assert.equals(
      WatchBuild.lastSuccessful(failed),
      Option.some(outcome.snapshot),
    );
    Assert.strictEquals(WatchBuild.fingerprints(failed), changed);
    Assert.equals(WatchBuild.outputHash(failed), Option.none());
    Assert.strictEquals(WatchBuild.observe(failed, outcome)._tag, "Succeeded");
    assert.partialDeepStrictEqual(
      WatchBuild.observe(WatchBuild.State.Initial(), failure),
      { _tag: "Failed", lastSuccessful: Option.none() },
    );
  });

  yield* Test.test(
    "retains input and output fingerprint failures instead of accepting the build",
  )(function* () {
    const cause = PlatformError.badArgument({
      module: "Crypto",
      method: "digest",
      description: "test failure",
    });
    const capturedFailure = WatchBuild.Failure.InputCaptureFailed({
      file: "input.ts",
      cause,
    });
    const capture = {
      unstable: HashSet.empty(),
      fingerprints: HashMap.empty<string, string>(),
      failures: HashMap.make(["input.ts", capturedFailure]),
    };
    const inputFailure = yield* WatchBuild.parse(
      result(),
      capture,
      (file) => file,
      crypto,
    );
    Assert.ok(inputFailure._tag === "Failed");
    Assert.equals(inputFailure.failures, [capturedFailure]);
    Assert.includes(
      WatchBuild.messages(inputFailure)[0]?.text,
      "Could not fingerprint input input.ts",
    );
    const outputFailure = yield* WatchBuild.parse(
      result(),
      WatchBuild.emptyCapture,
      (file) => file,
      Digest.Digest.of({
        ...crypto,
        digest: () => Effect.die(cause),
      }),
    ).pipe(Effect.exit);
    Assert.ok(outputFailure._tag === "Failure");
    Assert.strictEquals(outputFailure.cause.reasons.length, 1);
    assert.partialDeepStrictEqual(outputFailure.cause.reasons, [
      { _tag: "Die", defect: cause },
    ]);
  });

  yield* Test.test("carries esbuild diagnostics as a failed observation")(
    function* () {
      const input = result();
      const error: esbuild.Message = {
        id: "",
        pluginName: "",
        text: "broken import",
        location: null,
        notes: [],
        detail: undefined,
      };
      input.errors.push(error);
      const outcome = yield* WatchBuild.parse(
        input,
        WatchBuild.emptyCapture,
        (file) => file,
        crypto,
      );
      Assert.ok(outcome._tag === "Failed");
      Assert.equals(WatchBuild.messages(outcome), [error]);
      Assert.equals(input.errors, [error]);
    },
  );
});
