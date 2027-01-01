import { Assert, Test } from "effect/testing";
import * as Array from "effect/Array";
import * as WatchGraph from "@confect/cli/WatchGraph";
import type * as esbuild from "esbuild";

const input = (
  ...imports: ReadonlyArray<string>
): esbuild.Metafile["inputs"][string] => ({
  bytes: 0,
  imports: Array.map(imports, (path) => ({ path, kind: "import-statement" })),
});

export default Test.root("WatchGraph")(function* () {
  yield* Test.fn(
    "finds transitive importers without including unrelated entry points",
  )(() => {
    const graph = WatchGraph.make(
      {
        inputs: {
          "a.impl.ts": input("shared.ts"),
          "b.impl.ts": input("shared.ts"),
          "c.impl.ts": input(),
          "shared.ts": input("helper.ts"),
          "helper.ts": input(),
        },
        outputs: {},
      },
      (file) => `/project/${file}`,
    );
    Assert.equals(
      [...WatchGraph.affected(graph, ["/project/helper.ts"])].sort(),
      [
        "/project/a.impl.ts",
        "/project/b.impl.ts",
        "/project/helper.ts",
        "/project/shared.ts",
      ],
    );
  });

  yield* Test.fn(
    "terminates on cycles and retains edges to removed dependencies",
  )(() => {
    const graph = WatchGraph.make(
      {
        inputs: { a: input("b"), b: input("a", "removed") },
        outputs: {},
      },
      (file) => file,
    );
    Assert.equals([...WatchGraph.affected(graph, ["removed"])].sort(), [
      "a",
      "b",
      "removed",
    ]);
  });

  yield* Test.fn("does not traverse external dependency names")(() => {
    const graph = WatchGraph.make(
      {
        inputs: {
          a: {
            bytes: 0,
            imports: [
              { path: "effect", kind: "import-statement", external: true },
            ],
          },
        },
        outputs: {},
      },
      (file) => file,
    );
    Assert.equals([...WatchGraph.affected(graph, ["effect"])], ["effect"]);
  });
});
