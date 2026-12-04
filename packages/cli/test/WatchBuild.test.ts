import { layer } from "@effect/vitest";
import { assert, expect, it } from "@effect/vitest";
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
    snapshot: { fingerprints, graph, outputHash },
    warnings: [],
  });

const successfulOutcome = WatchBuild.Outcome.Succeeded({
  snapshot: {
    fingerprints: HashMap.empty(),
    graph: HashMap.empty(),
    outputHash: "output",
  },
  warnings: [],
});

const request = (progress: WatchBuild.Progress) =>
  WatchBuild.request(progress, WatchBuild.makeRequestId());

layer(NodeCrypto.layerDigest)("runtime services", (runtimeIt) => {
  runtimeIt.effect(
    "fingerprints inputs and outputs with the Node SHA-256 service",
    () =>
      Effect.gen(function* () {
        const digest = yield* Digest.Digest;
        const contents = new TextEncoder().encode("abc");
        const expected =
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        const input = {
          ...result(),
          outputFiles: [
            { path: "out.js", contents, hash: "hash", text: "abc" },
          ],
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
        assert(outcome._tag === "Succeeded");
        expect(outcome.snapshot.outputHash).toBe(expected);
        const actual = yield* WatchBuild.verifyInputs(
          outcome.snapshot,
          FileSystem.makeNoop({ readFile: () => Effect.succeed(contents) }),
          digest,
        );
        expect(actual).toBe(true);
        expect(contents).toEqual(new TextEncoder().encode("abc"));
      }),
  );
});

it("combines configuration snapshots without losing shared-helper dependents", () => {
  const first = WatchBuild.Outcome.Succeeded({
    snapshot: {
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
  assert(combined._tag === "Succeeded");
  expect(
    Equal.equals(
      HashMap.get(combined.snapshot.graph, "shared.ts"),
      Option.some(HashSet.make("first.ts", "second.ts")),
    ),
  ).toBe(true);
  expect(HashMap.size(combined.snapshot.fingerprints)).toBe(3);
  expect(combined.snapshot.outputHash).toBe("first:second");
  expect(HashMap.get(first.snapshot.graph, "shared.ts")).toEqual(
    Option.some(HashSet.make("first.ts")),
  );
});

it("retains failed configuration groups beside successful groups", () => {
  const failed = WatchBuild.Outcome.Failed({
    fingerprints: HashMap.make(["broken.ts", "broken"]),
    failures: [WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" })],
    warnings: [],
  });
  expect(WatchBuild.combine([failed, successfulOutcome])).toEqual(failed);
  expect(WatchBuild.combine([successfulOutcome, failed])).toEqual(failed);
});

it.effect(
  "checks captured inputs against current files without changing the snapshot",
  () =>
    Effect.gen(function* () {
      const captured = {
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
      expect(actual2).toBe(true);
      const actual3 = yield* WatchBuild.verifyInputs(
        captured,
        FileSystem.makeNoop({
          readFile: () => Effect.succeed(new Uint8Array([3])),
        }),
        hashing,
      );
      expect(actual3).toBe(false);
      expect(captured.fingerprints).toEqual(HashMap.make(["input.ts", "0102"]));
    }),
);

it.effect(
  "marks inputs that changed after capture differently for every build",
  () =>
    Effect.gen(function* () {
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
            : Effect.succeed(
                new Uint8Array(file === "stable.ts" ? [1, 2] : [3]),
              ),
      });
      const hashing = Digest.Digest.of({
        ...crypto,
        digest: (_algorithm, contents) => Effect.succeed(contents),
      });
      const first = WatchBuild.start(WatchBuild.initialProgress);
      const confirmed = yield* WatchBuild.confirmCapture(
        capture,
        first.generation,
        fs,
        hashing,
      );
      expect(confirmed).toEqual({
        ...capture,
        fingerprints: HashMap.make(
          ["stable.ts", "0102"],
          ["edited.ts", "changed-during-build:1"],
          ["removed.ts", "changed-during-build:1"],
        ),
      });
      const next = yield* WatchBuild.confirmCapture(
        capture,
        WatchBuild.start(first).generation,
        fs,
        hashing,
      );
      expect(HashMap.get(next.fingerprints, "edited.ts")).toEqual(
        Option.some("changed-during-build:2"),
      );
      expect(capture.fingerprints).toEqual(
        HashMap.make(
          ["stable.ts", "0102"],
          ["edited.ts", "0102"],
          ["removed.ts", "0102"],
        ),
      );
    }),
);

it.effect.each(["read", "digest"] as const)(
  "retains the structured %s failure during input verification",
  (operation) =>
    Effect.gen(function* () {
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
      assert(verified._tag === "Failure");
      expect(verified.cause.reasons).toMatchObject([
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
    }),
);

it("recognizes a joined request after its earlier observer was canceled", () => {
  const id = WatchBuild.makeRequestId();
  const requested = WatchBuild.request(WatchBuild.initialProgress, id);
  const ended = WatchBuild.endRequest(requested);
  const joined = WatchBuild.request(ended, id);
  expect(WatchBuild.joinedWithoutCompletion(joined)).toBe(true);
  expect(WatchBuild.getCompletion(joined)).toEqual(Option.none());
  expect(WatchBuild.joinedWithoutCompletion(request(ended))).toBe(false);
  const completed = WatchBuild.complete(joined, {
    generation: joined.generation,
    outcome: successfulOutcome,
  });
  expect(WatchBuild.joinedWithoutCompletion(completed)).toBe(false);
  expect(WatchBuild.getCompletion(completed)._tag).toBe("Some");
});

it("joins a request that follows an unrequested completion", () => {
  const started = WatchBuild.start(WatchBuild.initialProgress);
  const completion = {
    generation: started.generation,
    outcome: successfulOutcome,
  };
  const unclaimed = WatchBuild.complete(started, completion);
  expect(WatchBuild.getCompletion(unclaimed)).toEqual(Option.none());
  const joined = request(unclaimed);
  expect(WatchBuild.joinedWithoutCompletion(joined)).toBe(true);
  expect(
    WatchBuild.getCompletion(WatchBuild.complete(joined, completion)),
  ).toEqual(Option.some(completion));
  expect(
    WatchBuild.joinedWithoutCompletion(
      request(WatchBuild.endRequest(unclaimed)),
    ),
  ).toBe(false);
});

it("requires a completion from beyond the refresh barrier, not just a newer start", () => {
  const started = WatchBuild.start(WatchBuild.initialProgress);
  const barrier = WatchBuild.captureBarrier(started);
  const requested = request(started);
  const stale = {
    generation: started.generation,
    outcome: successfulOutcome,
  };
  const completed = WatchBuild.complete(requested, stale);
  const newer = WatchBuild.start(completed);
  expect(WatchBuild.getCompletion(newer)).toEqual(Option.some(stale));
  expect(WatchBuild.isFresh(barrier, stale)).toBe(false);
  const fresh = {
    generation: newer.generation,
    outcome: successfulOutcome,
  };
  expect(WatchBuild.getCompletion(WatchBuild.complete(newer, fresh))).toEqual(
    Option.some(stale),
  );
  const retried = request(WatchBuild.endRequest(newer));
  expect(WatchBuild.getCompletion(WatchBuild.complete(retried, fresh))).toEqual(
    Option.some(fresh),
  );
  expect(WatchBuild.isFresh(barrier, fresh)).toBe(true);
  expect(WatchBuild.getCompletion(requested)).toEqual(Option.none());
  expect(WatchBuild.getCompletion(started)).toEqual(Option.none());
  expect(WatchBuild.captureBarrier(started)).toBe(barrier);
});

it("does not retain unrelated completions after ending a request or across contexts", () => {
  const requested = request(WatchBuild.start(WatchBuild.initialProgress));
  const completion = {
    generation: requested.generation,
    outcome: successfulOutcome,
  };
  const ended = WatchBuild.endRequest(requested);
  expect(
    WatchBuild.getCompletion(WatchBuild.complete(ended, completion)),
  ).toEqual(Option.none());
  expect(WatchBuild.getCompletion(WatchBuild.initialProgress)).toEqual(
    Option.none(),
  );
  const replacement = WatchBuild.start(request(WatchBuild.initialProgress));
  const fresh = { ...completion, generation: replacement.generation };
  expect(
    WatchBuild.isFresh(
      WatchBuild.captureBarrier(WatchBuild.initialProgress),
      fresh,
    ),
  ).toBe(true);
  expect(
    WatchBuild.getCompletion(WatchBuild.complete(replacement, fresh)),
  ).toEqual(Option.some(fresh));
});

it("diffs transitive dependencies through both old and new graphs", () => {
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
  assert(change._tag === "Affected");
  expect(change.paths).toEqual(
    HashSet.make(
      "shared.ts",
      "old-helper.ts",
      "old.impl.ts",
      "new-helper.ts",
      "new.impl.ts",
    ),
  );
  expect(WatchBuild.fingerprints(previous)).toEqual(
    HashMap.make(["shared.ts", "before"]),
  );
  expect(WatchBuild.lastSuccessful(previous)).toEqual(
    Option.some({
      fingerprints: HashMap.make(["shared.ts", "before"]),
      graph: oldGraph,
      outputHash: "output",
    }),
  );
});

it("ignores generated-file echoes but not similarly named source directories", () => {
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
  expect(WatchBuild.diff(previous, generatedOnly, "_generated/")).toEqual(
    WatchBuild.Change.Affected({ paths: HashSet.empty() }),
  );
  const sourceEdit = snapshot(
    HashMap.make(
      ["_generated/spec.ts", "after"],
      ["_generatedOther/source.ts", "changed"],
    ),
  );
  expect(WatchBuild.diff(generatedOnly, sourceEdit, "_generated/")).toEqual(
    WatchBuild.Change.Affected({
      paths: HashSet.make("_generatedOther/source.ts"),
    }),
  );
});

it("requires full work for the first snapshot, untracked output changes, and failed source edits", () => {
  const previous = snapshot(HashMap.make(["source.ts", "before"]));
  expect(
    WatchBuild.diff(WatchBuild.State.Initial(), previous, "_generated/"),
  ).toEqual(WatchBuild.Change.Full());
  expect(
    WatchBuild.diff(
      previous,
      snapshot(WatchBuild.fingerprints(previous), HashMap.empty(), "changed"),
      "_generated/",
    ),
  ).toEqual(WatchBuild.Change.Full());
  const failed = WatchBuild.observe(
    previous,
    WatchBuild.Outcome.Failed({
      fingerprints: HashMap.empty(),
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    }),
  );
  expect(WatchBuild.diff(previous, failed, "_generated/")).toEqual(
    WatchBuild.Change.Full(),
  );
  expect(WatchBuild.diff(failed, failed, "_generated/")).toEqual(
    WatchBuild.Change.Affected({ paths: HashSet.empty() }),
  );
});

it("distinguishes generated-only recovery from an unexplained output change", () => {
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
      fingerprints: inputs,
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    }),
  );
  expect(WatchBuild.diff(before, failed, "_generated/")).toEqual(
    WatchBuild.Change.Affected({ paths: HashSet.empty() }),
  );
  expect(
    WatchBuild.diff(
      failed,
      snapshot(inputs, HashMap.empty(), "after"),
      "_generated/",
    ),
  ).toEqual({
    _tag: "Recovered",
    paths: HashSet.empty(),
  });
  const unexplained = WatchBuild.observe(
    before,
    WatchBuild.Outcome.Failed({
      fingerprints: WatchBuild.fingerprints(before),
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    }),
  );
  expect(
    WatchBuild.diff(
      unexplained,
      snapshot(WatchBuild.fingerprints(before), HashMap.empty(), "unexplained"),
      "_generated/",
    ),
  ).toEqual(WatchBuild.Change.Full());
});

it("signals initial build recovery without inventing a second full generation", () => {
  const inputs = HashMap.make(["source.ts", "source"]);
  const failed = WatchBuild.observe(
    WatchBuild.State.Initial(),
    WatchBuild.Outcome.Failed({
      fingerprints: inputs,
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [],
    }),
  );
  expect(WatchBuild.diff(failed, snapshot(inputs), "_generated/")).toEqual({
    _tag: "Recovered",
    paths: HashSet.empty(),
  });
});

const failedBuild = (inputs: WatchBuild.Fingerprints) =>
  WatchBuild.Outcome.Failed({
    fingerprints: inputs,
    failures: [WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" })],
    warnings: [],
  });

it("defers newly discovered dependencies until a successful graph can identify their consumers", () => {
  const initialInputs = HashMap.make(["group.impl.ts", "source"]);

  const initial = WatchBuild.observe(
    WatchBuild.State.Initial(),
    failedBuild(initialInputs),
  );
  const discoveredInputs = HashMap.set(initialInputs, "library.ts", "library");
  const discovered = WatchBuild.observe(initial, failedBuild(discoveredInputs));
  expect(WatchBuild.diff(initial, discovered, "_generated/")._tag).toBe(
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
  expect(WatchBuild.diff(unchanged, current, "_generated/")).toEqual({
    _tag: "Recovered",
    paths: HashSet.make("library.ts", "_generated/schema.ts", "group.impl.ts"),
  });
  const edited = WatchBuild.observe(
    discovered,
    failedBuild(HashMap.set(discoveredInputs, "library.ts", "edited")),
  );
  expect(WatchBuild.diff(discovered, edited, "_generated/")).toEqual(
    WatchBuild.Change.Full(),
  );
  expect(WatchBuild.fingerprints(initial)).toBe(initialInputs);
});

it("preserves source edits observed alongside a generated-file recovery", () => {
  const graph = HashMap.make(["source.ts", HashSet.make("group.impl.ts")]);
  const before = snapshot(HashMap.make(["source.ts", "before"]), graph);
  const failed = WatchBuild.observe(
    before,
    WatchBuild.Outcome.Failed({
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
    HashMap.make(["source.ts", "after"], ["_generated/schema.ts", "generated"]),
    graph,
  );
  expect(WatchBuild.diff(failed, current, "_generated/")).toEqual({
    _tag: "Recovered",
    paths: HashSet.make("source.ts", "group.impl.ts"),
  });
});

it("reads diagnostics without exposing historical errors as current errors", () => {
  expect(WatchBuild.diagnostics(WatchBuild.State.Initial())).toEqual({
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
      fingerprints: HashMap.empty(),
      failures: [
        WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
      ],
      warnings: [warning],
    }),
  );
  expect(WatchBuild.diagnostics(failed).errors[0]?.text).toBe(
    "esbuild completed without metafile",
  );
  expect(WatchBuild.diagnostics(failed).warnings).toEqual([warning]);
  expect(WatchBuild.diagnostics(snapshot(HashMap.empty()))).toEqual({
    errors: [],
    warnings: [],
  });
});

it.effect(
  "parses successful snapshots without changing the build result or captured inputs",
  () =>
    Effect.gen(function* () {
      const input = result();
      const capture = {
        fingerprints: HashMap.make(["input.ts", "source"]),
        failures: HashMap.empty<string, WatchBuild.Failure>(),
      };
      const outcome = yield* WatchBuild.parse(
        input,
        capture,
        (file) => file,
        crypto,
      );
      assert(outcome._tag === "Succeeded");
      expect(outcome.snapshot.fingerprints).toBe(capture.fingerprints);
      expect(outcome.snapshot.outputHash).toBe("0102");
      expect(input).toEqual(result());
      expect(HashMap.isEmpty(capture.failures)).toBe(true);
    }),
);

it.effect.each(["metafile", "outputFiles"] as const)(
  "does not represent missing %s as a successful empty snapshot",
  (field) =>
    Effect.gen(function* () {
      const input = result();
      delete input[field];
      const outcome = yield* WatchBuild.parse(
        input,
        WatchBuild.emptyCapture,
        (file) => file,
        crypto,
      );
      assert(outcome._tag === "Failed");
      expect(outcome.failures).toEqual([
        WatchBuild.Failure.InvalidBuildResult({ missing: field }),
      ]);
    }),
);

it.effect(
  "preserves the last successful graph separately from failed input observations",
  () =>
    Effect.gen(function* () {
      const outcome = yield* WatchBuild.parse(
        result(),
        WatchBuild.emptyCapture,
        (file) => file,
        crypto,
      );
      assert(outcome._tag === "Succeeded");
      const successful = WatchBuild.observe(
        WatchBuild.State.Initial(),
        outcome,
      );
      const changed = HashMap.make(["input.ts", "changed"]);
      const failure = WatchBuild.Outcome.Failed({
        fingerprints: changed,
        failures: [
          WatchBuild.Failure.InvalidBuildResult({ missing: "metafile" }),
        ],
        warnings: [],
      });
      const failed = WatchBuild.observe(successful, failure);
      assert(failed._tag === "Failed");
      expect(WatchBuild.lastSuccessful(failed)).toEqual(
        Option.some(outcome.snapshot),
      );
      expect(WatchBuild.fingerprints(failed)).toBe(changed);
      expect(WatchBuild.outputHash(failed)).toEqual(Option.none());
      expect(WatchBuild.observe(failed, outcome)._tag).toBe("Succeeded");
      expect(
        WatchBuild.observe(WatchBuild.State.Initial(), failure),
      ).toMatchObject({ _tag: "Failed", lastSuccessful: Option.none() });
    }),
);

it.effect(
  "retains input and output fingerprint failures instead of accepting the build",
  () =>
    Effect.gen(function* () {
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
        fingerprints: HashMap.empty<string, string>(),
        failures: HashMap.make(["input.ts", capturedFailure]),
      };
      const inputFailure = yield* WatchBuild.parse(
        result(),
        capture,
        (file) => file,
        crypto,
      );
      assert(inputFailure._tag === "Failed");
      expect(inputFailure.failures).toEqual([capturedFailure]);
      expect(WatchBuild.messages(inputFailure)[0]?.text).toContain(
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
      assert(outputFailure._tag === "Failure");
      expect(outputFailure.cause.reasons).toMatchObject([
        { _tag: "Die", defect: cause },
      ]);
    }),
);

it.effect("carries esbuild diagnostics as a failed observation", () =>
  Effect.gen(function* () {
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
    assert(outcome._tag === "Failed");
    expect(WatchBuild.messages(outcome)).toEqual([error]);
    expect(input.errors).toEqual([error]);
  }),
);
