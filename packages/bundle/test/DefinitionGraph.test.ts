import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DefinitionGraph from "../src/internal/DefinitionGraph";

const Dependencies = Schema.Record(
  DefinitionGraph.DefinitionPath,
  Schema.Array(DefinitionGraph.DefinitionPath),
);
const checkCycles = (input: typeof Dependencies.Encoded) =>
  Schema.decodeResult(Dependencies)(input).pipe(
    Result.getOrThrow,
    DefinitionGraph.checkCycles,
  );

const definitionPaths = Array.makeBy(2000, (index) => `local/${index}`);
const chain = Record.fromEntries(
  Array.map(
    definitionPaths,
    (definitionPath, index) =>
      [definitionPath, definitionPaths.slice(index + 1, index + 2)] as const,
  ),
);

it("finishes a deep chain without exhausting the call stack", () => {
  const finished = Result.getOrThrow(checkCycles(chain));
  expect(HashSet.size(finished)).toBe(definitionPaths.length);
});

it("reports the full path to a deep back edge", () => {
  const repeated = definitionPaths[1000];
  const failure = checkCycles({
    ...chain,
    [Array.lastNonEmpty(definitionPaths)]: [repeated],
  }).pipe(Result.flip, Result.getOrThrow);
  expect(DefinitionGraph.DefinitionCycleError.is(failure)).toBe(true);
  expect(failure.definitionPaths).toEqual([...definitionPaths, repeated]);
});

it("accepts shared dependencies across siblings and roots", () => {
  const finished = Result.getOrThrow(
    checkCycles({
      A: ["B", "C"],
      B: ["D"],
      C: ["D"],
      D: [],
      E: ["B"],
    }),
  );
  expect(HashSet.size(finished)).toBe(5);
});

it("reports the first cycle in root and dependency order with its prefix", () => {
  const failure = checkCycles({
    A: ["leaf", "B", "Alternative"],
    "0other": ["0other"],
    Alternative: ["Alternative"],
    B: ["C"],
    C: ["B"],
    leaf: [],
  }).pipe(Result.flip, Result.getOrThrow);
  expect(failure.definitionPaths).toEqual(["A", "B", "C", "B"]);
  expect(failure.message).toBe("Component dependency cycle: A → B → C → B");
});
