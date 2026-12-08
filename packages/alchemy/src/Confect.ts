/**
 * Resources for a Confect backend. `Confect.Backend` runs Confect codegen and
 * then pushes the backend to a Convex deployment.
 *
 * Import it in a stack, never in function code: it loads Alchemy's deployment
 * code, which a Convex function's bundle cannot include.
 *
 * @module
 */

export * from "./Backend.js";
