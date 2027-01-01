import * as String from "effect/String";
import type { Plugin } from "vite";

export const serverSpies: Plugin = {
  name: "confect-server-spies",
  enforce: "pre",
  transform(code, id) {
    if (
      /\/packages\/server\/src\/internal\/AiGateway(?:DecisionClient|LanguageClient|ServiceToken)\.ts$/.test(
        id,
      )
    ) {
      return String.replaceAll(
        code,
        '"convex/server"',
        '"../../test/ConvexServer"',
      );
    }
    if (
      /\/packages\/server\/src\/Registered(?:Convex)?Function\.ts$/.test(id)
    ) {
      return String.replaceAll(
        String.replaceAll(code, '"convex/server"', '"../test/ConvexServer"'),
        '"@confect/core/SchemaToValidator"',
        '"../test/SchemaToValidator"',
      );
    }
  },
};
