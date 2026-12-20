import type { Source } from "@confect/compiler";
import { Evaluation } from "@confect/compiler";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const spec = {
  role: "spec",
  file: "/app/confect/jobs.spec.ts",
  path: "confect/jobs.spec.ts",
  exportName: "default",
} as const;

it("requires Node groups to declare actions without context reuse", () => {
  type NodeGroup = Extract<Evaluation.Declaration, { runtime: "Node" }>;
  expectTypeOf<
    NodeGroup["functions"][number]["kind"]
  >().toEqualTypeOf<"action">();
  expectTypeOf<NodeGroup["reuseContext"]>().toEqualTypeOf<false>();
  expectTypeOf<typeof Source.Impl.Type>().not.toExtend<
    Parameters<typeof Evaluation.inspect>[0][number]
  >();
  const job = {
    name: "job",
    kind: "action",
    visibility: "public",
    provenance: "Confect",
    middleware: [],
  };
  const node = {
    role: "spec",
    path: spec.path,
    runtime: "Node",
    reuseContext: false,
    middleware: [],
    functions: [job],
  };
  const valid = Schema.is(Evaluation.Declaration);
  expect(valid(node)).toBe(true);
  expect(valid({ ...node, reuseContext: true })).toBe(false);
  expect(valid({ ...node, functions: [{ ...job, kind: "query" }] })).toBe(
    false,
  );
  expect(valid({ ...node, functions: [{ ...job, kind: "mutation" }] })).toBe(
    false,
  );
});

it("rejects incomplete positions, unrelated fields and contradictory worker results", () => {
  expectTypeOf<{ line: 1 }>().not.toExtend<
    Evaluation.ImportError["position"]
  >();
  expectTypeOf<"position">().not.toExtend<
    keyof Evaluation.InvalidExportError
  >();
  const diagnostic = {
    _tag: "ImportError",
    source: spec,
    path: spec.file,
    cause: "failed",
    dependencies: [spec.file],
  };
  const options = { onExcessProperty: "error" } as const;
  expect(
    Schema.decodeUnknownResult(Evaluation.Response)(diagnostic, options)._tag,
  ).toBe("Success");
  const invalid = [
    { _tag: "Success", report: { dependencies: [], declarations: [] } },
    { ...diagnostic, position: { line: 1 } },
    { ...diagnostic, position: { line: 0, column: 1 } },
    { ...diagnostic, _tag: "InvalidExportError" },
    { ...diagnostic, report: { dependencies: [], declarations: [] } },
    {
      _tag: "Success",
      report: {
        dependencies: ["/app/confect/tables/items.ts"],
        declarations: [
          {
            role: "table",
            path: "confect/tables/items.ts",
            runtime: "Node",
          },
        ],
      },
    },
  ];
  expect(
    Array.every(
      invalid,
      (message) =>
        Schema.decodeUnknownResult(Evaluation.Response)(message, options)
          ._tag === "Failure",
    ),
  ).toBe(true);
});

it.effect("validates requests before starting a worker", () =>
  Effect.gen(function* () {
    const invalid = { ...spec, file: "relative/confect/jobs.spec.ts" } as const;
    const error = yield* Effect.flip(Evaluation.inspect([invalid]));
    expect(Evaluation.InvalidRequestError.is(error)).toBe(true);
    expect(error.dependencies).toEqual([]);
    const empty = yield* Evaluation.inspect([]);
    expect(empty).toEqual({
      declarations: [],
      dependencies: [],
    });
  }),
);
