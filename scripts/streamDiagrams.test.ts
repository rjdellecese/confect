import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { cell, diagrams, keys, renderDiagrams, track } from "./streamDiagrams";

const block = (name: string): string =>
  `{/* stream-diagram: ${name} */}\n\`\`\`text\nstale\n\`\`\``;

const columnOf = (text: string | undefined, label: string) =>
  Option.getOrThrow(String.indexOf(label)(text ?? ""));

it("tracks and their keys share columns", () => {
  const [name, elements] = String.split("\n")(
    track("by_text", ["n1", undefined, "n2"]),
  );
  const beneath = keys(["[apple,1]", undefined, "[banana,2]"]);
  expect(name).toBe("by_text");
  expect(
    elements === undefined ? undefined : String.startsWith("╰")(elements),
  ).toBe(true);
  // Same width before the end marker, so keys sit beneath their elements.
  expect(elements?.length).toBe(beneath.length + 1);
  expect(columnOf(elements, "n2")).toBe(columnOf(beneath, "[banana,2]"));
  expect(cell("n1")).toHaveLength(cell("(n6)").length);
});

it("a track that starts later lines up with the outer track's columns", () => {
  const [, outer] = String.split("\n")(track("admin", ["n1", undefined, "n4"]));
  const [name, inner] = String.split("\n")(track("of n4", ["c3"], "┤", 2));
  // The corner sits under the name, and the inner element under the outer one.
  expect(columnOf(inner, "╰")).toBe(columnOf(name, "of n4"));
  expect(columnOf(inner, "c3")).toBe(columnOf(outer, "n4"));
});

it.effect(
  "renders every marked block and leaves the rest of the page alone",
  () =>
    Effect.gen(function* () {
      const page = `intro\n${Array.join(Array.map(Record.keys(diagrams), block), "\n\n")}\noutro`;
      const full = yield* renderDiagrams(page);
      expect(String.startsWith("intro\n")(full)).toBe(true);
      expect(String.endsWith("\noutro")(full)).toBe(true);
      expect(full).not.toContain("stale");
      for (const diagram of Record.values(diagrams)) {
        expect(full).toContain(diagram);
      }
    }),
);

it.effect.each([
  { name: "legend", reason: "has no block for" },
  { name: "nope", reason: "unknown diagram: nope" },
])("rejects an incomplete page containing only $name", ({ name, reason }) =>
  Effect.gen(function* () {
    const error = yield* renderDiagrams(block(name)).pipe(Effect.flip);
    expect(error.message).toContain(reason);
  }),
);
