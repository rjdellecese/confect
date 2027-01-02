import type { ESTree, OxlintScope, OxlintSourceCode } from "effect-oxlint";
import { Diagnostic, Rule, RuleContext, Visitor } from "effect-oxlint";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

type Api = "testing" | "Test" | "case" | "suite";

const member = (base: Api | undefined, name: string): Api | undefined => {
  if (base === "testing" && name === "Test") {
    return "Test";
  }
  if (base === "Test") {
    switch (name) {
      case "root":
      case "suite":
        return "suite";
      case "test":
      case "fn":
      case "prop":
      case "model":
      case "concurrent":
        return "case";
    }
  }
  return undefined;
};

const resolveApi = (
  source: OxlintSourceCode,
  node: ESTree.Node,
  seen = new Set<ESTree.Node>(),
): Api | undefined => {
  if (seen.has(node)) {
    return undefined;
  }
  const next = new Set([...seen, node]);
  if (
    node.type === "MemberExpression" &&
    !node.optional &&
    !node.computed &&
    node.property.type === "Identifier"
  ) {
    return member(resolveApi(source, node.object, next), node.property.name);
  }
  if (node.type !== "Identifier") {
    return undefined;
  }
  for (
    let scope: OxlintScope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);
    if (variable === undefined) {
      continue;
    }
    if (
      variable.defs.length !== 1 ||
      Array.some(
        variable.references,
        (reference) => reference.isWrite() && !reference.init,
      )
    ) {
      return undefined;
    }
    const declaration = variable.defs[0].node;
    if (
      declaration.type === "VariableDeclarator" &&
      declaration.id.type === "Identifier" &&
      declaration.init !== null &&
      declaration.init !== undefined &&
      declaration.parent.type === "VariableDeclaration" &&
      declaration.parent.kind === "const"
    ) {
      return resolveApi(source, declaration.init, next);
    }
    if (
      (declaration.type !== "ImportSpecifier" &&
        declaration.type !== "ImportNamespaceSpecifier") ||
      declaration.parent.type !== "ImportDeclaration" ||
      declaration.parent.importKind === "type"
    ) {
      return undefined;
    }
    const path = declaration.parent.source.value;
    const base =
      path === "effect/testing"
        ? "testing"
        : path === "effect/testing/Test"
          ? "Test"
          : undefined;
    if (declaration.type === "ImportNamespaceSpecifier") {
      return base;
    }
    return declaration.importKind === "type"
      ? undefined
      : member(
          base,
          declaration.imported.type === "Identifier"
            ? declaration.imported.name
            : declaration.imported.value,
        );
  }
  return undefined;
};

const registration = (
  source: OxlintSourceCode,
  node: ESTree.CallExpression,
): "fix" | "report" | undefined => {
  let loop = false;
  let reportOnly = false;
  for (
    let parent: ESTree.Node | null = node.parent;
    parent !== null;
    parent = parent.parent
  ) {
    if (reportOnly) {
      if (
        parent.type === "CallExpression" &&
        parent.callee.type === "CallExpression" &&
        resolveApi(source, parent.callee.callee) === "case"
      ) {
        return undefined;
      }
      continue;
    }
    if (parent.type === "ForOfStatement") {
      loop = true;
    }
    if (
      parent.type !== "ArrowFunctionExpression" &&
      parent.type !== "FunctionExpression" &&
      parent.type !== "FunctionDeclaration"
    ) {
      continue;
    }
    const call: ESTree.Node | null = parent.parent;
    if (call?.type === "CallExpression" && call.arguments[0] === parent) {
      if (
        call.callee.type === "MemberExpression" &&
        !call.callee.computed &&
        call.callee.property.type === "Identifier" &&
        call.callee.property.name === "forEach"
      ) {
        reportOnly = true;
        continue;
      }
      const api = resolveApi(
        source,
        call.callee.type === "CallExpression"
          ? call.callee.callee
          : call.callee,
      );
      if (
        api === "suite" &&
        loop &&
        parent.type === "FunctionExpression" &&
        parent.generator &&
        !parent.async
      ) {
        return "fix";
      }
    }
    if (!loop) {
      return undefined;
    }
    reportOnly = true;
  }
  return loop || reportOnly ? "report" : undefined;
};

export const preferTestEach = Rule.define({
  name: "prefer-test-each",
  meta: Rule.meta({
    type: "suggestion",
    description: "Yield each parameterized test from a suite generator.",
    fixable: "code",
  }),
  *create() {
    const ctx = yield* RuleContext;
    return Visitor.on("CallExpression", (node) => {
      const statement = node.parent;
      if (
        (statement.type !== "ExpressionStatement" &&
          statement.type !== "ArrowFunctionExpression") ||
        node.optional ||
        node.callee.type !== "CallExpression" ||
        node.callee.optional ||
        resolveApi(ctx.sourceCode, node.callee.callee) !== "case"
      ) {
        return Effect.void;
      }
      const action = registration(ctx.sourceCode, node);
      if (action === undefined) {
        return Effect.void;
      }
      const diagnostic = Diagnostic.make({
        node,
        message:
          "This test is discarded. Use a for…of loop and yield* each test from the suite generator.",
      });
      return ctx.report(
        action === "fix"
          ? Diagnostic.withFix(
              diagnostic,
              Diagnostic.insertBefore(statement, "yield* "),
            )
          : diagnostic,
      );
    });
  },
});
