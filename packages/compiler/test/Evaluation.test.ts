import type * as Compiler from "@confect/compiler";
import { ConfectApp, Source } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Evaluation from "../src/internal/Evaluation";
import * as Inspection from "../src/internal/Inspection";

const groupSpec = Result.getOrThrow(
  Schema.decodeResult(Source.Spec)({
    role: "spec",
    absoluteFilePath: "/app/confect/jobs.spec.ts",
    logicalModulePath: "confect/jobs.spec.ts",
    exportName: "default",
  }),
);

const tableSource = Result.getOrThrow(
  Schema.decodeResult(Source.Table)({
    role: "table",
    absoluteFilePath: "/app/confect/tables/items.ts",
    logicalModulePath: "confect/tables/items.ts",
    exportName: "default",
  }),
);

const declarationKind = Match.type<Evaluation.Declaration>().pipe(
  Match.discriminatorsExhaustive("role")({
    table: (table) => {
      expectTypeOf<"runtime">().not.toExtend<keyof typeof table>();
      return table.role;
    },
    spec: (group) =>
      Match.value(group).pipe(
        Match.discriminatorsExhaustive("runtime")({
          Convex: (isolateGroup) => {
            expectTypeOf(isolateGroup.reuseContext).toEqualTypeOf<boolean>();
            expectTypeOf(isolateGroup.functionDeclarations)
              .items.toHaveProperty("functionType")
              .toEqualTypeOf<"query" | "mutation" | "action">();
            return isolateGroup.runtime;
          },
          Node: (nodeGroup) => {
            expectTypeOf(nodeGroup.reuseContext).toEqualTypeOf<false>();
            expectTypeOf(nodeGroup.functionDeclarations)
              .items.toHaveProperty("functionType")
              .toEqualTypeOf<"action">();
            return nodeGroup.runtime;
          },
        }),
      ),
  }),
);

it("narrows flat declarations exhaustively by role and then Spec runtime", () => {
  const tableDeclaration = {
    role: "table",
    logicalModulePath: tableSource.logicalModulePath,
  };
  const specDeclaration = {
    role: "spec",
    logicalModulePath: groupSpec.logicalModulePath,
    reuseContext: false,
    functionDeclarations: [],
    middlewareKeys: [],
  };
  const convexSpecDeclaration = {
    ...specDeclaration,
    runtime: "Convex",
    reuseContext: true,
  };
  const nodeSpecDeclaration = { ...specDeclaration, runtime: "Node" };
  for (const [declaration, expectedKind] of [
    [tableDeclaration, "table"],
    [convexSpecDeclaration, "Convex"],
    [nodeSpecDeclaration, "Node"],
  ] as const) {
    const decodedDeclaration = Result.getOrThrow(
      Schema.decodeUnknownResult(Evaluation.Declaration)(declaration),
    );
    expect(decodedDeclaration).toEqual(declaration);
    expect(declarationKind(decodedDeclaration)).toBe(expectedKind);
  }
  for (const invalidDeclaration of [
    { ...tableDeclaration, runtime: "Convex" },
    specDeclaration,
    { ...specDeclaration, runtime: "Browser" },
    { ...nodeSpecDeclaration, reuseContext: true },
  ]) {
    expect(
      Schema.decodeUnknownResult(Evaluation.Declaration)(invalidDeclaration, {
        onExcessProperty: "error",
      })._tag,
    ).toBe("Failure");
  }
});

it("requires Node groups to declare actions without context reuse", () => {
  type NodeGroup = Extract<Evaluation.Declaration, { runtime: "Node" }>;
  expectTypeOf<
    NodeGroup["functionDeclarations"][number]["functionType"]
  >().toEqualTypeOf<"action">();
  expectTypeOf<NodeGroup["reuseContext"]>().toEqualTypeOf<false>();
  expectTypeOf<typeof Source.Impl.Type>().not.toExtend<
    Parameters<typeof Inspection.inspect>[0][number]
  >();
  const jobAction = {
    functionName: "job",
    functionType: "action",
    functionVisibility: "public",
    functionProvenance: "Confect",
    middlewareKeys: [],
  };
  const nodeGroupDeclaration = {
    role: "spec",
    logicalModulePath: groupSpec.logicalModulePath,
    runtime: "Node",
    reuseContext: false,
    middlewareKeys: [],
    functionDeclarations: [jobAction],
  };
  const isDeclaration = Schema.is(Evaluation.Declaration);
  expect(isDeclaration(nodeGroupDeclaration)).toBe(true);
  expect(isDeclaration({ ...nodeGroupDeclaration, reuseContext: true })).toBe(
    false,
  );
  expect(
    isDeclaration({
      ...nodeGroupDeclaration,
      functionDeclarations: [{ ...jobAction, functionType: "query" }],
    }),
  ).toBe(false);
  expect(
    isDeclaration({
      ...nodeGroupDeclaration,
      functionDeclarations: [{ ...jobAction, functionType: "mutation" }],
    }),
  ).toBe(false);
});

it.effect(
  "rejects incomplete positions, unrelated fields and contradictory worker results",
  () =>
    Effect.gen(function* () {
      expectTypeOf<{ line: 1 }>().not.toExtend<
        ConfectApp.ImportError["position"]
      >();
      expectTypeOf<"position">().not.toExtend<
        keyof ConfectApp.InvalidExportError
      >();
      expectTypeOf<"Evaluation" | "Helpers" | "ValidatedHelpers">()
        .extract<keyof typeof Compiler>()
        .toBeNever();
      expectTypeOf<
        | "Response"
        | "run"
        | "fromWorkerMessage"
        | "validate"
        | "inspect"
        | "InvalidRequestError"
      >()
        .extract<keyof typeof ConfectApp>()
        .toBeNever();
      const importDiagnostic = {
        _tag: "ImportError",
        inspectableSource: groupSpec,
        absoluteFilePath: groupSpec.absoluteFilePath,
        cause: "failed",
        dependencyPaths: [groupSpec.absoluteFilePath],
      };
      const decodeFailure = (workerMessage: unknown) =>
        Effect.flip(Evaluation.fromWorkerMessage([groupSpec], workerMessage));
      const importError = yield* decodeFailure(importDiagnostic);
      expect(ConfectApp.ImportError.is(importError)).toBe(true);
      const invalidResponses = [
        {
          _tag: "Success",
          evaluation: { dependencyPaths: [], declarations: [] },
        },
        { ...importDiagnostic, position: { line: 1 } },
        { ...importDiagnostic, position: { line: 0, column: 1 } },
        { ...importDiagnostic, _tag: "InvalidExportError" },
        {
          ...importDiagnostic,
          evaluation: { dependencyPaths: [], declarations: [] },
        },
        { ...importDiagnostic, absoluteFilePath: "/app/other.ts" },
        {
          ...importDiagnostic,
          inspectableSource: tableSource,
          dependencyPaths: [
            groupSpec.absoluteFilePath,
            tableSource.absoluteFilePath,
          ],
        },
        {
          _tag: "Success",
          evaluation: {
            dependencyPaths: [tableSource.absoluteFilePath],
            declarations: [
              {
                role: "table",
                logicalModulePath: tableSource.logicalModulePath,
                runtime: "Node",
              },
            ],
          },
        },
      ];
      yield* Effect.forEach(
        invalidResponses,
        (invalidResponse) =>
          Effect.gen(function* () {
            const invalidResponseError = yield* decodeFailure(invalidResponse);
            expect(
              ConfectApp.InvalidResponseError.is(invalidResponseError),
            ).toBe(true);
            expect(invalidResponseError.dependencyPaths).toEqual([
              groupSpec.absoluteFilePath,
            ]);
          }),
        { concurrency: 1 },
      );
    }),
);

it.effect("checks reported import paths before adding checked paths", () =>
  Effect.gen(function* () {
    const absoluteFilePath = String.raw`C:\app\shared.ts`;
    const dependencyPaths = [groupSpec.absoluteFilePath, absoluteFilePath];
    const diagnostic = {
      _tag: "ImportError",
      inspectableSource: groupSpec,
      absoluteFilePath,
      cause: "failed",
      dependencyPaths,
    };
    const failure = yield* Effect.flip(
      Evaluation.fromWorkerMessage([groupSpec], diagnostic),
    );
    expect(failure).toMatchObject(diagnostic);
    const missingImport = yield* Effect.flip(
      Evaluation.fromWorkerMessage(
        [groupSpec],
        { ...diagnostic, absoluteFilePath: tableSource.absoluteFilePath },
        [tableSource.absoluteFilePath],
      ),
    );
    expect(ConfectApp.InvalidResponseError.is(missingImport)).toBe(true);
  }),
);

it.effect(
  "correlates each declaration with its request and requires complete, absolute, sorted, unique watch paths",
  () =>
    Effect.gen(function* () {
      const groupDeclaration = {
        role: groupSpec.role,
        logicalModulePath: groupSpec.logicalModulePath,
        runtime: "Node",
        reuseContext: false,
        middlewareKeys: [],
        functionDeclarations: [],
      };
      const tableDeclaration = {
        role: tableSource.role,
        logicalModulePath: tableSource.logicalModulePath,
      };
      const declarations = [tableDeclaration, groupDeclaration];
      const dependencyPaths = [
        groupSpec.absoluteFilePath,
        tableSource.absoluteFilePath,
      ];
      const decodeEvaluation = (evaluation: unknown) =>
        Evaluation.fromWorkerMessage([tableSource, groupSpec], {
          _tag: "Success",
          evaluation,
        });
      const evaluation = yield* decodeEvaluation({
        declarations,
        dependencyPaths,
      });
      expect(evaluation).toEqual({ declarations, dependencyPaths });
      expectTypeOf(evaluation).toEqualTypeOf<Evaluation.Evaluation>();
      const fabricatedEvaluation = {
        declarations: evaluation.declarations,
        dependencyPaths: evaluation.dependencyPaths,
      };
      expectTypeOf(fabricatedEvaluation).not.toExtend<Evaluation.Evaluation>();
      const invalidEvaluations = [
        { dependencyPaths, declarations: [tableDeclaration] },
        { dependencyPaths, declarations: [...declarations, groupDeclaration] },
        { dependencyPaths, declarations: [groupDeclaration, tableDeclaration] },
        {
          dependencyPaths,
          declarations: [
            tableDeclaration,
            { ...groupDeclaration, logicalModulePath: "confect/other.spec.ts" },
          ],
        },
        { dependencyPaths, declarations: [tableDeclaration, tableDeclaration] },
        { declarations, dependencyPaths: [groupSpec.absoluteFilePath] },
        {
          declarations,
          dependencyPaths: [
            tableSource.absoluteFilePath,
            groupSpec.absoluteFilePath,
          ],
        },
        {
          declarations,
          dependencyPaths: [...dependencyPaths, tableSource.absoluteFilePath],
        },
        { declarations, dependencyPaths: [...dependencyPaths, "relative.ts"] },
      ];
      yield* Effect.forEach(
        invalidEvaluations,
        (invalidEvaluation) =>
          Effect.gen(function* () {
            const invalidResponseError = yield* Effect.flip(
              decodeEvaluation(invalidEvaluation),
            );
            expect(
              ConfectApp.InvalidResponseError.is(invalidResponseError),
            ).toBe(true);
            expect(invalidResponseError.dependencyPaths).toEqual(
              dependencyPaths,
            );
          }),
        { concurrency: 1 },
      );
    }),
);

it.effect(
  "checks roles even when the same logical path fits both declaration shapes",
  () =>
    Effect.gen(function* () {
      const tableWithSpecSuffix = yield* Schema.decodeEffect(Source.Table)({
        ...tableSource,
        absoluteFilePath: "/app/confect/tables/jobs.spec.ts",
        logicalModulePath: "confect/tables/jobs.spec.ts",
      });
      const groupDeclaration = {
        role: "spec",
        logicalModulePath: tableWithSpecSuffix.logicalModulePath,
        runtime: "Node",
        reuseContext: false,
        middlewareKeys: [],
        functionDeclarations: [],
      };
      expect(Schema.is(Evaluation.Declaration)(groupDeclaration)).toBe(true);
      const invalidResponseError = yield* Effect.flip(
        Evaluation.fromWorkerMessage([tableWithSpecSuffix], {
          _tag: "Success",
          evaluation: {
            declarations: [groupDeclaration],
            dependencyPaths: [tableWithSpecSuffix.absoluteFilePath],
          },
        }),
      );
      expect(ConfectApp.InvalidResponseError.is(invalidResponseError)).toBe(
        true,
      );
    }),
);

layer(NodeServices.layer)("Inspection.inspect", (test) => {
  test.effect("validates requests before starting a worker", () =>
    Effect.gen(function* () {
      const invalidGroupSpec = {
        ...groupSpec,
        absoluteFilePath: "relative/confect/jobs.spec.ts",
      } as const;
      const invalidRequestError = yield* Effect.flip(
        Inspection.inspect([invalidGroupSpec]),
      );
      expect(Inspection.InvalidRequestError.is(invalidRequestError)).toBe(true);
      expect(invalidRequestError.dependencyPaths).toEqual([]);
      const emptyEvaluation = yield* Inspection.inspect([]);
      expect(emptyEvaluation).toEqual({
        declarations: [],
        dependencyPaths: [],
      });
    }),
  );
});
