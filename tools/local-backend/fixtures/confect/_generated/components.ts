import type { Installation } from "@confect/core/Component";
import { componentsGeneric } from "convex/server";

/**
 * Map from installed component names to their typed `ComponentApi` function
 * references.
 *
 * @category models
 */
export type Components = {
  "audit": Installation<import("../../audit/_generated/component.js").ComponentApi<"audit">, "app", "audit">;
  "left": Installation<import("../../component/convex/_generated/component.js").ComponentApi<"left">, "app", "left">;
  "right": Installation<import("../../component/convex/_generated/component.js").ComponentApi<"right">, "app", "right">;
};

/**
 * Function references for the components installed with `app.use` in
 * `convex/convex.config.ts`. Select a component by its installed name, then pass a
 * reference to a Convex component API or native context.
 *
 * **Details**
 *
 * The registry is available before Convex code generation. Reading a reference
 * does not invoke the component function.
 *
 * @category references
 */
export const components: Components = componentsGeneric() as unknown as Components;
