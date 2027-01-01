/**
 * Confect's internal oxlint rules, authored with `effect-oxlint`.
 *
 * The root `oxlint.config.ts` loads this module through its `jsPlugins` entry,
 * which means oxlint hands the specifier straight to Node's module loader: the
 * TypeScript module graph runs via Node's built-in type stripping, so it must
 * stay erasable-syntax-only and use explicit `.ts` extensions for relative
 * imports.
 */
import { Plugin } from "effect-oxlint";
import { effectModuleImportName } from "./effectModuleImportName.ts";
import { preferEffectTesting } from "./preferEffectTesting.ts";
import { preferTestEach } from "./preferTestEach.ts";
import { requireQueryStreamExperimental } from "./requireQueryStreamExperimental.ts";
import { noSchemaCodecWrappers } from "./noSchemaCodecWrappers.ts";

export {
  effectModuleImportName,
  preferEffectTesting,
  preferTestEach,
  requireQueryStreamExperimental,
  noSchemaCodecWrappers,
};

export default Plugin.define({
  name: "confect",
  specifier: "confect-oxlint-rules",
  rules: {
    "effect-module-import-name": effectModuleImportName,
    "no-schema-codec-wrappers": noSchemaCodecWrappers,
    "prefer-effect-testing": preferEffectTesting,
    "prefer-test-each": preferTestEach,
    "require-query-stream-experimental": requireQueryStreamExperimental,
  },
});
