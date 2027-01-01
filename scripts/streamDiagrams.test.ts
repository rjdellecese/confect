import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { Assert, Test } from "effect/testing";
import { cell, diagrams, keys, renderDiagrams, track } from "./streamDiagrams";

const block = (name: string): string =>
  `{/* stream-diagram: ${name} */}\n\`\`\`text\nstale\n\`\`\``;

const columnOf = (text: string | undefined, label: string) =>
  Option.getOrThrow(String.indexOf(label)(text ?? ""));

export default Test.root("streamDiagrams")(function* () {
  yield* Test.fn("tracks and their keys share columns")(() => {
    const [name, elements] = String.split("\n")(
      track("by_text", ["n1", undefined, "n2"]),
    );
    const beneath = keys(["[apple,1]", undefined, "[banana,2]"]);
    Assert.strictEquals(name, "by_text");
    Assert.defined(elements);
    Assert.startsWith(elements, "╰");
    // Same width before the end marker, so keys sit beneath their elements.
    Assert.strictEquals(elements.length, beneath.length + 1);
    Assert.strictEquals(
      columnOf(elements, "n2"),
      columnOf(beneath, "[banana,2]"),
    );
    Assert.strictEquals(cell("n1").length, cell("(n6)").length);
  });

  yield* Test.fn(
    "a track that starts later lines up with the outer track's columns",
  )(() => {
    const [, outer] = String.split("\n")(
      track("admin", ["n1", undefined, "n4"]),
    );
    const [name, inner] = String.split("\n")(track("of n4", ["c3"], "┤", 2));
    // The corner sits under the name, and the inner element under the outer one.
    Assert.strictEquals(columnOf(inner, "╰"), columnOf(name, "of n4"));
    Assert.strictEquals(columnOf(inner, "c3"), columnOf(outer, "n4"));
  });

  yield* Test.test(
    "renders every marked block and leaves the rest of the page alone",
  )(function* () {
    const page = `intro\n${Array.join(Array.map(Record.keys(diagrams), block), "\n\n")}\noutro`;
    const full = yield* renderDiagrams(page);
    Assert.startsWith(full, "intro\n");
    Assert.endsWith(full, "\noutro");
    Assert.notIncludes(full, "stale");
    for (const diagram of Record.values(diagrams)) {
      Assert.includes(full, diagram);
    }
  });

  for (const { name, reason } of [
    { name: "legend", reason: "has no block for" },
    { name: "nope", reason: "unknown diagram: nope" },
  ]) {
    yield* Test.test(`rejects an incomplete page containing only ${name}`)(
      function* () {
        const error = yield* renderDiagrams(block(name)).pipe(Effect.flip);
        Assert.includes(error.message, reason);
      },
    );
  }
});
