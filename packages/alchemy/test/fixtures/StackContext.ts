import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import * as Context from "effect/Context";

/**
 * The stack and stage that a provider's lifecycle methods read when a test
 * calls them outside an Alchemy stack.
 */
export const stackContext = Context.make(Stack, {
  name: "fixture",
  stage: "test",
  resources: {},
  actions: {},
  bindings: {},
}).pipe(Context.add(Stage, "test"));
