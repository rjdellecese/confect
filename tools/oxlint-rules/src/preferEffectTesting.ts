import { Diagnostic, Rule, RuleContext, Visitor } from "effect-oxlint";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

export const preferEffectTesting = Rule.define({
  name: "prefer-effect-testing",
  meta: Rule.meta({
    type: "suggestion",
    description: "Use Effect's native test APIs instead of Vitest.",
    fixable: "code",
  }),
  *create() {
    const ctx = yield* RuleContext;
    return Visitor.on("ImportDeclaration", (node) => {
      if (
        node.source.value !== "vitest" &&
        node.source.value !== "@effect/vitest"
      ) {
        return Effect.void;
      }
      const diagnostic = Diagnostic.make({
        node,
        message:
          'Import Test, Assert and Spy from "effect/testing" and expectTypeOf from "expect-type" instead of using Vitest.',
      });
      const onlyTypeAssertions =
        Array.isArrayNonEmpty(node.specifiers) &&
        Array.every(
          node.specifiers,
          (specifier) =>
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "expectTypeOf",
        );
      return ctx.report(
        onlyTypeAssertions
          ? Diagnostic.withFix(
              diagnostic,
              Diagnostic.replaceText(node.source, '"expect-type"'),
            )
          : diagnostic,
      );
    });
  },
});
