/**
 * The package root, which exports nothing yet. It is reserved for what function
 * code imports, so the resources that only a stack uses are entry points of
 * their own: `@confect/alchemy/Convex` and `@confect/alchemy/Confect`. Function
 * code importing this module then never bundles Alchemy's deployment code.
 *
 * @module
 */

// oxlint-disable-next-line unicorn/require-module-specifiers -- The root must be a module with no exports: tests and the API reference resolve every package through `src/index.ts`, and function code will import this entry point, so nothing that reaches Alchemy's deployment code may be exported from it.
export {};
