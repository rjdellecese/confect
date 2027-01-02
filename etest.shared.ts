import { layerConfig } from "@effect/testing/ViteTestLoader";
import { fileURLToPath } from "node:url";
import type { Alias, Plugin } from "vite";

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const makeLoader = (
  plugins: Array<Plugin> = [],
  aliases: Array<Alias> = [],
) =>
  layerConfig({
    config: {
      configFile: false,
      envDir: false,
      mode: "test",
      plugins,
      resolve: {
        alias: [
          ...aliases,
          {
            find: /^@confect\/([^/]+)$/,
            replacement: source("./packages/$1/src/index.ts"),
          },
          {
            find: /^@confect\/([^/]+)\/(.+)$/,
            replacement: source("./packages/$1/src/$2"),
          },
          {
            find: /^~\/(.+)$/,
            replacement: source(
              "./packages/server/test/mock-backend/fixtures/confect/$1",
            ),
          },
        ],
      },
    },
  });

export const loader = makeLoader();
