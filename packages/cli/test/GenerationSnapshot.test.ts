import * as Formatter from "effect/Formatter";
import * as BundlerSpy from "./BundlerSpy";
import { Assert, Spy, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import { FunctionSpec, GroupSpec, Table } from "@confect/core";
import { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import { ParentChildNameCollisionError } from "@confect/cli/CodegenError";
import * as FunctionPaths from "@confect/cli/FunctionPaths";
import * as FunctionPath from "@confect/cli/FunctionPath";
import * as GroupPath from "@confect/cli/GroupPath";
import { SpecModulePath } from "@confect/cli/SpecModulePath";
import * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import * as LeafModule from "@confect/cli/LeafModule";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expectTypeOf } from "expect-type";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const loadLeaf = Effect.fnUntraced(function* (
  relativePath: string,
  spec: GroupSpec.AnyWithProps = GroupSpec.make(),
) {
  yield* BundlerSpy.observeBundle(() =>
    Effect.succeed({
      module: { default: spec },
      metafile: { inputs: {}, outputs: {} },
    }),
  );
  const leaf2 = yield* LeafModule.toLeafModule(relativePath);
  return yield* LeafModule.loadSpec(leaf2);
}, Effect.scoped);

const query = (name: string) =>
  FunctionSpec.publicQuery({
    name,
    returns: () => Schema.Null,
  });

const nodeAction = (name: string) =>
  FunctionSpec.publicNodeAction({
    name,
    returns: () => Schema.Null,
  });

const getLeaf = (
  snapshot: GenerationSnapshot.GenerationSnapshot,
  path: string,
) =>
  snapshot.leaves.pipe(
    HashMap.get(SpecModulePath.make(pipe(path, String.replaceAll("\\", "/")))),
    Option.getOrThrow,
  );

const fromLoadedLeaves = (leaves: ReadonlyArray<LeafModule.LoadedLeafModule>) =>
  Result.getOrThrow(GenerationSnapshot.fromLoadedLeaves(leaves));
const update = (
  snapshot: GenerationSnapshot.GenerationSnapshot,
  leaves: ReadonlyArray<LeafModule.LoadedLeafModule>,
) => Result.getOrThrow(GenerationSnapshot.update(snapshot, leaves));

const codec = Schema.toCodecJson(GenerationSnapshot.GenerationSnapshot);
const jsonCodec = Schema.fromJsonString(GenerationSnapshot.GenerationSnapshot);
const roundtrip = (snapshot: GenerationSnapshot.GenerationSnapshot) =>
  pipe(
    snapshot,
    Schema.encodeResult(jsonCodec),
    Result.flatMap(Schema.decodeResult(jsonCodec)),
    Result.getOrThrow,
  );

const baseLayer = Layer.merge(
  NodeFileSystem.layer,
  Layer.succeed(ConfectDirectory, {
    get: Effect.succeed("/confect"),
  }),
);

const metadataGroup = (
  functionNames: ReadonlyArray<string> = [],
  groups: GenerationSnapshot.GroupTree["groups"] = {},
): GenerationSnapshot.GroupTree => ({
  runtime: "Convex",
  functionNames,
  groups,
});

const makeFields = () => Schema.Struct({ title: Schema.String });

const makeArgs = () => ({ title: Schema.String });

const makeSnapshot = (
  options: Pick<GenerationSnapshot.GroupTree, "experimental_reuseContext"> = {},
) =>
  Result.getOrThrow(
    GenerationSnapshot.parse([
      [
        "notes.spec.ts",
        {
          runtime: "Convex",
          functionNames: ["list"],
          groups: { child: metadataGroup(["list"]) },
          ...options,
        },
      ],
    ]),
  );

export default Test.root("GenerationSnapshot")(function* () {
  yield* Test.suite("GenerationSnapshot parsing")(function* () {
    yield* Test.fn(
      "roundtrips context reuse and detects flag-only changes without inheriting them",
    )(() => {
      const before = makeSnapshot();
      const after = roundtrip(
        makeSnapshot({ experimental_reuseContext: true }),
      );
      Assert.strictEquals(
        getLeaf(after, "notes.spec.ts").experimental_reuseContext,
        true,
      );
      Assert.equals(GenerationSnapshot.diff(before, after), {
        removed: [],
        changed: [
          {
            path: GroupPath.make(["notes"]),
            runtime: "Convex",
            functionNames: ["list"],
            experimental_reuseContext: true,
          },
        ],
      });
      Assert.equals(GenerationSnapshot.diff(after, before).changed, [
        {
          path: GroupPath.make(["notes"]),
          runtime: "Convex",
          functionNames: ["list"],
        },
      ]);
      Assert.equals(
        GenerationSnapshot.diff(
          before,
          makeSnapshot({ experimental_reuseContext: false }),
        ),
        {
          removed: [],
          changed: [],
        },
      );
    });

    for (const tree of [
      {
        runtime: "Node",
        functionNames: ["run"],
        groups: {},
        experimental_reuseContext: true,
      },
      {
        runtime: "Convex",
        functionNames: ["experimental_reuseContext"],
        groups: {},
        experimental_reuseContext: true,
      },
    ]) {
      yield* Test.fn(
        `rejects invalid reuse metadata: ${Formatter.format(tree)}`,
      )(() => {
        const result = GenerationSnapshot.parse([["notes.spec.ts", tree]]);
        Assert.ok(result._tag === "Failure");
        Assert.propertyEquals(result.failure, "reason", "InvalidContextReuse");
      });
    }

    for (const [index, { reason, entries }] of [
      { reason: "InvalidShape", entries: {} },
      {
        reason: "InvalidShape",
        entries: [
          [
            "notes.spec.ts",
            { runtime: "Other", functionNames: [], groups: {} },
          ],
        ],
      },
      {
        reason: "InvalidShape",
        entries: [
          [
            "notes.spec.ts",
            { runtime: "Convex", functionNames: [], groups: [] },
          ],
        ],
      },
      {
        reason: "InvalidShape",
        entries: [
          [
            "notes.spec.ts",
            { runtime: "Convex", functionNames: [""], groups: {} },
          ],
        ],
      },
      {
        reason: "InvalidShape",
        entries: [
          [
            "notes.spec.ts",
            {
              relativePath: "other.spec.ts",
              root: {
                path: { pathSegments: ["notes"] },
                runtime: "Convex",
                functionNames: [],
              },
              descendants: [],
            },
          ],
        ],
      },
      ...Array.map(
        [
          "",
          "notes.ts",
          ".spec.ts",
          "../notes.spec.ts",
          "/notes.spec.ts",
          "notes//child.spec.ts",
          "notes/./child.spec.ts",
          "notes/../child.spec.ts",
          globalThis.String.raw`notes\child.spec.ts`,
          "C:notes.spec.ts",
          "C:/notes.spec.ts",
          "notes\0.spec.ts",
          "schema.spec.ts",
          "http.spec.ts",
          "crons.spec.ts",
          "default.spec.ts",
          "bad-dir/notes.spec.ts",
          "notes/bad-name.spec.ts",
          "notes/..spec.ts",
          "notes/...spec.ts",
        ],
        (path) => ({
          reason: "NoncanonicalPath",
          entries: [[path, metadataGroup()]],
        }),
      ),
      {
        reason: "DuplicateLeaf",
        entries: [
          ["notes.spec.ts", metadataGroup()],
          ["notes.spec.ts", metadataGroup()],
        ],
      },
      ...Array.map(["nested/name", "default", "not-an-identifier"], (name) => ({
        reason: "NoncanonicalFunctionNames",
        entries: [["notes.spec.ts", metadataGroup([name])]],
      })),
      {
        reason: "NoncanonicalFunctionNames",
        entries: [["notes.spec.ts", metadataGroup(["list", "list"])]],
      },
      ...Array.map(
        [
          "not-an-identifier",
          "nested/child",
          "../other",
          "missing/child",
          "",
          "default",
        ],
        (name) => ({
          reason: "NoncanonicalPath",
          entries: [
            ["notes.spec.ts", metadataGroup([], { [name]: metadataGroup() })],
          ],
        }),
      ),
      {
        reason: "NoncanonicalFunctionNames",
        entries: [
          [
            "notes.spec.ts",
            metadataGroup([], { child: metadataGroup(["list", "list"]) }),
          ],
        ],
      },
    ].entries()) {
      yield* Test.fn(
        `rejects malformed metadata: ${reason} (case ${index + 1})`,
      )(() => {
        const result = GenerationSnapshot.parse(entries);
        Assert.ok(result._tag === "Failure");
        Assert.hasTag(result.failure, "SnapshotError");
        Assert.propertyEquals(result.failure, "reason", reason);
        Assert.strictEquals(
          Result.isFailure(Schema.decodeUnknownResult(codec)(entries)),
          true,
        );
      });
    }

    yield* Test.fn(
      "derives ancestry and deterministic outputs from the tree without changing inputs",
    )(() => {
      const tree = metadataGroup(["zebra", "alpha"], {
        zebra: metadataGroup(["z", "a"]),
        alpha: metadataGroup([], { child: metadataGroup(["run"]) }),
      });
      const snapshot = Result.getOrThrow(
        GenerationSnapshot.parse([["nested/notes.spec.ts", tree]]),
      );
      const groups = Array.map(
        GenerationSnapshot.plan(snapshot, []).changed,
        (group) => ({
          path: group.path.pathSegments,
          names: group.functionNames,
        }),
      );
      Assert.equals(
        Array.sort(
          groups,
          (left: (typeof groups)[number], right: (typeof groups)[number]) => {
            const compared = pipe(
              Array.join(left.path, "/"),
              String.localeCompare(Array.join(right.path, "/")),
            );
            return compared < 0 ? -1 : compared > 0 ? 1 : 0;
          },
        ),
        [
          { path: ["nested", "notes"], names: ["alpha", "zebra"] },
          { path: ["nested", "notes", "alpha", "child"], names: ["run"] },
          { path: ["nested", "notes", "zebra"], names: ["a", "z"] },
        ],
      );
      Assert.equals(tree.functionNames, ["zebra", "alpha"]);
      Assert.equals(Record.keys(tree.groups), ["zebra", "alpha"]);
      Assert.equals(GenerationSnapshot.diff(snapshot, roundtrip(snapshot)), {
        removed: [],
        changed: [],
      });
    });

    for (const name of ["__proto__", "constructor", "prototype", "toString"]) {
      yield* Test.fn(
        `preserves special root and child name ${name} through JSON`,
      )(() => {
        const tree = metadataGroup([], { [name]: metadataGroup(["run"]) });
        const snapshot = Result.getOrThrow(
          GenerationSnapshot.parse([[`${name}.spec.ts`, tree]]),
        );
        const decoded = roundtrip(snapshot);
        Assert.equals(
          Array.map(
            [...GenerationSnapshot.functionPaths(decoded)],
            FunctionPath.toString,
          ),
          [`${name}.${name}.run`],
        );
        Assert.equals(Record.keys(getLeaf(decoded, `${name}.spec.ts`).groups), [
          name,
        ]);
        Assert.strictEquals(
          Object.getPrototypeOf(tree.groups),
          Object.prototype,
        );
      });
    }

    yield* Test.fn("does not accept structural maps as proof of validity")(
      () => {
        expectTypeOf<
          HashMap.HashMap<string, GenerationSnapshot.GroupTree>
        >().not.toExtend<GenerationSnapshot.GenerationSnapshot>();
        const structural = { leaves: HashMap.empty() };
        Assert.strictEquals(
          Schema.is(GenerationSnapshot.GenerationSnapshot)(structural),
          false,
        );
        Assert.strictEquals(
          Result.isFailure(Schema.encodeUnknownResult(codec)(structural)),
          true,
        );
      },
    );
  });

  yield* Test.suite({
    label: "GenerationSnapshot",
    shared: Layer.merge(baseLayer, NodePath.layerPosix),
  })(function* () {
    yield* Test.test(
      "summarizes an opted-in group without propagating the flag to children",
    )(function* () {
      const spec = GroupSpec.addGroupsAt(
        GroupSpec.make({ experimental_reuseContext: true }).addFunction(
          query("list"),
        ),
        { child: GroupSpec.make().addFunction(query("list")) },
      );
      const leaf = yield* loadLeaf("notes.spec.ts", spec);
      const snapshot = roundtrip(fromLoadedLeaves([leaf]));
      Assert.strictEquals(
        getLeaf(snapshot, leaf.relativePath).experimental_reuseContext,
        true,
      );
      Assert.isUndefined(
        getLeaf(snapshot, leaf.relativePath).groups.child
          ?.experimental_reuseContext,
      );
    });
    yield* Test.test(
      "reports malformed loaded metadata as failures rather than throwing",
    )(function* () {
      const leaf = yield* loadLeaf("notes.spec.ts");
      const mismatch = GenerationSnapshot.fromLoadedLeaves([
        { ...leaf, relativePath: "../notes.spec.ts" },
      ]);
      Assert.ok(mismatch._tag === "Failure");
      Assert.hasTag(mismatch.failure, "SnapshotError");
      Assert.propertyEquals(mismatch.failure, "reason", "NoncanonicalPath");
      Assert.propertyEquals(
        mismatch.failure,
        "relativePath",
        "../notes.spec.ts",
      );
      const result = GenerationSnapshot.fromLoadedLeaves([
        { ...leaf, relativePath: "" },
      ]);
      Assert.ok(result._tag === "Failure");
      Assert.hasTag(result.failure, "SnapshotError");
      Assert.propertyEquals(result.failure, "reason", "NoncanonicalPath");
    });

    yield* Test.test(
      "rejects duplicate loaded leaves without changing the previous snapshot",
    )(function* () {
      const leaf = yield* loadLeaf("notes.spec.ts");
      const snapshot = fromLoadedLeaves([leaf]);
      const duplicated = GenerationSnapshot.fromLoadedLeaves([leaf, leaf]);
      Assert.ok(duplicated._tag === "Failure");
      Assert.hasTag(duplicated.failure, "SnapshotError");
      Assert.propertyEquals(duplicated.failure, "reason", "DuplicateLeaf");
      Assert.propertyEquals(
        duplicated.failure,
        "relativePath",
        "notes.spec.ts",
      );
      Assert.equals(
        GenerationSnapshot.update(snapshot, [leaf, leaf]),
        duplicated,
      );
      Assert.strictEquals(HashMap.size(snapshot.leaves), 1);
    });

    yield* Test.test(
      "roundtrips only metadata without forcing schemas or changing inputs",
    )(function* () {
      const fields = Spy.make<typeof makeFields>(makeFields);
      const table = Table.make(fields)("notes");
      const args = Spy.make<typeof makeArgs>(makeArgs);
      const returns = Spy.make<() => typeof table.Doc>(() => table.Doc);
      const error = Spy.make<() => typeof Schema.String>(() => Schema.String);
      const fn = FunctionSpec.publicQuery({
        name: "zebra",
        args,
        returns,
        error,
      });
      const empty = GroupSpec.withName("originalEmpty", GroupSpec.make());
      const node = GroupSpec.withName(
        "originalNode",
        GroupSpec.makeNode(),
      ).addFunction(nodeAction("run"));
      const spec = GroupSpec.addGroupsAt(
        GroupSpec.withName("notTheFilesystemName", GroupSpec.make())
          .addFunction(fn)
          .addFunction(query("alpha")),
        { ["empty"]: GroupSpec.addGroupsAt(empty, { ["node"]: node }) },
      );
      const functions = spec.functions;
      const authoredGroups = spec.groups;
      const leaf = yield* loadLeaf("nested/notes.spec.ts", spec);
      const leaves = [leaf];
      const snapshot = fromLoadedLeaves(leaves);
      const summary = getLeaf(snapshot, leaf.relativePath);
      Assert.equals(summary.functionNames, ["zebra", "alpha"]);
      Assert.equals(summary.groups, {
        empty: {
          runtime: "Convex",
          functionNames: [],
          groups: {
            node: { runtime: "Node", functionNames: ["run"], groups: {} },
          },
        },
      });
      const encoded = yield* Schema.encodeEffect(codec)(snapshot);
      Assert.equals(encoded, [
        [
          "nested/notes.spec.ts",
          {
            runtime: "Convex",
            functionNames: ["zebra", "alpha"],
            groups: {
              empty: {
                runtime: "Convex",
                functionNames: [],
                groups: {
                  node: {
                    runtime: "Node",
                    functionNames: ["run"],
                    groups: {},
                  },
                },
              },
            },
          },
        ],
      ]);
      const decoded = roundtrip(snapshot);
      Assert.equals(
        Array.map(
          [...GenerationSnapshot.functionPaths(decoded)],
          FunctionPath.toString,
        ).sort(),
        [
          "nested.notes.alpha",
          "nested.notes.empty.node.run",
          "nested.notes.zebra",
        ],
      );
      Assert.strictEquals(
        Schema.toEquivalence(FunctionPaths.FunctionPaths)(
          GenerationSnapshot.functionPaths(snapshot),
          GenerationSnapshot.functionPaths(decoded),
        ),
        true,
      );
      Assert.equals(GenerationSnapshot.diff(snapshot, decoded), {
        removed: [],
        changed: [],
      });
      Assert.strictEquals(
        Schema.is(GenerationSnapshot.GenerationSnapshot)(decoded),
        true,
      );
      Assert.strictEquals(leaves.length, 1);
      Assert.strictEquals(leaves[0], leaf);
      Assert.strictEquals(leaf.spec, spec);
      Assert.strictEquals(spec.functions, functions);
      Assert.equals(Record.keys(functions), ["zebra", "alpha"]);
      Assert.strictEquals(spec.groups, authoredGroups);
      Assert.strictEquals(spec.name, "notTheFilesystemName");
      Assert.strictEquals(empty.name, "originalEmpty");
      Assert.strictEquals(node.name, "originalNode");
      for (const thunk of [fields, args, returns, error]) {
        Assert.strictEquals(Spy.args(thunk).length, 0);
      }
    });

    yield* Test.test(
      "replaces supplied leaves while retaining untouched summaries and the prior snapshot",
    )(function* () {
      const first = yield* loadLeaf(
        "notes.spec.ts",
        GroupSpec.make().addFunction(query("list")),
      );
      const untouched = yield* loadLeaf(
        "other.spec.ts",
        GroupSpec.make().addFunction(query("get")),
      );
      const before = fromLoadedLeaves([first, untouched]);
      const replacement = yield* loadLeaf(
        "notes.spec.ts",
        GroupSpec.makeNode().addFunction(nodeAction("run")),
      );
      const added = yield* loadLeaf("renamed.spec.ts");
      const after = update(before, [replacement, added]);
      Assert.strictEquals(HashMap.size(before.leaves), 2);
      Assert.strictEquals(HashMap.size(after.leaves), 3);
      Assert.strictEquals(
        getLeaf(after, "other.spec.ts"),
        getLeaf(before, "other.spec.ts"),
      );
      Assert.equals(getLeaf(before, "notes.spec.ts").functionNames, ["list"]);
      const updatedLeaf = getLeaf(after, "notes.spec.ts");
      Assert.strictEquals(updatedLeaf.runtime, "Node");
      Assert.equals(updatedLeaf.functionNames, ["run"]);
      Assert.strictEquals(update(before, []), before);
    });

    yield* Test.test(
      "diffs generated modules for additions, removal of the last function, and leaf renames",
    )(function* () {
      const old = yield* loadLeaf(
        "old.spec.ts",
        GroupSpec.make().addFunction(query("list")),
      );
      const before = fromLoadedLeaves([old]);
      const renamed = yield* loadLeaf("renamed.spec.ts", old.spec);
      const after = fromLoadedLeaves([renamed]);
      Assert.equals(GenerationSnapshot.diff(before, after), {
        removed: [GroupPath.make(["old"])],
        changed: [
          {
            path: GroupPath.make(["renamed"]),
            runtime: "Convex",
            functionNames: ["list"],
          },
        ],
      });
      const empty = fromLoadedLeaves([yield* loadLeaf("old.spec.ts")]);
      Assert.equals(GenerationSnapshot.diff(before, empty), {
        removed: [GroupPath.make(["old"])],
        changed: [],
      });
      Assert.equals(GenerationSnapshot.diff(empty, before), {
        removed: [],
        changed: [
          {
            path: GroupPath.make(["old"]),
            runtime: "Convex",
            functionNames: ["list"],
          },
        ],
      });
      Assert.equals(GenerationSnapshot.diff(before, fromLoadedLeaves([])), {
        removed: [GroupPath.make(["old"])],
        changed: [],
      });
      Assert.equals(
        GenerationSnapshot.plan(after, [GroupPath.make(["old"])]),
        GenerationSnapshot.diff(before, after),
      );
    });

    yield* Test.test(
      "ignores equivalent evaluations and empty groups but detects nested runtime and export changes",
    )(function* () {
      const original = GroupSpec.addGroupsAt(
        GroupSpec.make().addFunction(query("b")).addFunction(query("a")),
        { ["nested"]: GroupSpec.make().addFunction(query("run")) },
      );
      const before = fromLoadedLeaves([
        yield* loadLeaf("notes.spec.ts", original),
      ]);
      const equivalent = GroupSpec.addGroupsAt(
        GroupSpec.addGroupsAt(
          GroupSpec.make().addFunction(query("a")).addFunction(query("b")),
          { ["nested"]: GroupSpec.make().addFunction(query("run")) },
        ),
        { ["empty"]: GroupSpec.makeNode() },
      );
      const reevaluated = fromLoadedLeaves([
        yield* loadLeaf("notes.spec.ts", equivalent),
      ]);
      Assert.equals(GenerationSnapshot.diff(before, roundtrip(reevaluated)), {
        removed: [],
        changed: [],
      });
      const changed = GroupSpec.addGroupsAt(
        GroupSpec.make().addFunction(query("a")).addFunction(query("renamed")),
        { ["nested"]: GroupSpec.makeNode().addFunction(nodeAction("run")) },
      );
      const after = update(before, [yield* loadLeaf("notes.spec.ts", changed)]);
      const result = GenerationSnapshot.diff(before, after);
      Assert.equals(result.removed, []);
      Assert.strictEquals(result.changed.length, 2);
      Assert.containsAll(result.changed, [
        {
          path: GroupPath.make(["notes"]),
          runtime: "Convex",
          functionNames: ["a", "renamed"],
        },
        {
          path: GroupPath.make(["notes", "nested"]),
          runtime: "Node",
          functionNames: ["run"],
        },
      ]);
    });
  });

  for (const { name, pathLayer, sep } of [
    { name: "POSIX", pathLayer: NodePath.layerPosix, sep: "/" },
    { name: "Windows", pathLayer: NodePath.layerWin32, sep: "\\" },
  ]) {
    yield* Test.suite({
      label: `GenerationSnapshot collisions from ${name} paths`,
      shared: Layer.merge(baseLayer, pathLayer),
    })(function* () {
      for (const { kind, intermediate } of [
        { kind: "function", intermediate: false },
        { kind: "function", intermediate: true },
        { kind: "group", intermediate: false },
        { kind: "group", intermediate: true },
      ] as const) {
        yield* Test.test(
          `matches loaded-leaf ${kind} collisions with missing intermediate=${intermediate}`,
        )(function* () {
          const parentSpec =
            kind === "function"
              ? GroupSpec.make().addFunction(query("archived"))
              : GroupSpec.addGroupsAt(GroupSpec.make(), {
                  ["archived"]: GroupSpec.makeNode(),
                });
          const parent = yield* loadLeaf(
            Array.join(["nested", "notes.spec.ts"], sep),
            parentSpec,
          );
          const childSegments = intermediate
            ? ["nested", "notes", "archived", "deep.spec.ts"]
            : ["nested", "notes", "archived.spec.ts"];
          const child = yield* loadLeaf(
            Array.join(childSegments, sep),
            GroupSpec.makeNode().addFunction(nodeAction("run")),
          );
          const leaves = [child, parent];
          const expected = ParentChildNameCollisionError.make({
            parentSpecPath: "nested/notes.spec.ts",
            childSpecPath: Array.join(childSegments, "/"),
            collisionKind: kind,
            collisionName: "archived",
          });
          const actual = GenerationSnapshot.fromLoadedLeaves(leaves);
          Assert.ok(actual._tag === "Failure");
          Assert.equals(actual.failure, expected);
          Assert.hasTag(actual.failure, "ParentChildNameCollisionError");
          Assert.propertyEquals(
            actual.failure,
            "parentSpecPath",
            "nested/notes.spec.ts",
          );
          Assert.propertyEquals(
            actual.failure,
            "childSpecPath",
            Array.join(childSegments, "/"),
          );
          Assert.propertyEquals(actual.failure, "collisionKind", kind);
          Assert.propertyEquals(actual.failure, "collisionName", "archived");
          const entries = Array.flatMap([child, parent], (leaf) => {
            const encoded = pipe(
              fromLoadedLeaves([leaf]),
              Schema.encodeResult(codec),
              Result.getOrThrow,
            );
            return pipe(
              encoded,
              Schema.decodeUnknownResult(Schema.Array(Schema.Json)),
              Result.getOrThrow,
            );
          });
          Assert.equals(GenerationSnapshot.parse(entries), actual);
          const decoded = Schema.decodeResult(codec)(entries);
          Assert.ok(decoded._tag === "Failure");
          Assert.includes(decoded.failure.message, "nested/notes.spec.ts");
          Assert.includes(
            decoded.failure.message,
            Array.join(childSegments, "/"),
          );
        });
      }

      yield* Test.test(
        "checks updated leaves against untouched ancestors and descendants",
      )(function* () {
        const parent = yield* loadLeaf("notes.spec.ts");
        const child = yield* loadLeaf(
          Array.join(["notes", "archived", "deep.spec.ts"], sep),
        );
        const before = fromLoadedLeaves([parent, child]);
        const replacement = yield* loadLeaf(
          "notes.spec.ts",
          GroupSpec.makeNode().addFunction(nodeAction("archived")),
        );
        const result = GenerationSnapshot.update(before, [replacement]);
        Assert.ok(result._tag === "Failure");
        Assert.ok(result.failure._tag === "ParentChildNameCollisionError");
        Assert.strictEquals(result.failure.collisionKind, "function");
        Assert.equals(getLeaf(before, "notes.spec.ts").functionNames, []);
        Assert.strictEquals(
          Schema.is(GenerationSnapshot.GenerationSnapshot)(before),
          true,
        );
        const parentOnly = fromLoadedLeaves([replacement]);
        Assert.equals(GenerationSnapshot.update(parentOnly, [child]), result);
      });

      yield* Test.test(
        "accepts noncolliding roots, absent parents, and unrelated nested names",
      )(function* () {
        const parent = yield* loadLeaf(
          "notes.spec.ts",
          GroupSpec.addGroupsAt(GroupSpec.make().addFunction(query("list")), {
            ["other"]: GroupSpec.addGroupsAt(GroupSpec.make(), {
              ["archived"]: GroupSpec.make(),
            }),
          }),
        );
        const child = yield* loadLeaf(
          Array.join(["notes", "archived.spec.ts"], sep),
          GroupSpec.makeNode(),
        );
        const orphan = yield* loadLeaf(
          Array.join(["missing", "archived.spec.ts"], sep),
        );
        const sibling = yield* loadLeaf(
          Array.join(["notesAndMore", "list.spec.ts"], sep),
        );
        const leaves = [parent, child, orphan, sibling];
        const result = GenerationSnapshot.fromLoadedLeaves(leaves);
        Assert.ok(result._tag === "Success");
        Assert.strictEquals(HashMap.size(roundtrip(result.success).leaves), 4);
      });
    });
  }
});
