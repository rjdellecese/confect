import * as Option from "effect/Option";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { cell, diagrams, keys, renderDiagrams, track } from "./streamDiagrams";

const block = (name: string): string =>
  `{/* stream-diagram: ${name} */}\n\`\`\`text\nstale\n\`\`\``;

const columnOf = (text: string | undefined, label: string) =>
  Option.getOrThrow(Str.indexOf(label)(text ?? ""));

test("tracks and their keys share columns", () => {
  const [name, elements] = Str.split("\n")(
    track("by_text", ["n1", undefined, "n2"]),
  );
  const beneath = keys(["[apple,1]", undefined, "[banana,2]"]);
  expect(name).toBe("by_text");
  expect(
    elements === undefined ? undefined : Str.startsWith("╰")(elements),
  ).toBe(true);
  // Same width before the end marker, so keys sit beneath their elements.
  expect(elements?.length).toBe(beneath.length + 1);
  expect(columnOf(elements, "n2")).toBe(columnOf(beneath, "[banana,2]"));
  expect(cell("n1")).toHaveLength(cell("(n6)").length);
});

test("a track that starts later lines up with the outer track's columns", () => {
  const [, outer] = Str.split("\n")(track("admin", ["n1", undefined, "n4"]));
  const [name, inner] = Str.split("\n")(track("of n4", ["c3"], "┤", 2));
  // The corner sits under the name, and the inner element under the outer one.
  expect(columnOf(inner, "╰")).toBe(columnOf(name, "of n4"));
  expect(columnOf(inner, "c3")).toBe(columnOf(outer, "n4"));
});

test("renders every marked block and leaves the rest of the page alone", () => {
  const page = `intro\n${Array.join(Array.map(Record.keys(diagrams), block), "\n\n")}\noutro`;
  const full = Effect.runSync(renderDiagrams(page));
  expect(Str.startsWith("intro\n")(full)).toBe(true);
  expect(Str.endsWith("\noutro")(full)).toBe(true);
  expect(full).not.toContain("stale");
  for (const diagram of Record.values(diagrams))
    expect(full).toContain(diagram);
});

test.each([
  ["legend", "has no block for"],
  ["nope", "unknown diagram: nope"],
] as const)("rejects an incomplete page containing only %s", (name, reason) => {
  const error = renderDiagrams(block(name)).pipe(Effect.flip, Effect.runSync);
  expect(error.message).toContain(reason);
});
