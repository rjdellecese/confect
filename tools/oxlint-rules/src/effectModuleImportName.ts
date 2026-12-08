import type { ESTree, OxlintScope, Reference, Variable } from "effect-oxlint";
import { Diagnostic, Rule, RuleContext, Visitor } from "effect-oxlint";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";

type Binding = {
  readonly specifier: ESTree.ImportNamespaceSpecifier | ESTree.ImportSpecifier;
  readonly module: string;
};

const isIdentifierName = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name);

const isBarrel = (source: string) =>
  source === "effect" || /^@effect\/[^/]+$/.test(source);

/**
 * The module an Effect specifier names: the last segment of a subpath of
 * `effect` or of an `@effect/*` package.
 */
const moduleOf = (source: string): Option.Option<string> =>
  /^(?:effect|@effect\/[^/]+)\/./.test(source)
    ? Option.filter(Array.last(String.split("/")(source)), isIdentifierName)
    : Option.none();

const importedName = (specifier: ESTree.ImportSpecifier) =>
  specifier.imported.type === "Identifier"
    ? specifier.imported.name
    : specifier.imported.value;

const bindingOf = (
  source: string,
  specifier: ESTree.ImportDeclaration["specifiers"][number],
): Option.Option<Binding> => {
  if (specifier.type === "ImportNamespaceSpecifier") {
    return Option.map(moduleOf(source), (module) => ({ specifier, module }));
  }
  if (specifier.type === "ImportSpecifier" && isBarrel(source)) {
    const module = importedName(specifier);
    return /^[A-Z]/.test(module) && isIdentifierName(module)
      ? Option.some({ specifier, module })
      : Option.none();
  }
  return Option.none();
};

const declares = (scope: OxlintScope, name: string) => scope.set.has(name);

const isGlobalReference = (scope: OxlintScope | null, name: string): boolean =>
  scope !== null &&
  (Array.some(
    scope.through,
    (reference) => reference.identifier.name === name,
  ) ||
    (scope.set.get(name)?.references.length ?? 0) > 0 ||
    isGlobalReference(scope.upper, name));

const isShadowedAt = (
  reference: Reference,
  moduleScope: OxlintScope,
  name: string,
): boolean => {
  let scope: OxlintScope | null = reference.from;
  while (scope !== null && scope !== moduleScope) {
    if (declares(scope, name)) {
      return true;
    }
    scope = scope.upper;
  }
  return false;
};

const keepsItsName = (reference: Reference) => {
  const parent = reference.identifier.parent;
  return (
    (parent.type === "Property" && parent.shorthand) ||
    parent.type === "ExportSpecifier"
  );
};

const canRename = (
  variable: Variable,
  moduleScope: OxlintScope,
  name: string,
) =>
  !declares(moduleScope, name) &&
  !isGlobalReference(moduleScope.upper, name) &&
  !Array.some(
    variable.references,
    (reference) =>
      keepsItsName(reference) || isShadowedAt(reference, moduleScope, name),
  );

const renamedSpecifier = (
  specifier: ESTree.ImportNamespaceSpecifier | ESTree.ImportSpecifier,
  name: string,
) => {
  if (specifier.type === "ImportNamespaceSpecifier") {
    return `* as ${name}`;
  }
  const imported = importedName(specifier);
  const kind = specifier.importKind === "type" ? "type " : "";
  return imported === name
    ? `${kind}${imported}`
    : `${kind}${imported} as ${name}`;
};

/**
 * Requires an Effect module to be imported under its own name.
 *
 * A namespace import of an `effect` or `@effect/*` subpath takes the subpath's
 * last segment, as in `import * as String from "effect/String"`. A module
 * imported by name from the `effect` or an `@effect/*` barrel keeps that name,
 * as in `import { Number } from "effect"`. Code then reaches a global the
 * module shadows through `globalThis`, which TypeScript enforces once the
 * import holds the name. When the file declares its own binding with the
 * module's name, the import takes that name with a trailing underscore.
 *
 * The fix renames the import and its references. It is withheld when the file
 * reads a global of that name, a nested scope declares it, or a reference would
 * change an object key or export name.
 */
export const effectModuleImportName = Rule.define({
  name: "effect-module-import-name",
  meta: Rule.meta({
    type: "suggestion",
    description:
      "Import Effect modules under their own names and reach the globals they shadow through globalThis.",
    fixable: "code",
  }),
  *create() {
    const ctx = yield* RuleContext;
    return Visitor.on("ImportDeclaration", (node) => {
      const source = node.source.value;
      const bindings = Array.getSomes(
        Array.map(node.specifiers, (specifier) => bindingOf(source, specifier)),
      );
      if (!Array.isArrayNonEmpty(bindings)) {
        return Effect.void;
      }
      const moduleScope = ctx.sourceCode.getScope(node);
      return Effect.forEach(
        bindings,
        ({ specifier, module }) => {
          const local = specifier.local.name;
          const variable = moduleScope.set.get(local);
          const conflict = Option.fromNullishOr(
            moduleScope.set.get(module),
          ).pipe(Option.filter((other) => other !== variable));
          const expected = Option.isSome(conflict) ? `${module}_` : module;
          if (local === expected) {
            return Effect.void;
          }
          const diagnostic = Diagnostic.make({
            node: specifier.local,
            message: Array.join(
              [
                `Import "${source}" as ${expected}, the module's own name.`,
                Option.isSome(conflict)
                  ? `This file declares its own ${module}, so the import takes a trailing underscore.`
                  : `Add a trailing underscore only when this file declares its own ${module}.`,
                ...(Predicate.hasProperty(globalThis, module)
                  ? [`Reach the global ${module} through globalThis.${module}.`]
                  : []),
              ],
              " ",
            ),
          });
          return ctx.report(
            Predicate.isNotUndefined(variable) &&
              canRename(variable, moduleScope, expected)
              ? Diagnostic.withFix(
                  diagnostic,
                  Diagnostic.composeFixes(
                    Diagnostic.replaceText(
                      specifier,
                      renamedSpecifier(specifier, expected),
                    ),
                    ...Array.map(variable.references, (reference) =>
                      Diagnostic.replaceText(reference.identifier, expected),
                    ),
                  ),
                )
              : diagnostic,
          );
        },
        { concurrency: 1, discard: true },
      );
    });
  },
});
